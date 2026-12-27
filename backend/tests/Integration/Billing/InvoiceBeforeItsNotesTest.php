<?php

namespace Tests\Integration\Billing;

use App\Modules\Billing\Enums\DocumentStatus;
use App\Modules\Billing\Enums\ElectronicStatus;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Models\NumberTemplate;
use App\Modules\Billing\Tools\TemporaryCompany;
use App\Modules\Dian\Pipeline\ChainEvents;
use App\Support\Outbox\OutboxEvent;
use Closure;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\IntegrationTestCase;
use Tests\Support\ChainSteps;
use Tests\Support\DocumentRequests;
use Tests\Support\ForcedOrder;
use Tests\Support\PaymentRequests;

/**
 * Whoever locks a note to issue it, to resend it or to record the simulator's response to it locks its invoice first, and an
 * issue locks its numbering before both. So the requests and the steps that meet at an invoice wait there in line, and none
 * of them holds a note that another one reads: each runs once, and gives what it would give alone. An acceptance or a
 * rejection is not a request: it is the step of the chain that records the response, and here the test runs it. Every value
 * of a document enters through the API.
 */
final class InvoiceBeforeItsNotesTest extends IntegrationTestCase
{
    use ChainSteps, DocumentRequests, ForcedOrder, PaymentRequests;

    /** Each credit note reads all the others, to know what is left to credit. */
    #[DataProvider('crowds')]
    public function test_the_credit_notes_of_an_invoice_issued_at_the_same_time_each_run_once(int $count, bool $keyed, string $pending, string $left): void
    {
        $company = $this->prepared();
        $invoice = $this->invoice($company);
        $notes = array_map(fn (): string => $this->note($company, 'credit-notes', $invoice, '50'), range(1, $count));

        $answers = $this->atOnce(array_map(fn (string $note): Closure => $this->issuing($company, 'credit-notes', $note, $keyed), $notes));

        $this->assertSame(array_fill(0, $count, [[200, '50.00'], 1]), $answers);
        $this->assertNumbered($company, $notes, 'NC', $count);
        $this->assertSame(['1000.00', 'open', 'unpaid', $pending, $left], $this->balance($company, $invoice));
    }

    /** @return array<string, array{int, bool, string, string}> */
    public static function crowds(): array
    {
        return [
            'six with keys' => [6, true, '300.00', '700.00'],
            'eight with keys' => [8, true, '400.00', '600.00'],
            'twelve with keys' => [12, true, '600.00', '400.00'],
            'six without keys' => [6, false, '300.00', '700.00'],
            'eight without keys' => [8, false, '400.00', '600.00'],
            'twelve without keys' => [12, false, '600.00', '400.00'],
        ];
    }

    /**
     * Credit notes worth more than their invoice, all issued at once: exactly those that fit are issued, and each of the
     * others gets 422 with what the invoice has left. Once the simulator accepts the ones issued, the balance is what they
     * leave.
     *
     * @param  list<string>  $balance
     */
    #[DataProvider('ceilings')]
    public function test_credit_notes_issued_at_the_same_time_credit_no_more_than_their_invoice(int $count, string $price, bool $keyed, int $fit, string $refusal, array $balance): void
    {
        $company = $this->prepared();
        $invoice = $this->invoice($company);
        $notes = array_map(fn (): string => $this->note($company, 'credit-notes', $invoice, $price), range(1, $count));

        $answers = $this->atOnce(array_map(fn (string $note): Closure => $this->issuing($company, 'credit-notes', $note, $keyed), $notes));

        $this->assertSame(
            ['issued' => $fit, 'refused' => $count - $fit],
            ['issued' => $this->times([[200, "{$price}.00"], 1], $answers), 'refused' => $this->times([[422, ['lines' => [$refusal]]], 1], $answers)],
            (string) json_encode($answers),
        );
        $this->assertNumbered($company, $notes, 'NC', $fit);

        foreach (Document::query()->whereKey($notes)->where('status', DocumentStatus::Issued)->orderBy('number')->get() as $note) {
            $this->assertSame(ElectronicStatus::Accepted, $this->runChain($note)->electronic_status);
        }

        $this->assertSame($balance, $this->balance($company, $invoice));
    }

