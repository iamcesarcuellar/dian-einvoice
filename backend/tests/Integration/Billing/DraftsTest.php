<?php

namespace Tests\Integration\Billing;

use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Models\DocumentLine;
use App\Modules\Billing\Models\DocumentTax;
use App\Modules\Billing\Models\DocumentWithholding;
use App\Modules\Developers\Auth\ApiKeys;
use App\Modules\Developers\Enums\ApiKeyLevel;
use App\Modules\Reference\Enums\WithholdingType;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Symfony\Component\HttpFoundation\Response;
use Tests\IntegrationTestCase;
use Tests\Support\CountsAttempts;
use Tests\Support\Parallel;

/**
 * Saving a draft through the API: the copies it stores when it is created and when it changes,
 * and drafts that several clients save at the same time, each with an API key of its own, as the
 * load test's clients do. Every save must succeed. The API runs a save again when the database ends
 * it for a deadlock, up to five attempts in all, and its response does not show it. New drafts must
 * not meet in one, so a test counts their attempts.
 */
final class DraftsTest extends IntegrationTestCase
{
    use CountsAttempts;

    /** Clients that save at the same time, each in a process of its own. */
    private const int CLIENTS = 12;

    /** Saves of each client, one after another. */
    private const int SAVES = 10;

    public function test_a_new_draft_stores_its_copies_and_a_change_replaces_them(): void
    {
        $company = $this->company();
        $iva = $this->text($company->iva());
        $reteFuente = $this->withholding($company, WithholdingType::ReteFuente, '4');
        $api = $this->signedIn($company->user, $company);

        // Two hours at 100,000 less 10 %, with IVA 19 %, and 50,000 of expenses with no tax, less ReteFuente 4 %.
        $id = $api->postJson('/api/v1/invoices', [
            'contact_id' => $company->customer()->id,
            'lines' => [
                ['description' => 'Synthetic consulting hour', 'quantity' => '2', 'unit_price' => '100000', 'discount_rate' => '10', 'tax_id' => $iva],
                ['description' => 'Synthetic travel expenses in Medellín', 'quantity' => '1', 'unit_price' => '50000', 'tax_id' => null],
            ],
            'withholding_ids' => [$reteFuente],
        ])->assertCreated()->json('data.id');
        $this->assertIsString($id);

        $this->assertSame([
            'lines' => [[1, 'Synthetic consulting hour', '180000.00', '34200.00'], [2, 'Synthetic travel expenses in Medellín', '50000.00', '0.00']],
            'taxes' => [['01', '180000.00', '34200.00']],
            'withholdings' => [[1, '06', '230000.00', '9200.00']],
            'totals' => ['264200.00', '9200.00', '255000.00'],
        ], $this->copies($id));

        // Lines and withholdings sent with a change replace all of them: one line now, and no withholding.
        $api->patchJson("/api/v1/invoices/{$id}", [
            'lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '100000', 'tax_id' => $iva]],
            'withholding_ids' => [],
        ])->assertOk();

        $this->assertSame([
            'lines' => [[1, 'Synthetic consulting service', '100000.00', '19000.00']],
            'taxes' => [['01', '100000.00', '19000.00']],
            'withholdings' => [],
            'totals' => ['119000.00', '0.00', '119000.00'],
        ], $this->copies($id));
    }

    public function test_drafts_that_clients_create_at_the_same_time_are_all_saved(): void
    {
        $company = $this->company();
        $iva = $this->text($company->iva());
        $keys = $this->keys();
        // The body of the load test's drafts: on credit, by bank transfer, due in 30 days, with two lines.
        $body = [
            'contact_id' => $company->customer()->id,
            'payment_form' => '2',
            'payment_means_code' => '47',
            'due_date' => Carbon::now('America/Bogota')->addDays(30)->toDateString(),
            'lines' => [
                ['description' => 'Synthetic consulting hour', 'quantity' => '2', 'unit_price' => '100000', 'tax_id' => $iva],
                ['description' => 'Synthetic support plan', 'quantity' => '1', 'unit_price' => '50000', 'tax_id' => $iva],
            ],
        ];

        $outcomes = Parallel::run(self::CLIENTS, function (int $client) use ($keys, $body): array {
            $refused = [];

            for ($save = 1; $save <= self::SAVES; $save++) {
                $response = $this->keyed($keys[$client])
                    ->withHeaders(['Idempotency-Key' => "synthetic-draft-{$client}-{$save}"])
                    ->postJson('/api/v1/invoices', $body);

                if ($response->status() !== 201) {
                    $refused[] = $this->refusal($response);
                }
            }

            return $refused;
        });

        $this->assertSame([], array_values(array_filter(array_column($outcomes, 'error'))));
        $this->assertSame([], array_merge(...array_map(fn (array $outcome): array => $outcome['value'] ?? [], $outcomes)));
        // Every draft is stored once, with its two lines and its IVA subtotal.
        $this->assertSame(self::CLIENTS * self::SAVES, Document::query()->count());
        $this->assertSame(self::CLIENTS * self::SAVES * 2, DocumentLine::query()->count());
        $this->assertSame(self::CLIENTS * self::SAVES, DocumentTax::query()->count());
    }

