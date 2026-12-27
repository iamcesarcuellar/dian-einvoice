<?php

namespace Tests\Integration\Billing;

use App\Modules\Billing\Enums\DeliveryStep;
use App\Modules\Billing\Enums\ElectronicStatus;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Models\NumberTemplate;
use App\Modules\Billing\Tools\TemporaryCompany;
use App\Modules\Delivery\Pipeline\DeliveryEvents;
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
use Tests\Support\PaymentRequests;

/**
 * A note's acceptance changes its invoice's balance. At the same time, another note of the invoice can be accepted, issued
 * or resent, and a payment of it recorded or voided. Whichever comes first, the balance counts each accepted note once, and a
 * request gets the response it would get alone, before the acceptance or after it. An acceptance is not a request: it is
 * the step of the chain that records the simulator's response, so here the test runs it, in a process of its own. Every
 * value of a document or a payment enters through the API.
 */
final class SimultaneousAcceptancesTest extends IntegrationTestCase
{
    use ChainSteps, CountsAttempts, DocumentRequests, PaymentRequests;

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
     * One process has the invoice, just as the other asks for it: each tells the other through a socket. An issue that asks
     * for the invoice does not hold its note yet, so both run once. An acceptance holds its own, and the issue that has the
     * invoice asks for it: the database ends the request, which has written less, and the API runs it again.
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

        $this->assertSame([[null, null], [null, [[200, '100.00'], $first + 1]]], array_map(fn (array $outcome): array => [$outcome['error'], $outcome['value']], $outcomes));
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

    /**
     * A payment of 900.00, or the void of one, waits for the invoice while a credit note of it is accepted. By then it has
     * read from the database, except for a payment without a key, which first reads with its first invoice locked. What the
     * invoice stores counts the note, and so does the balance in the response. The next payment is compared with that
     * balance: one that would also collect what the note takes off is refused, and changes nothing.
     *
     * @param  array{int, list<string>}  $answer
     */
    #[DataProvider('waits')]
    public function test_a_payment_or_a_void_that_waits_for_an_acceptance_counts_its_note(bool $void, int $invoices, ?string $key, array $answer, string $receivable, string $status, string $without): void
    {
        $company = $this->prepared();
        $payable = array_map(fn (): string => $this->invoice($company), range(1, $invoices));
        $invoice = $payable[$invoices - 1];
        $payment = $void ? $this->paid($company, $invoice) : null;
        $event = $this->answered($company, 'credit-notes', $invoice);

        $runs = $this->meeting($invoice, 0, [
            fn () => $this->runStep($event),
            fn (): array => $payment === null ? $this->pays($company, $payable, $key) : $this->voids($company, $payment, $key),
        ]);
        $owed = $this->owed($company, $invoice);
        $next = $this->paymentOf($company, [$invoice => $without])->getStatusCode();

        $this->assertSame(
            ['runs' => [[null, 1], [$answer, 1]], 'owed' => [$receivable, $status], "a payment of {$without}" => 422, 'owed then' => [$receivable, $status]],
            ['runs' => $runs, 'owed' => $owed, "a payment of {$without}" => $next, 'owed then' => $this->owed($company, $invoice)],
        );
    }

    /** @return array<string, array{bool, int, string|null, array{int, list<string>}, string, string, string}> */
    public static function waits(): array
    {
        return [
            'a payment with a key' => [false, 1, 'synthetic-payment', [201, ['0.00']], '0.00', 'paid', '100.00'],
            'a payment' => [false, 1, null, [201, ['0.00']], '0.00', 'paid', '100.00'],
            'the second invoice of a payment' => [false, 2, null, [201, ['100.00', '0.00']], '0.00', 'paid', '100.00'],
            'a void with a key' => [true, 1, 'synthetic-void', [200, ['900.00']], '900.00', 'unpaid', '1000.00'],
            'a void' => [true, 1, null, [200, ['900.00']], '900.00', 'unpaid', '1000.00'],
        ];
    }

