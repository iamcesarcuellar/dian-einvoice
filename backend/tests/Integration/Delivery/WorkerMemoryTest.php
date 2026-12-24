<?php

namespace Tests\Integration\Delivery;

use App\Modules\Delivery\Pdf\DocumentRenderer;
use App\Modules\Delivery\Pdf\InvoiceRepresentationBuilder;
use Illuminate\Support\Facades\View;
use Tests\IntegrationTestCase;
use Tests\Support\DocumentRequests;

/**
 * The three numbers that bound a queue worker's memory: PHP's limit while it draws a PDF (delivery.pdf_memory_limit, in
 * config/delivery.php), what a worker may hold after a job before it starts again (--memory) and what its container may hold
 * (mem_limit), both in compose.yaml. PdfLayoutTest draws the largest invoice with this memory.
 */
final class WorkerMemoryTest extends IntegrationTestCase
{
    use DocumentRequests;

    /**
     * What the container holds besides the memory PHP limits, in MiB: what the worker's process keeps outside that limit, and
     * the healthcheck, another PHP process.
     */
    private const int BESIDES = 96;

    public function test_php_has_more_memory_only_while_it_draws_a_pdf(): void
    {
        $company = $this->company();
        $invoice = $this->accepted($company, 'invoices', ['lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '1000', 'tax_id' => null]]]);
        $representation = app(InvoiceRepresentationBuilder::class)->build($invoice);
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
    }
}
