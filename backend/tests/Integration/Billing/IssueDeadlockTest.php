<?php

namespace Tests\Integration\Billing;

use App\Modules\Billing\Enums\DocumentStatus;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Tools\TemporaryCompany;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Exceptions;
use RuntimeException;
use Tests\IntegrationTestCase;
use Tests\Support\DocumentRequests;

/**
 * What becomes of an issue that the database ends for a deadlock. The issue's transaction runs again, up to five attempts
 * in all. In a request with an Idempotency-Key it runs inside the key's transaction, so the whole request runs again, up
 * to five attempts in all too. When every attempt fails, the request gets 500, nothing moves, and the same key can be used
 * again. A deadlock here is MySQL's message, thrown in place of the query that locks the numbering.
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

    public function test_an_issue_with_an_idempotency_key_runs_again_as_many_times_and_its_key_can_be_used_after_them(): void
    {
        $company = $this->company();
        $draft = $this->invoice($company);
        $issue = fn (): array => $this->issueAnswer($company, 'invoices', $draft, key: 'synthetic-deadlock');

        $this->deadlocks = 5;
        $this->assertSame(500, $issue()[0]);
        $this->assertSame([0, DocumentStatus::Draft, 1], $this->state($company, $draft));
        $this->assertNull(Document::query()->findOrFail($draft)->number);

        $this->deadlocks = 4;
        $this->assertSame([200, '100.00'], $issue());
        $this->assertSame([0, DocumentStatus::Issued, 2], $this->state($company, $draft));
    }

    /** With a key or without one, an attempt that runs again leaves no error behind. */
    public function test_only_the_error_of_the_last_attempt_is_reported(): void
    {
        $company = $this->company();

        foreach ([null, 'synthetic-reported'] as $key) {
            $draft = $this->invoice($company);
            Exceptions::fake();

            $this->deadlocks = 5;
            $this->assertSame(500, $this->issueAnswer($company, 'invoices', $draft, key: $key)[0]);
            Exceptions::assertReportedCount(1);

            $this->deadlocks = 4;
            $this->assertSame(200, $this->issueAnswer($company, 'invoices', $draft, key: $key)[0]);
            Exceptions::assertReportedCount(1);
        }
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
