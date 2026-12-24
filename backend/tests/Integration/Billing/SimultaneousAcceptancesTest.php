<?php

namespace Tests\Integration\Billing;

use App\Modules\Billing\Enums\ElectronicStatus;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Models\NumberTemplate;
use App\Modules\Billing\Tools\TemporaryCompany;
use App\Modules\Dian\Pipeline\ChainEvents;
use App\Support\Outbox\OutboxEvent;
use Closure;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\DataProvider;
use RuntimeException;
use Tests\IntegrationTestCase;
use Tests\Support\ChainSteps;
use Tests\Support\CountsAttempts;
use Tests\Support\DocumentRequests;
use Tests\Support\Parallel;

/**
 * A note's acceptance changes its invoice's balance, and another note of the invoice can be accepted or issued at the same
 * time. Whichever comes first, the balance counts each accepted note once, and the request that issues a note gets the
 * response it would get alone. An acceptance is not a request: it is the step of the chain that records the simulator's
 * response, so here the test runs it, in a process of its own. Every value of a document enters through the API.
 */
final class SimultaneousAcceptancesTest extends IntegrationTestCase
{
    use ChainSteps, CountsAttempts, DocumentRequests;

    /** Two credit notes of an invoice, one of each type of another one, and two debit notes of a third one: six at once. */
    public function test_two_notes_accepted_at_the_same_time_both_count_in_the_balance(): void
    {
        $company = $this->prepared();
        $invoices = $events = [];

        foreach ([['credit-notes', 'credit-notes'], ['credit-notes', 'debit-notes'], ['debit-notes', 'debit-notes']] as $paths) {
            $invoices[] = $invoice = $this->invoice($company);

            foreach ($paths as $path) {
                $events[] = $this->answered($company, $path, $invoice);
            }
        }

        $outcomes = Parallel::run(count($events), fn (int $index) => $this->runStep($events[$index]));

        $this->assertSame(array_fill(0, count($events), null), array_column($outcomes, 'error'));
        $this->assertSame(
            [['800.00', 'partially_credited'], ['1000.00', 'partially_credited'], ['1200.00', 'open']],
            array_map(fn (string $invoice): array => $this->balance($company, $invoice), $invoices),
        );
    }

    /**
     * Each process holds its own note. The one that has the invoice asks for the other's note, just as the other asks for
     * the invoice: each tells the other through a socket. The database ends the request, which has written less, and the API
     * runs it again.
     */
    #[DataProvider('orders')]
    public function test_a_note_is_issued_while_another_note_of_its_invoice_is_accepted(int $first, string $accepted, string $issued, string $number, string $receivable, string $status): void
    {
        $company = $this->prepared();
        $invoice = $this->invoice($company);
        $event = $this->answered($company, $accepted, $invoice);
        $note = $this->note($company, $issued, $invoice);
        $sockets = stream_socket_pair(STREAM_PF_UNIX, STREAM_SOCK_STREAM, 0);
        $this->assertIsArray($sockets);
        // Only if the other process fails before it says anything.
        array_map(fn ($socket): bool => stream_set_timeout($socket, 30), $sockets);

        $outcomes = Parallel::run(2, function (int $index) use ($first, $company, $invoice, $event, $issued, $note, $sockets): ?array {
            $socket = $sockets[$index];

            if ($index === $first) {
                $this->before(fn (string $query): bool => str_contains($query, 'from `documents`') && str_ends_with($query, 'lock in share mode'), fn () => fwrite($socket, '.'));
                fread($socket, 1);
            } else {
                $this->before(fn (string $query, array $bindings): bool => $this->locks($invoice, $query, $bindings), function () use ($socket): void {
                    fwrite($socket, '.');
                    fread($socket, 1);
                });
            }

            if ($index === 0) {
                $this->runStep($event);

                return null;
            }

            return $this->counted(fn (): array => $this->issueAnswer($company, $issued, $note, key: 'synthetic-issue'));
        });

        $this->assertSame([[null, null], [null, [[200, '100.00'], 2]]], array_map(fn (array $outcome): array => [$outcome['error'], $outcome['value']], $outcomes));
        $this->assertSame([$receivable, $status], $this->balance($company, $invoice));

        // Issued once, and the key kept that response. Once the simulator accepts the note, the balance counts both.
        $this->assertSame([[200, '100.00'], 0], $this->counted(fn (): array => $this->issueAnswer($company, $issued, $note, key: 'synthetic-issue')));
        $this->actingIn($company);
        $document = Document::query()->findOrFail($note);
        $this->assertSame([$number, 2], [$document->full_number, NumberTemplate::query()->findOrFail($document->number_template_id)->next_number]);
        $this->assertSame(1, OutboxEvent::query()->where('aggregate_id', $note)->count());
        $this->assertSame(ElectronicStatus::Accepted, $this->runChain($document)->electronic_status);
        $this->assertSame(['1000.00', 'partially_credited'], $this->balance($company, $invoice));
    }

