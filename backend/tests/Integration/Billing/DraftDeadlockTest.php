<?php

namespace Tests\Integration\Billing;

use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Tools\TemporaryCompany;
use App\Modules\Reference\Enums\WithholdingType;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use RuntimeException;
use Tests\IntegrationTestCase;
use Tests\Support\DocumentRequests;

/**
 * What becomes of a draft's creation, change or deletion that the database ends for a deadlock, in a request without an
 * Idempotency-Key. Its transaction runs again, up to five attempts in all, and what it does is done once. When every
 * attempt fails, the request gets 500 and nothing changes. A deadlock here is MySQL's message, thrown in place of the last
 * query of the transaction: by then, an attempt has done all the rest of its work.
 */
final class DraftDeadlockTest extends IntegrationTestCase
{
    use DocumentRequests;

    private int $deadlocks = 0;

    /** How the query that the deadlocks take the place of starts. */
    private string $last = '';

    protected function setUp(): void
    {
        parent::setUp();

        DB::connection()->beforeExecuting(function (string $query): void {
            if ($this->deadlocks > 0 && str_starts_with($query, $this->last)) {
                $this->deadlocks--;

                throw new RuntimeException('SQLSTATE[40001]: Serialization failure: 1213 Deadlock found when trying to get lock; try restarting transaction');
            }
        });
    }

    /** The draft reads as one that no deadlock interrupted: every attempt writes it from the start. */
    #[DataProvider('types')]
    public function test_a_draft_is_created_once_after_four_deadlocks_and_not_at_all_after_five(string $path): void
    {
        $company = $this->company();
        $body = [...$this->header($company, $path), ...$this->body($company, $path)];
        $create = fn (): TestResponse => $this->signedIn($company->user, $company)->postJson("/api/v1/{$path}", $body);
        $this->last = 'insert into `document_events`';
        $alone = $this->text($create()->assertCreated()->json('data.id'));
        $documents = Document::query()->count();

        $this->deadlocks = 4;
        $response = $create();
        $this->assertSame([201, 0, $documents + 1], [$response->getStatusCode(), $this->deadlocks, Document::query()->count()]);
        $this->assertSame($this->shown($company, $path, $alone), $this->shown($company, $path, $this->text($response->json('data.id'))));

        $this->deadlocks = 5;
        $this->assertSame([500, 0, $documents + 1], [$create()->getStatusCode(), $this->deadlocks, Document::query()->count()]);
    }

    /** @return array<string, array{string}> */
    public static function types(): array
    {
        return ['an invoice' => ['invoices'], 'a credit note' => ['credit-notes']];
    }

    public function test_a_draft_is_deleted_after_four_deadlocks_and_stays_as_it_was_after_five(): void
    {
        $company = $this->company();
        $draft = $this->draft($company, 'invoices', $this->body($company, 'invoices'));
        $delete = fn (): TestResponse => $this->signedIn($company->user, $company)->deleteJson("/api/v1/invoices/{$draft}");
        $this->last = 'delete from `documents`';
        $before = $this->shown($company, 'invoices', $draft);

        $this->deadlocks = 5;
        $this->assertSame([500, 0], [$delete()->getStatusCode(), $this->deadlocks]);
        $this->assertSame($before, $this->shown($company, 'invoices', $draft));

        $this->deadlocks = 4;
        $this->assertSame([204, 0, 0], [$delete()->getStatusCode(), $this->deadlocks, Document::query()->count()]);
    }

    public function test_a_draft_is_changed_after_four_deadlocks_and_stays_as_it_was_after_five(): void
    {
        $company = $this->company();
        $draft = $this->draft($company, 'invoices', $this->body($company, 'invoices'));
        $change = fn (): TestResponse => $this->signedIn($company->user, $company)
            ->patchJson("/api/v1/invoices/{$draft}", ['lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '100', 'tax_id' => null]]]);
        $this->last = 'update `documents`';
        $before = $this->shown($company, 'invoices', $draft);

        $this->deadlocks = 5;
        $this->assertSame([500, 0], [$change()->getStatusCode(), $this->deadlocks]);
        $this->assertSame($before, $this->shown($company, 'invoices', $draft));

        $this->deadlocks = 4;
        $response = $change();
        $this->assertSame(
            [200, 0, ['Synthetic consulting service'], '100.00'],
            [$response->getStatusCode(), $this->deadlocks, $response->json('data.lines.*.description'), $response->json('data.totals.payable_amount')],
        );
    }

    /**
     * Two lines and, on an invoice, a tax and a withholding: a row in every table a draft has.
     *
     * @return array<string, mixed>
     */
    private function body(TemporaryCompany $company, string $path): array
    {
        $tax = $path === 'invoices' ? $company->iva() : null;

        return [
            'lines' => [
                ['description' => 'Synthetic consulting hour', 'quantity' => '2', 'unit_price' => '100', 'tax_id' => $tax],
                ['description' => 'Synthetic travel expenses in Medellín', 'quantity' => '1', 'unit_price' => '50', 'tax_id' => null],
            ],
            'withholding_ids' => $path === 'invoices' ? [$this->newWithholding($company, WithholdingType::ReteFuente, '4')] : [],
        ];
    }

    /**
     * What the API returns of a draft, field by field, without what is only its own: its ids and its dates.
     *
     * @return array<mixed>
     */
    private function shown(TemporaryCompany $company, string $path, string $id): array
    {
        $draft = $this->signedIn($company->user, $company)->getJson("/api/v1/{$path}/{$id}")->assertOk()->json('data');
        $this->assertIsArray($draft);

        return array_filter(Arr::dot($draft), fn (string $field): bool => preg_match('/(^|\.)(id|\w+_at)$/', $field) !== 1, ARRAY_FILTER_USE_KEY);
    }
}
