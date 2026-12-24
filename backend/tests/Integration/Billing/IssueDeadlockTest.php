<?php

namespace Tests\Integration\Billing;

use App\Modules\Billing\Enums\DocumentStatus;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Tools\TemporaryCompany;
use Illuminate\Support\Facades\DB;
use RuntimeException;
use Tests\IntegrationTestCase;
use Tests\Support\DocumentRequests;

/**
 * What becomes of an issue that the database ends for a deadlock. The issue's transaction runs again, up to five attempts
 * in all. In a request with an Idempotency-Key it runs inside the key's transaction, so it does not run again: the request
 * gets 500, nothing moves, and the same key can be used again. A deadlock here is MySQL's message, thrown in place of the
 * query that locks the numbering.
 */
final class IssueDeadlockTest extends IntegrationTestCase
{
    use DocumentRequests;

    private int $deadlocks = 0;

    protected function setUp(): void
    {
        parent::setUp();

        DB::connection()->beforeExecuting(function (string $query): void {
            if ($this->deadlocks > 0 && str_contains($query, 'number_templates') && str_ends_with($query, 'for update')) {
                $this->deadlocks--;

                throw new RuntimeException('SQLSTATE[40001]: Serialization failure: 1213 Deadlock found when trying to get lock; try restarting transaction');
            }
        });
    }

    public function test_an_issue_runs_again_after_a_deadlock_up_to_five_attempts(): void
    {
        $company = $this->company();
        $draft = $this->invoice($company);

        $this->deadlocks = 5;
        $this->assertSame(500, $this->issueAnswer($company, 'invoices', $draft)[0]);
        $this->assertSame([0, DocumentStatus::Draft, 1], $this->state($company, $draft));

        $this->deadlocks = 4;
        $this->assertSame([200, '100.00'], $this->issueAnswer($company, 'invoices', $draft));
        $this->assertSame([0, DocumentStatus::Issued, 2], $this->state($company, $draft));
    }

    public function test_an_issue_with_an_idempotency_key_does_not_run_again_and_its_key_can(): void
    {
        $company = $this->company();
        $draft = $this->invoice($company);
        $issue = fn (): array => $this->issueAnswer($company, 'invoices', $draft, key: 'synthetic-deadlock');

        $this->deadlocks = 1;
        $this->assertSame(500, $issue()[0]);
        $this->assertSame([0, DocumentStatus::Draft, 1], $this->state($company, $draft));

        $this->assertSame([200, '100.00'], $issue());
        $this->assertSame([0, DocumentStatus::Issued, 2], $this->state($company, $draft));
    }

    /** The draft of an invoice of 100 pesos; its id. */
    private function invoice(TemporaryCompany $company): string
    {
        return $this->draft($company, 'invoices', ['lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '100', 'tax_id' => null]]]);
    }

    /**
     * The deadlocks still to come, the status of the document and the next number of its numbering.
     *
     * @return array{int, DocumentStatus, int}
     */
    private function state(TemporaryCompany $company, string $id): array
    {
        return [$this->deadlocks, Document::query()->findOrFail($id)->status, $company->numbering()->next_number];
    }
}