    /** @return array<string, array{int, string, string, string, string, string}> */
    public static function orders(): array
    {
        return [
            'the acceptance has the invoice' => [0, 'credit-notes', 'debit-notes', 'ND1', '900.00', 'partially_credited'],
            // Only the check of a credit note waits for the other notes.
            'the issue has the invoice' => [1, 'debit-notes', 'credit-notes', 'NC1', '1100.00', 'open'],
        ];
    }

    /**
     * An acceptance that the database ends runs again, up to three attempts, and then the queue runs it again. A deadlock
     * here is MySQL's message, thrown in place of the query that locks the invoice.
     */
    public function test_an_acceptance_ended_in_all_its_attempts_is_recorded_when_the_queue_runs_it_again(): void
    {
        $company = $this->prepared();
        $invoice = $this->invoice($company);
        $event = $this->answered($company, 'credit-notes', $invoice);
        $deadlocks = 3;

        DB::connection()->beforeExecuting(function (string $query, array $bindings) use ($invoice, &$deadlocks): void {
            if ($deadlocks > 0 && $this->locks($invoice, $query, $bindings)) {
                $deadlocks--;

                throw new RuntimeException('SQLSTATE[40001]: Serialization failure: 1213 Deadlock found when trying to get lock; try restarting transaction');
            }
        });

        $status = fn (): ?ElectronicStatus => Document::query()->findOrFail($event->aggregate_id)->electronic_status;
        $this->assertThrows(fn () => $this->runStep($event), RuntimeException::class, '1213 Deadlock found');
        $this->assertSame([0, ElectronicStatus::Sending, ['1000.00', 'open']], [$deadlocks, $status(), $this->balance($company, $invoice)]);

        $this->runStep($event);
        $this->assertSame([ElectronicStatus::Accepted, ['900.00', 'partially_credited']], [$status(), $this->balance($company, $invoice)]);
    }

    /** A company with a numbering of credit notes and one of debit notes. */
    private function prepared(): TemporaryCompany
    {
        $company = $this->company();
        $this->noteNumbering($company, 'credit-notes', 'NC');
        $this->noteNumbering($company, 'debit-notes', 'ND');

        return $company;
    }

    /** An accepted invoice of 1,000.00; its id. */
    private function invoice(TemporaryCompany $company): string
    {
        return $this->accepted($company, 'invoices', ['lines' => $this->line('1000')])->id;
    }

    /** The draft of a note of 100.00 for the invoice; its id. */
    private function note(TemporaryCompany $company, string $path, string $invoice): string
    {
        return $this->draft($company, $path, ['related_document_id' => $invoice, 'lines' => $this->line('100')]);
    }

    /** A note of 100.00 for the invoice, issued and sent: the event with the simulator's response, still to be recorded. */
    private function answered(TemporaryCompany $company, string $path, string $invoice): OutboxEvent
    {
        $note = $this->note($company, $path, $invoice);
        $this->assertSame([200, '100.00'], $this->issueAnswer($company, $path, $note));

        return $this->chainUntil($company, $note, ChainEvents::RESPONSE_RECEIVED);
    }

    /** @return list<array<string, string|null>> */
    private function line(string $price): array
    {
        return [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => $price, 'tax_id' => null]];
    }

    /**
     * What the API serves of an invoice's balance: what is left to collect, and its status.
     *
     * @return array{mixed, mixed}
     */
    private function balance(TemporaryCompany $company, string $invoice): array
    {
        $response = $this->signedIn($company->user, $company)->getJson("/api/v1/invoices/{$invoice}")->assertOk();

        return [$response->json('data.receivable_amount'), $response->json('data.balance_status')];
    }

    /**
     * Whether a query locks the invoice.
     *
     * @param  array<mixed>  $bindings
     */
    private function locks(string $invoice, string $query, array $bindings): bool
    {
        return str_ends_with($query, 'for update') && in_array($invoice, $bindings, true);
    }

    /**
     * Does something once, right before the first query of the kind given.
     *
     * @param  Closure(string, array<mixed>): bool  $kind
     * @param  Closure(): mixed  $action
     */
    private function before(Closure $kind, Closure $action): void
    {
        $reached = false;

        DB::connection()->beforeExecuting(function (string $query, array $bindings) use ($kind, $action, &$reached): void {
            if (! $reached && $kind($query, $bindings)) {
                $reached = true;
                $action();
            }
        });
    }
}