    /**
     * The other way round: the payment, or the void, has the invoice and asks for its notes, while the acceptance, the issue
     * or the resend of a credit note waits for the invoice. The issue does not hold the note yet, so each of the two runs
     * once. The acceptance and the resend have it: the database ends one of the two, which runs again, so there are three
     * attempts. The balance counts the note once it is accepted, whichever of the two ran again. The response gives the
     * balance when the request ended, which counts the note only if the acceptance ended first.
     */
    #[DataProvider('collisions')]
    public function test_a_payment_or_a_void_that_has_the_invoice_meets_a_note_that_waits_for_it(string $step, bool $void, ?string $key): void
    {
        $company = $this->prepared();
        $invoice = $this->invoice($company);
        $payment = $void ? $this->paid($company, $invoice) : null;
        $event = $step === 'acceptance' ? $this->answered($company, 'credit-notes', $invoice) : null;
        $note = $event->aggregate_id ?? $this->note($company, 'credit-notes', $invoice);

        if ($step === 'resend') {
            $this->simulator()->setMode($company->company->identification_number, ['mode' => 'reject', 'rule' => 'CAU14', 'count' => 1]);
            $this->assertSame([200, '100.00'], $this->issueAnswer($company, 'credit-notes', $note));
            $this->assertSame(ElectronicStatus::Rejected, $this->runChain(Document::query()->findOrFail($note))->electronic_status);
        }

        [[$answer, $others], [$response, $own]] = $this->meeting($invoice, 1, [
            $event === null
                ? fn (): array => $this->answer($this->signedIn($company->user, $company)->postJson("/api/v1/credit-notes/{$note}/{$step}", [], ['Idempotency-Key' => "synthetic-{$step}"]))
                : fn () => $this->runStep($event),
            fn (): array => $payment === null ? $this->pays($company, [$invoice], $key) : $this->voids($company, $payment, $key),
        ]);

        [$without, $with] = $void ? ['1000.00', '900.00'] : ['100.00', '0.00'];
        $this->assertSame(
            [$event === null ? [200, '100.00'] : null, [$void ? 200 : 201, [$event !== null && $own === 2 ? $with : $without]], $step === 'issue' ? 2 : 3],
            [$answer, $response, $others + $own],
        );

        if ($event === null) {
            $this->actingIn($company);
            $this->assertSame(ElectronicStatus::Accepted, $this->runChain(Document::query()->findOrFail($note))->electronic_status);
        }

        $this->assertSame([$with, $void ? 'unpaid' : 'paid'], $this->owed($company, $invoice));
    }

    /** @return array<string, array{string, bool, string|null}> */
    public static function collisions(): array
    {
        return [
            'an acceptance and a payment with a key' => ['acceptance', false, 'synthetic-payment'],
            'an acceptance and a void' => ['acceptance', true, null],
            'an issue and a payment' => ['issue', false, null],
            'an issue and a void with a key' => ['issue', true, 'synthetic-void'],
            'a resend and a payment' => ['resend', false, null],
        ];
    }

    /**
     * Six invoices, each with the acceptance of a credit note and a payment, or the void of one: the twelve start together.
     * Whichever of its two ended first, the invoice counts the note. A response gives the balance without the note, or with
     * it.
     */
    public function test_payments_and_voids_at_the_same_time_as_acceptances_leave_every_balance_right(): void
    {
        $company = $this->prepared();
        $invoices = $tasks = $balances = $answers = [];

        foreach (range(1, 6) as $number) {
            $invoices[] = $invoice = $this->invoice($company);
            $payment = $number % 2 === 0 ? $this->paid($company, $invoice) : null;
            $event = $this->answered($company, 'credit-notes', $invoice);
            $tasks[] = fn () => $this->runStep($event);
            $tasks[] = fn (): array => $payment === null
                ? $this->pays($company, [$invoice], "synthetic-payment-{$number}")
                : $this->voids($company, $payment, "synthetic-void-{$number}");
            [$balances[], $answers[]] = $payment === null
                ? [['0.00', 'paid'], [[201, ['100.00']], [201, ['0.00']]]]
                : [['900.00', 'unpaid'], [[200, ['1000.00']], [200, ['900.00']]]];
        }

        $outcomes = Parallel::run(count($tasks), fn (int $index) => $tasks[$index]());

        $this->assertSame(array_fill(0, count($tasks), null), array_column($outcomes, 'error'));
        $this->assertSame($balances, array_map(fn (string $invoice): array => $this->owed($company, $invoice), $invoices));

        foreach ($answers as $index => $possible) {
            $this->assertContains($outcomes[2 * $index + 1]['value'], $possible);
        }
    }

    /**
     * The delivery draws a note's PDF with the note locked, so a payment of its invoice waits until the PDF is drawn. The
     * two processes share a socket: the step says when it has the note, and again when it is about to save what it drew,
     * which must come before the response of the payment.
     */
    public function test_a_payment_waits_while_the_pdf_of_a_note_of_its_invoice_is_drawn(): void
    {
        $company = $this->prepared();
        $invoice = $this->invoice($company);
        $event = $this->answered($company, 'credit-notes', $invoice);
        $this->runStep($event);
        $drawing = $this->chainUntil($company, $event->aggregate_id, DeliveryEvents::PDF_DUE);
        $sockets = stream_socket_pair(STREAM_PF_UNIX, STREAM_SOCK_STREAM, 0);
        $this->assertIsArray($sockets);
        // Only if the other process fails before it says anything.
        array_map(fn ($socket): bool => stream_set_timeout($socket, 30), $sockets);

        $outcomes = Parallel::run(2, function (int $index) use ($company, $invoice, $drawing, $sockets): ?array {
            if ($index === 0) {
                $this->before(fn (string $query): bool => str_contains($query, 'from `document_lines`'), fn () => fwrite($sockets[0], '.'));
                $this->before(fn (string $query): bool => str_starts_with($query, 'update `documents`'), fn () => fwrite($sockets[0], '.'));
                $this->runStep($drawing);

                return null;
            }

            fread($sockets[1], 1);
            $answer = $this->pays($company, [$invoice], 'synthetic-payment');
            stream_set_blocking($sockets[1], false);

            return [$answer, fread($sockets[1], 1)];
        });

        $this->assertSame([[null, null], [null, [[201, ['0.00']], '.']]], array_map(fn (array $outcome): array => [$outcome['error'], $outcome['value']], $outcomes));
        $this->assertSame(DeliveryStep::Email, Document::query()->findOrFail($event->aggregate_id)->delivery_step);
    }

