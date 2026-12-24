<?php

namespace Tests\Integration\Delivery;

use App\Modules\Delivery\Pdf\DocumentRenderer;
use App\Modules\Delivery\Pdf\InvoiceRepresentation;
use App\Modules\Delivery\Pdf\InvoiceRepresentationBuilder;
use Illuminate\Support\Facades\View;
use Tests\IntegrationTestCase;
use Tests\Support\DocumentRequests;

/**
 * The three numbers that bound a queue worker's memory: PHP's limit while it draws a PDF (delivery.pdf_memory_limit, in
 * config/delivery.php), what a worker may hold after a job before it starts again (--memory) and what its container may hold
 * (mem_limit), both in compose.yaml. The limits page repeats the first and the last. PdfLayoutTest draws the largest invoice
 * with this memory.
 */
final class WorkerMemoryTest extends IntegrationTestCase
{
    use DocumentRequests;

    /**
     * What the container holds besides the memory PHP limits, in MiB: what the worker's process keeps outside that limit, and
     * the healthcheck, another PHP process.
     */
    private const int BESIDES = 96;

    /** A page's sentences on PHP's limit while it draws and on the container's, in each language. */
    private const array PAGES = [
        'docs/limitations.md' => ['PHP has %d MiB while it draws a PDF', 'of its %d MiB'],
        'docs/es/limitations.md' => ['PHP tiene %d MiB mientras dibuja un PDF', 'de sus %d MiB'],
    ];

    public function test_php_has_more_memory_only_while_it_draws_a_pdf(): void
    {
        $representation = $this->representation();
        $limit = $this->text(ini_get('memory_limit'));
        $seen = [];

        View::composer('delivery::pdf.invoice', function () use (&$seen): void {
            $seen[] = ini_get('memory_limit');
        });

        try {
            // A lower limit than the one to draw with, a higher one and none: while it draws, and afterwards.
            foreach ([$limit, '4G', '-1'] as $before) {
                ini_set('memory_limit', $before);
                app(DocumentRenderer::class)->render($representation);
                $seen[] = ini_get('memory_limit');
            }
        } finally {
            ini_set('memory_limit', $limit);
        }

        $this->assertSame([config('delivery.pdf_memory_limit'), $limit, '4G', '4G', '-1', '-1'], $seen);
    }

    /**
     * PHP takes no limit below what it holds, and after the largest invoice it can hold more than the limit it had. The PDF comes
     * out all the same, and PHP keeps the limit it drew with: a worker that holds that much then starts again (--memory).
     */
    public function test_a_pdf_comes_out_when_php_still_holds_more_than_the_limit_it_had(): void
    {
        $representation = $this->representation();
        $ofTheTests = $this->text(ini_get('memory_limit'));
        $held = '';

        View::composer('delivery::pdf.invoice', function () use (&$held): void {
            $held = str_repeat('W', 64 * 1024 ** 2);
        });

        gc_collect_cycles();
        gc_mem_caches();

        try {
            // Room for what comes before the drawing, and not for what stays after it.
            ini_set('memory_limit', (string) (memory_get_usage(true) + 16 * 1024 ** 2));
            $drawn = app(DocumentRenderer::class)->render($representation);
            $limit = ini_get('memory_limit');
        } finally {
            $held = '';
            ini_set('memory_limit', $ofTheTests);
        }

        $this->assertStringStartsWith('%PDF-', $drawn->contents);
        $this->assertSame(config('delivery.pdf_memory_limit'), $limit);
    }

    public function test_the_numbers_of_compose_yaml_fit_the_memory_a_pdf_is_drawn_with(): void
    {
        $repository = getenv('OPENAPI_DIR');

        if (! is_string($repository) || $repository === '') {
            $this->markTestSkipped('OPENAPI_DIR is not set: make test-backend mounts the repository and sets it.');
        }

        // The worker: the comment above it, and its settings up to the next service.
        $this->assertSame(1, preg_match('/((?:^  #.*\n)+)  worker:\n((?:^    .*\n)+)/m', (string) file_get_contents("{$repository}/compose.yaml"), $worker));
        $settings = $this->text($worker[2] ?? null);
        $this->assertSame(1, preg_match('/^    mem_limit: (\d+)m$/m', $settings, $container), 'mem_limit is in MiB.');
        $this->assertSame(1, preg_match('/"--memory=(\d+)"/', $settings, $kept), '--memory is in MiB.');

        $drawing = $this->text(config('delivery.pdf_memory_limit'));
        $inMebibytes = fn (string $limit): int => intdiv(ini_parse_quantity($limit), 1024 ** 2);

        $this->assertStringContainsString("({$drawing})", $this->text($worker[1] ?? null), 'The comment of compose.yaml gives the limit of config/delivery.php.');
        $this->assertLessThan($inMebibytes($this->text(get_cfg_var('memory_limit'))), (int) $this->text($kept[1] ?? null), 'A worker starts again (--memory) before what it holds reaches the limit PHP starts with.');
        $this->assertGreaterThanOrEqual($inMebibytes($drawing) + self::BESIDES, (int) $this->text($container[1] ?? null), 'PHP reaches its limit before the container reaches its own (mem_limit).');

        foreach (self::PAGES as $page => [$ofPhp, $ofTheContainer]) {
            $text = (string) file_get_contents("{$repository}/{$page}");
            $this->assertStringContainsString(sprintf($ofPhp, $inMebibytes($drawing)), $text, "{$page} gives the limit of config/delivery.php.");
            $this->assertStringContainsString(sprintf($ofTheContainer, (int) $this->text($container[1] ?? null)), $text, "{$page} gives the mem_limit of compose.yaml.");
        }
    }

    /** What the PDF of an ordinary invoice shows. */
    private function representation(): InvoiceRepresentation
    {
        $invoice = $this->accepted($this->company(), 'invoices', ['lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '1000', 'tax_id' => null]]]);

        return app(InvoiceRepresentationBuilder::class)->build($invoice);
    }
}