    /** @return array<string, array{int, string, bool, int, string, list<string>}> */
    public static function ceilings(): array
    {
        return [
            'six of ten fit, with keys' => [10, '150', true, 6, 'The credit note is for $ 150,00, more than the $ 100,00 left to credit on invoice TST1.', ['100.00', 'partially_credited', 'unpaid', '0.00', '100.00']],
            'four of eight take it all, without keys' => [8, '250', false, 4, 'The credit note is for $ 250,00, more than the $ 0,00 left to credit on invoice TST1.', ['0.00', 'credited', 'unpaid', '0.00', '0.00']],
        ];
    }

    /**
     * Each type has a numbering of its own, so the two only meet at the invoice: the first one has it and is about to read
     * its notes, and the other, with what it has done so far, is about to lock it.
     */
    #[DataProvider('types')]
    public function test_a_credit_note_and_a_debit_note_of_an_invoice_issued_at_the_same_time_each_run_once(string $first, string $second): void
    {
        $company = $this->prepared();
        $invoice = $this->invoice($company);
        [$ahead, $behind] = array_map(fn (string $path): string => $this->note($company, $path, $invoice, '100'), [$first, $second]);

        $answers = $this->inOrder(
            $this->issuing($company, $first, $ahead, true),
            $this->readingItsNotes(),
            $this->issuing($company, $second, $behind, true),
            $this->locking($invoice),
        );

        $this->assertSame([[[200, '100.00'], 1], [[200, '100.00'], 1]], $answers);
        $this->assertNumbered($company, [$ahead], $first === 'credit-notes' ? 'NC' : 'ND', 1);
        $this->assertNumbered($company, [$behind], $second === 'credit-notes' ? 'NC' : 'ND', 1);
        $this->assertSame(['1000.00', 'open', 'unpaid', '100.00', '900.00'], $this->balance($company, $invoice));
    }

    /** @return array<string, array{string, string}> */
    public static function types(): array
    {
        return [
            'the credit note has the invoice' => ['credit-notes', 'debit-notes'],
            'the debit note has the invoice' => ['debit-notes', 'credit-notes'],
        ];
    }

    /**
     * What one does with a credit note of the invoice while the other does its own with another one: the first has the
     * invoice and is about to read its notes, and the second, with what it has done so far, is about to lock it. The balance
     * counts those that the simulator accepts in the end. A rejection does not change the invoice, but it asks for it too:
     * its step learns what the response is with the note locked, when it is too late to ask.
     */
    #[DataProvider('pairs')]
    public function test_what_is_done_with_two_notes_that_meet_at_their_invoice_runs_once_each(string $first, string $second, bool $keyed, string $receivable): void
    {
        $company = $this->prepared();
        $invoice = $this->invoice($company);
        [$ahead, $behind] = array_map(fn (string $step): array => $this->ready($company, $invoice, $step, $keyed), [$first, $second]);

        $given = $this->inOrder($ahead['run'], $this->readingItsNotes(), $behind['run'], $this->locking($invoice));

        $this->assertSame([[$ahead['alone'], 1], [$behind['alone'], 1]], $given);
        $this->assertNumbered($company, [$ahead['note'], $behind['note']], 'NC', 2);

        foreach ([$ahead, $behind] as $ready) {
            $this->assertSame($ready['ends'], $this->runChain(Document::query()->findOrFail($ready['note']))->electronic_status);
        }

        $this->assertSame([$receivable, 'partially_credited', 'unpaid', '0.00', $receivable], $this->balance($company, $invoice));
    }