    public function test_drafts_that_clients_create_at_the_same_time_run_once(): void
    {
        $company = $this->company();
        $keys = $this->keys();
        $body = [
            'contact_id' => $company->customer()->id,
            'lines' => [['description' => 'Synthetic consulting hour', 'quantity' => '2', 'unit_price' => '100000', 'tax_id' => $this->text($company->iva())]],
        ];

        $outcomes = Parallel::run(self::CLIENTS, fn (int $client): array => array_map(
            fn (int $save): array => $this->counted(fn (): int => $this->keyed($keys[$client])
                ->withHeaders(['Idempotency-Key' => "synthetic-draft-{$client}-{$save}"])
                ->postJson('/api/v1/invoices', $body)
                ->status()),
            range(1, self::SAVES),
        ));

        $this->assertSame(array_fill(0, self::CLIENTS, array_fill(0, self::SAVES, [201, 1])), array_column($outcomes, 'value'));
    }

    public function test_drafts_that_clients_change_at_the_same_time_are_all_saved(): void
    {
        $company = $this->company();
        $iva = $this->text($company->iva());
        $reteFuente = $this->withholding($company, WithholdingType::ReteFuente, '4');
        $drafts = array_map(fn (): string => $this->draftInvoice($company)->id, range(1, self::CLIENTS));
        $keys = $this->keys();

        // Each client changes its own draft: one to three lines each time, with the withholding added or taken away.
        $outcomes = Parallel::run(self::CLIENTS, function (int $client) use ($keys, $drafts, $iva, $reteFuente): array {
            $refused = [];

            for ($save = 1; $save <= self::SAVES; $save++) {
                $response = $this->keyed($keys[$client])->patchJson("/api/v1/invoices/{$drafts[$client]}", [
                    'lines' => array_fill(0, $save % 3 + 1, ['description' => 'Synthetic consulting hour', 'quantity' => (string) $save, 'unit_price' => '100000', 'tax_id' => $iva]),
                    'withholding_ids' => $save % 2 === 1 ? [$reteFuente] : [],
                ]);

                if ($response->status() !== 200) {
                    $refused[] = $this->refusal($response);
                }
            }

            return $refused;
        });

        $this->assertSame([], array_values(array_filter(array_column($outcomes, 'error'))));
        $this->assertSame([], array_merge(...array_map(fn (array $outcome): array => $outcome['value'] ?? [], $outcomes)));

        // Each draft holds what its last save sent: two lines of ten hours, and no withholding.
        foreach ($drafts as $draft) {
            $this->assertSame([
                'lines' => [[1, 'Synthetic consulting hour', '1000000.00', '190000.00'], [2, 'Synthetic consulting hour', '1000000.00', '190000.00']],
                'taxes' => [['01', '2000000.00', '380000.00']],
                'withholdings' => [],
                'totals' => ['2380000.00', '0.00', '2380000.00'],
            ], $this->copies($draft));
        }
    }

    /**
     * One read-write API key for each client.
     *
     * @return list<string>
     */
    private function keys(): array
    {
        return array_map(fn (int $client): string => app(ApiKeys::class)->create("Synthetic draft client {$client}", ApiKeyLevel::ReadWrite)[1], range(1, self::CLIENTS));
    }

    /**
     * The next request signs with the API key. The guards are forgotten first: in a test they
     * would otherwise keep the key of the previous request, which a real request never does.
     *
     * @return $this
     */
    private function keyed(string $key): static
    {
        Auth::forgetGuards();

        return $this->withToken($key);
    }

    /**
     * A save that failed, for the test's message: its status, its error and the statement the error stopped.
     *
     * @param  TestResponse<Response>  $response
     */
    private function refusal(TestResponse $response): string
    {
        [$exception, $detail] = array_map(fn (mixed $value): string => is_string($value) ? $value : '', [$response->json('debug.exception'), $response->json('detail')]);
        $statement = str_contains($detail, 'SQL: ') ? ' at: '.Str::after($detail, 'SQL: ') : '';

        return Str::limit("{$response->status()} {$exception} ".Str::before($detail, ' (Connection:').$statement, 220);
    }

    /**
     * What the database holds for a draft: each line's position, description, amount and tax; each
     * tax subtotal; each withholding; and the payable amount, the withholdings and the amount due.
     *
     * @return array{lines: list<list<int|string|null>>, taxes: list<list<string|null>>, withholdings: list<list<int|string|null>>, totals: list<string>}
     */
    private function copies(string $id): array
    {
        $document = Document::query()->findOrFail($id);

        return [
            'lines' => array_values(DocumentLine::query()->where('document_id', $id)->orderBy('position')->get()
                ->map(fn (DocumentLine $line): array => [$line->position, $line->description, (string) $line->line_extension_amount, (string) $line->tax_amount])->all()),
            'taxes' => array_values(DocumentTax::query()->where('document_id', $id)->orderBy('dian_code')->get()
                ->map(fn (DocumentTax $tax): array => [$tax->dian_code, (string) $tax->taxable_amount, (string) $tax->tax_amount])->all()),
            'withholdings' => array_values(DocumentWithholding::query()->where('document_id', $id)->orderBy('position')->get()
                ->map(fn (DocumentWithholding $withholding): array => [$withholding->position, $withholding->dian_code, (string) $withholding->base_amount, (string) $withholding->amount])->all()),
            'totals' => [(string) $document->payable_amount, (string) $document->withholding_total, (string) $document->amount_due],
        ];
    }
}