    /**
     * Three invoices store a balance that leaves out their accepted credit note. The API does not let a test store one, so
     * the test writes it. The acceptance of another note, a payment, and the void of one calculate the whole balance again.
     */
    public function test_a_balance_stored_wrong_is_right_after_the_next_acceptance_payment_or_void(): void
    {
        $company = $this->prepared();
        $invoices = array_map(fn (): string => $this->invoice($company), range(1, 3));
        $payment = $this->paid($company, $invoices[2]);

        foreach ($invoices as $index => $invoice) {
            $this->runStep($this->answered($company, 'credit-notes', $invoice));
            Document::query()->whereKey($invoice)->update(['receivable_amount' => ['1000.00', '1000.00', '100.00'][$index]]);
        }

        $this->runStep($this->answered($company, 'credit-notes', $invoices[0]));
        $this->paid($company, $invoices[1]);
        $this->assertSame([200, ['900.00']], $this->voids($company, $payment, null));

        $this->assertSame([['800.00', 'unpaid'], ['0.00', 'paid'], ['900.00', 'unpaid']], array_map(fn (string $invoice): array => $this->owed($company, $invoice), $invoices));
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
     * What the API serves of what is left to collect on an invoice, and its payment status.
     *
     * @return array{mixed, mixed}
     */
    private function owed(TemporaryCompany $company, string $invoice): array
    {
        $response = $this->signedIn($company->user, $company)->getJson("/api/v1/invoices/{$invoice}")->assertOk();

        return [$response->json('data.receivable_amount'), $response->json('data.payment_status')];
    }

    /** A payment of 900.00 of the invoice; its id. */
    private function paid(TemporaryCompany $company, string $invoice): string
    {
        return $this->text($this->paymentOf($company, [$invoice => '900.00'])->assertCreated()->json('data.id'));
    }

    /**
     * Records a payment of 900.00 of each invoice: the status of the response, and the balance it gives of each one.
     *
     * @param  list<string>  $invoices
     * @return array{int, mixed}
     */
    private function pays(TemporaryCompany $company, array $invoices, ?string $key): array
    {
        $response = $this->paymentOf($company, array_fill_keys($invoices, '900.00'), $key === null ? [] : ['Idempotency-Key' => $key]);

        return [$response->getStatusCode(), $response->json('data.allocations.*.balance_after')];
    }

    /**
     * Voids a payment: the status of the response, and the balance it gives of each invoice, in the entry of the void on the
     * payment's timeline.
     *
     * @return array{int, mixed}
     */
    private function voids(TemporaryCompany $company, string $payment, ?string $key): array
    {
        $response = $this->signedIn($company->user, $company)
            ->postJson("/api/v1/payments/{$payment}/void", ['reason' => 'Synthetic payment recorded twice by mistake'], $key === null ? [] : ['Idempotency-Key' => $key]);

        return [$response->getStatusCode(), $response->json('data.events.1.payload.invoices.*.balance')];
    }

    /**
     * Runs two tasks that meet at the invoice, each in a process of its own: the one given first has it locked and is about
     * to read its notes, and the other, with what it has done so far, is about to lock it. Each tells the other through a
     * socket.
     *
     * @param  array{Closure(): mixed, Closure(): mixed}  $tasks
     * @return list<array{mixed, int}> What each one gives and its attempts, each of which asks for the invoice once; its error, and 0, when it fails.
     */
    private function meeting(string $invoice, int $first, array $tasks): array
    {
        $sockets = stream_socket_pair(STREAM_PF_UNIX, STREAM_SOCK_STREAM, 0);
        $this->assertIsArray($sockets);
        // Only if the other process fails before it says anything.
        array_map(fn ($socket): bool => stream_set_timeout($socket, 30), $sockets);

        $outcomes = Parallel::run(2, function (int $index) use ($invoice, $first, $tasks, $sockets): array {
            $socket = $sockets[$index];
            $attempts = 0;

            DB::connection()->beforeExecuting(function (string $query, array $bindings) use ($invoice, &$attempts): void {
                $attempts += $this->locks($invoice, $query, $bindings) ? 1 : 0;
            });

            if ($index === $first) {
                $this->before(fn (string $query): bool => str_contains($query, '`related_document_id` = ?'), fn () => fwrite($socket, '.'));
                fread($socket, 1);
            } else {
                $this->before(fn (string $query, array $bindings): bool => $this->locks($invoice, $query, $bindings), function () use ($socket): void {
                    fwrite($socket, '.');
                    fread($socket, 1);
                });
            }

            return [$tasks[$index](), $attempts];
        });

        return array_map(fn (array $outcome): array => $outcome['value'] ?? [$outcome['error'], 0], $outcomes);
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