    /** @return array<string, array{string, string, bool, string}> */
    public static function pairs(): array
    {
        return [
            'an acceptance has the invoice, and an issue asks for it' => ['acceptance', 'issue', true, '800.00'],
            'an issue has the invoice, and an acceptance asks for it' => ['issue', 'acceptance', true, '800.00'],
            'an acceptance has the invoice, and a resend asks for it' => ['acceptance', 'resend', true, '800.00'],
            'a resend has the invoice, and an acceptance asks for it' => ['resend', 'acceptance', true, '800.00'],
            'an issue has the invoice, and a resend asks for it' => ['issue', 'resend', true, '800.00'],
            'an acceptance has the invoice, and another one asks for it' => ['acceptance', 'acceptance', true, '800.00'],
            'a resend has the invoice, and another one asks for it, without keys' => ['resend', 'resend', false, '800.00'],
            'an issue has the invoice, and a rejection asks for it' => ['issue', 'rejection', true, '900.00'],
        ];
    }

    /**
     * SimultaneousAcceptancesTest runs a payment, or the void of one, that has the invoice next to each step of a note that
     * asks for it. This is the pair it leaves out: the void of a payment of 900.00, and the resend of a credit note, with an
     * Idempotency-Key or without one, as the web app sends it.
     */
    #[DataProvider('keys')]
    public function test_a_void_that_has_the_invoice_and_the_resend_of_its_note_each_run_once(bool $keyed): void
    {
        $company = $this->prepared();
        $invoice = $this->invoice($company);
        $payment = $this->text($this->paymentOf($company, [$invoice => '900.00'])->assertCreated()->json('data.id'));
        $resend = $this->ready($company, $invoice, 'resend', $keyed);

        $given = $this->inOrder(
            function () use ($company, $payment): array {
                $response = $this->signedIn($company->user, $company)->postJson("/api/v1/payments/{$payment}/void", ['reason' => 'Synthetic payment recorded twice by mistake']);

                return [$response->getStatusCode(), $response->json('data.events.1.payload.invoices.*.balance')];
            },
            $this->readingItsNotes(),
            $resend['run'],
            $this->locking($invoice),
        );

        $this->assertSame([[[200, ['1000.00']], 1], [$resend['alone'], 1]], $given);
        $this->assertNumbered($company, [$resend['note']], 'NC', 1);
        $this->assertSame($resend['ends'], $this->runChain(Document::query()->findOrFail($resend['note']))->electronic_status);
        $this->assertSame(['900.00', 'partially_credited', 'unpaid', '0.00', '900.00'], $this->balance($company, $invoice));
    }

    /** Two requests for each of three notes, one of them with a key: one issues the note, and the other finds it issued. */
    public function test_a_note_that_two_requests_issue_at_the_same_time_takes_one_number(): void
    {
        $company = $this->prepared();
        $invoice = $this->invoice($company);
        $notes = array_map(fn (): string => $this->note($company, 'credit-notes', $invoice, '100'), range(1, 3));

        $answers = $this->atOnce(array_merge(...array_map(fn (string $note): array => [$this->issuing($company, 'credit-notes', $note, true), $this->issuing($company, 'credit-notes', $note, false)], $notes)));

        foreach (array_chunk($answers, 2) as $both) {
            $this->assertSame([1, 1], [$this->times([[200, '100.00'], 1], $both), $this->times([[409, 'This credit note is already issued.'], 1], $both)], (string) json_encode($both));
        }

        $this->assertNumbered($company, $notes, 'NC', 3);
        $this->assertSame(['1000.00', 'open', 'unpaid', '300.00', '700.00'], $this->balance($company, $invoice));
    }

    /** The second click on a note that is already issued waits for no row but the note's, which is enough to refuse it. */
    #[DataProvider('keys')]
    public function test_a_note_already_issued_is_refused_with_its_row_alone(bool $keyed): void
    {
        $company = $this->prepared();
        $invoice = $this->invoice($company);
        $note = $this->note($company, 'credit-notes', $invoice, '100');
        $rows = ['numbering' => $this->numberingOf($company, 'credit-notes', $note), 'invoice' => $invoice, 'note' => $note];
        $this->assertSame([200, '100.00'], $this->issueAnswer($company, 'credit-notes', $note));

        [$answer, $done] = $this->watched($this->issuing($company, 'credit-notes', $note, $keyed), $rows);

        $this->assertSame([[409, 'This credit note is already issued.'], ['note']], [$answer, array_values(array_diff($done, ['other']))]);
    }

    /**
     * A change moves the draft to another numbering once its issue has read which one it had, and is about to lock its first
     * row. The note takes its number from the numbering it has when it is issued, and the other one gives none. The issue
     * finds the change once it has the note, and starts again: it never locks a numbering after an invoice, where whoever
     * drafts another note of the two would wait for it.
     */
    #[DataProvider('numberings')]
    public function test_a_note_whose_numbering_changes_while_its_issue_waits_takes_the_number_of_the_new_one(bool $keyed, bool $named): void
    {
        $company = $this->prepared();
        $invoice = $this->invoice($company);
        $note = $this->note($company, 'credit-notes', $invoice, '100');
        $before = $this->numberingOf($company, 'credit-notes', $note);
        // The default from now on.
        $after = $this->noteNumbering($company, 'credit-notes', 'NX');

        $answers = $this->inOrder(
            $this->moving($company, 'credit-notes', $note, $named ? $after : null),
            null,
            function () use ($company, $invoice, $note, $keyed, $before, $after): array {
                [$answer, $done] = $this->watched($this->issuing($company, 'credit-notes', $note, $keyed), ['before' => $before, 'after' => $after, 'invoice' => $invoice, 'note' => $note]);

                return [...$answer, array_values(array_diff($done, ['other']))];
            },
            fn (string $query): bool => str_ends_with($query, 'for update'),
        );

        $this->assertSame([[[200, '100.00'], 1], [[200, '100.00', ['before', 'invoice', 'note', 'after', 'invoice', 'note']], 2]], $answers);
        $this->assertNumbered($company, [$note], 'NX', 1);
        $this->assertSame([$after, 1], [$this->numberingOf($company, 'credit-notes', $note), NumberTemplate::query()->findOrFail($before)->next_number]);
        $this->assertSame(['1000.00', 'open', 'unpaid', '100.00', '900.00'], $this->balance($company, $invoice));
    }

    /** @return array<string, array{bool, bool}> */
    public static function numberings(): array
    {
        return [
            'to another one, with a key' => [true, true],
            'to another one, without a key' => [false, true],
            'to none, which means the default one, with a key' => [true, false],
            'to none, which means the default one, without a key' => [false, false],
        ];
    }

    /**
     * A plain read shows a transaction the data as it was at its first one. Without a key, none of these transactions reads
     * anything that way until it has its locks, so it sees what was committed while it waited for them.
     *
     * @param  list<string>  $order
     */
    #[DataProvider('orders')]
    public function test_a_note_is_locked_after_its_invoice_and_before_anything_is_read(string $step, array $order): void
    {
        $company = $this->prepared();
        $invoice = $this->invoice($company);
        $ready = $this->ready($company, $invoice, $step, false);
        $rows = ['numbering' => $this->numberingOf($company, 'credit-notes', $ready['note']), 'invoice' => $invoice, 'note' => $ready['note']];

        $this->assertSame([[$ready['alone'], 1], [...$order, 'other']], $this->watched(fn (): array => $this->attempted($ready['run']), $rows));
    }

    /** @return array<string, array{string, list<string>}> */
    public static function orders(): array
    {
        return [
            'an issue' => ['issue', ['numbering', 'invoice', 'note']],
            'a resend' => ['resend', ['invoice', 'note']],
            'an acceptance' => ['acceptance', ['invoice', 'note']],
            'a rejection' => ['rejection', ['invoice', 'note']],
        ];
    }

    /**
     * What can still meet. A change of a draft holds its row, and moving it to another numbering makes the database lock that
     * one too. The issue of a credit note that has that numbering, and reads the notes of the invoice, waits for the draft:
     * the database ends one of the two, which runs again. The issue of a debit note reads them too, for the limit of the
     * invoice's balance, but waits for none of them, so both run once.
     */
    #[DataProvider('moves')]
    public function test_a_draft_moves_to_the_numbering_of_the_issue_of_another_note_of_its_invoice(string $path, bool $keyed, int $attempts, string $pending, string $left): void
    {
        $company = $this->prepared();
        $invoice = $this->invoice($company);
        $moved = $this->note($company, $path, $invoice, '100');
        $numbering = $this->noteNumbering($company, $path, 'NX');
        $issued = $this->note($company, $path, $invoice, '100');

        $answers = $this->inOrder(
            $this->issuing($company, $path, $issued, $keyed),
            $this->readingItsNotes(),
            $this->moving($company, $path, $moved, $numbering),
            fn (string $query): bool => str_starts_with($query, 'update `documents`'),
        );

        $this->assertSame([[200, '100.00'], [200, '100.00'], $attempts], [$answers[0][0], $answers[1][0], $answers[0][1] + $answers[1][1]], (string) json_encode($answers));
        $this->assertNumbered($company, [$issued], 'NX', 1);
        $this->assertSame($numbering, $this->numberingOf($company, $path, $moved));
        $this->assertSame(['1000.00', 'open', 'unpaid', $pending, $left], $this->balance($company, $invoice));
    }

    /** @return array<string, array{string, bool, int, string, string}> */
    public static function moves(): array
    {
        return [
            'credit notes, with a key: one of the two runs again' => ['credit-notes', true, 3, '100.00', '900.00'],
            'credit notes, without a key: one of the two runs again' => ['credit-notes', false, 3, '100.00', '900.00'],
            'debit notes, with a key: each runs once' => ['debit-notes', true, 2, '0.00', '1000.00'],
            'debit notes, without a key: each runs once' => ['debit-notes', false, 2, '0.00', '1000.00'],
        ];
    }

    /** @return array<string, array{bool}> */
    public static function keys(): array
    {
        return ['with a key' => [true], 'without a key' => [false]];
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

    /** The draft of a note of the invoice, of the amount given; its id. */
    private function note(TemporaryCompany $company, string $path, string $invoice, string $price): string
    {
        return $this->draft($company, $path, ['related_document_id' => $invoice, 'lines' => $this->line($price)]);
    }

    /** @return list<array<string, string|null>> */
    private function line(string $price): array
    {
        return [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => $price, 'tax_id' => null]];
    }

    /**
     * The request that issues a note, with an Idempotency-Key, as the web app sends it, or without one.
     *
     * @return Closure(): array{int, mixed}
     */
    private function issuing(TemporaryCompany $company, string $path, string $note, bool $keyed): Closure
    {
        return fn (): array => $this->issueAnswer($company, $path, $note, key: $keyed ? "synthetic-issue-{$note}" : null);
    }

    /**
     * The request that moves the draft of a note to another numbering, or to none.
     *
     * @return Closure(): array{int, mixed}
     */
    private function moving(TemporaryCompany $company, string $path, string $note, ?string $numbering): Closure
    {
        return fn (): array => $this->answer($this->signedIn($company->user, $company)->patchJson("/api/v1/{$path}/{$note}", ['number_template_id' => $numbering]));
    }

    /**
     * A credit note of 100.00 of the invoice, as far as it gets before its issue, its resend, its acceptance or its
     * rejection: its id, what runs next, what that gives alone and how the note ends. A request has an Idempotency-Key or
     * not, as said.
     *
     * @return array{note: string, run: Closure(): mixed, alone: array{int, mixed}|null, ends: ElectronicStatus}
     */
    private function ready(TemporaryCompany $company, string $invoice, string $step, bool $keyed): array
    {
        $note = $this->note($company, 'credit-notes', $invoice, '100');

        if ($step === 'issue') {
            return ['note' => $note, 'run' => $this->issuing($company, 'credit-notes', $note, $keyed), 'alone' => [200, '100.00'], 'ends' => ElectronicStatus::Accepted];
        }

        if ($step !== 'acceptance') {
            $this->simulator()->setMode($company->company->identification_number, ['mode' => 'reject', 'rule' => 'CAU14', 'count' => 1]);
        }

        $this->assertSame([200, '100.00'], $this->issueAnswer($company, 'credit-notes', $note));

        if ($step !== 'resend') {
            $event = $this->chainUntil($company, $note, ChainEvents::RESPONSE_RECEIVED);

            return ['note' => $note, 'run' => fn () => $this->runStep($event), 'alone' => null, 'ends' => $step === 'acceptance' ? ElectronicStatus::Accepted : ElectronicStatus::Rejected];
        }

        $this->actingIn($company);
        $this->assertSame(ElectronicStatus::Rejected, $this->runChain(Document::query()->findOrFail($note))->electronic_status);

        return [
            'note' => $note,
            'run' => fn (): array => $this->answer($this->signedIn($company->user, $company)->postJson("/api/v1/credit-notes/{$note}/resend", [], $keyed ? ['Idempotency-Key' => "synthetic-resend-{$note}"] : [])),
            'alone' => [200, '100.00'],
            'ends' => ElectronicStatus::Accepted,
        ];
    }

    /**
     * What the API gives of an invoice's balance: what is left to collect, its two statuses, what its credit notes still on
     * their way take, and what is left to credit.
     *
     * @return list<mixed>
     */
    private function balance(TemporaryCompany $company, string $invoice): array
    {
        $response = $this->signedIn($company->user, $company)->getJson("/api/v1/invoices/{$invoice}")->assertOk();

        return array_map(fn (string $field): mixed => $response->json("data.{$field}"), ['receivable_amount', 'balance_status', 'payment_status', 'balance.pending_credits', 'balance.remaining_to_credit']);
    }

    /** The numbering of a note. */
    private function numberingOf(TemporaryCompany $company, string $path, string $note): string
    {
        return $this->text($this->signedIn($company->user, $company)->getJson("/api/v1/{$path}/{$note}")->assertOk()->json('data.number_template_id'));
    }

    /**
     * How many of some answers are the one given.
     *
     * @param  list<mixed>  $answers
     */
    private function times(mixed $answer, array $answers): int
    {
        return count(array_keys($answers, $answer, true));
    }

    /**
     * As many of the notes as said have a number, from 1 and without gaps or repeats, and one event that starts their chain.
     * The others have neither, and their numbering gives the next number.
     *
     * @param  list<string>  $notes
     */
    private function assertNumbered(TemporaryCompany $company, array $notes, string $prefix, int $count): void
    {
        $this->actingIn($company);
        $issued = Document::query()->whereKey($notes)->where('status', DocumentStatus::Issued)->orderBy('number')->get();

        $this->assertSame(array_map(fn (int $number): string => $prefix.$number, range(1, $count)), $issued->pluck('full_number')->all());
        $this->assertSame($count + 1, NumberTemplate::query()->where('prefix', $prefix)->firstOrFail()->next_number);
        $this->assertEqualsCanonicalizing($issued->modelKeys(), OutboxEvent::query()
            ->whereIn('aggregate_id', $notes)
            ->whereIn('type', [ChainEvents::CREDIT_NOTE_ISSUED, ChainEvents::DEBIT_NOTE_ISSUED])
            ->pluck('aggregate_id')
            ->all());
    }
}
