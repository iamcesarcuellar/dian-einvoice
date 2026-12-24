<?php

namespace Tests\Integration\Billing;

use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Models\NumberTemplate;
use App\Modules\Billing\Tools\TemporaryCompany;
use App\Modules\Dian\Pipeline\ChainEvents;
use App\Support\Outbox\OutboxEvent;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\IntegrationTestCase;
use Tests\Support\CountsAttempts;
use Tests\Support\DocumentRequests;
use Tests\Support\Parallel;

/**
 * Notes that several requests issue or draft at the same time, each request in a process of its own and with an
 * Idempotency-Key, as the web app sends them. Each gets the response it would get alone, and does its work once. A request
 * that locks its rows in the same order as the others runs once; the credit notes of an invoice, which read each other with
 * locks, can end in a deadlock, and the API then runs the request again. Every value enters through the API.
 */
final class SimultaneousNotesTest extends IntegrationTestCase
{
    use CountsAttempts, DocumentRequests;

    private const array LINES = [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '100', 'tax_id' => null]];

    /**
     * Two credit notes and two debit notes are issued while another note of the invoice of each is drafted. A draft refers to
     * its numbering and its invoice, and the database locks them in that order: an issue that locked the invoice first would
     * wait for the draft, and the draft for the issue.
     */
    public function test_a_note_is_issued_while_another_note_of_its_invoice_is_drafted(): void
    {
        $company = $this->company();
        $this->noteNumbering($company, 'credit-notes', 'NC');
        $this->noteNumbering($company, 'debit-notes', 'ND');
        $paths = ['credit-notes', 'debit-notes', 'credit-notes', 'debit-notes'];
        $bodies = array_map(fn (string $path, string $invoice): array => $this->note($company, $path, $invoice), $paths, $this->invoices($company, count($paths)));
        $notes = array_map(fn (string $path, array $body): string => $this->draft($company, $path, $body), $paths, $bodies);

        $answers = array_column(Parallel::run(2 * count($notes), function (int $index) use ($company, $paths, $bodies, $notes): array {
            $pair = intdiv($index, 2);

            return $this->counted(fn (): array => $index % 2 === 0
                ? $this->issueAnswer($company, $paths[$pair], $notes[$pair], key: "synthetic-issue-{$pair}")
                : $this->create($company, $paths[$pair], $bodies[$pair], "synthetic-draft-{$pair}"));
        }), 'value');

        $this->assertSame(array_merge(...array_fill(0, count($notes), [[[200, '100.00'], 1], [[201, '100.00'], 1]])), $answers);
        $this->assertIssuedOnce($company, $notes, ['NC1', 'ND1', 'NC2', 'ND2']);
    }

    /**
     * The checks of a note read the other notes of its invoice with locks that also hold back a new note next to them. The
     * request that drafts one locks its numbering before that place, so an issue must lock the numbering before the notes.
     *
     * Here the test locks the numbering for the draft's request, right before the insert that would lock it, so the draft
     * asks for its place just as the issue asks for the numbering: each process tells the other through a socket.
     */
    #[DataProvider('types')]
    public function test_a_note_is_issued_while_a_note_of_another_invoice_is_drafted(string $path): void
    {
        $company = $this->company();
        $numbering = $this->noteNumbering($company, $path, 'NT');
        // The place of the next invoice's first note is right after the notes of the first one.
        [$body, $next] = array_map(fn (string $invoice): array => $this->note($company, $path, $invoice), $this->invoices($company, 2));
        $note = $this->draft($company, $path, $body);
        $sockets = stream_socket_pair(STREAM_PF_UNIX, STREAM_SOCK_STREAM, 0);
        $this->assertIsArray($sockets);
        [$issuer, $creator] = $sockets;
        // Only if the other process fails before it says anything.
        stream_set_timeout($issuer, 30);
        stream_set_timeout($creator, 30);

        $outcomes = Parallel::run(2, function (int $index) use ($company, $path, $numbering, $next, $note, $issuer, $creator): array {
            $reached = false;

            DB::connection()->beforeExecuting(function (string $query) use ($index, $numbering, $issuer, $creator, &$reached): void {
                if ($reached || ! ($index === 0 ? str_contains($query, 'number_templates') && str_ends_with($query, 'for update') : str_starts_with($query, 'insert into `documents`'))) {
                    return;
                }

                $reached = true;

                if ($index === 0) {
                    fwrite($issuer, '.');

                    return;
                }

                NumberTemplate::query()->whereKey($numbering)->sharedLock()->firstOrFail();
                fwrite($creator, '.');
                fread($creator, 1);
            });

            if ($index === 0) {
                fread($issuer, 1);

                return $this->counted(fn (): array => $this->issueAnswer($company, $path, $note, key: 'synthetic-issue'));
            }

            return $this->counted(fn (): array => $this->create($company, $path, $next, 'synthetic-draft'));
        });

        $this->assertSame([[[200, '100.00'], 1], [[201, '100.00'], 1]], array_column($outcomes, 'value'));
        $this->assertIssuedOnce($company, [$note], ['NT1']);
    }

    /** @return array<string, array{string}> */
    public static function types(): array
    {
        return ['credit notes' => ['credit-notes'], 'debit notes' => ['debit-notes']];
    }

    /** Three invoices, so nine issues at the same time. */
    public function test_three_credit_notes_of_an_invoice_are_issued_at_the_same_time(): void
    {
        $company = $this->company();
        $this->noteNumbering($company, 'credit-notes', 'NC');
        $invoices = $this->invoices($company, 3);
        $notes = array_map(fn (string $invoice): string => $this->draft($company, 'credit-notes', $this->note($company, 'credit-notes', $invoice)), [...$invoices, ...$invoices, ...$invoices]);

        $answers = array_column(Parallel::run(count($notes), fn (int $index): array => $this->issueAnswer($company, 'credit-notes', $notes[$index], key: "synthetic-issue-{$index}")), 'value');

        $this->assertSame(array_fill(0, count($notes), [200, '100.00']), $answers);
        $this->assertIssuedOnce($company, $notes, ['NC1', 'NC2', 'NC3', 'NC4', 'NC5', 'NC6', 'NC7', 'NC8', 'NC9']);
    }

    /** The check of a debit note waits for no other note, so none of them runs again. */
    public function test_three_debit_notes_of_an_invoice_issued_at_the_same_time_run_once(): void
    {
        $company = $this->company();
        $this->noteNumbering($company, 'debit-notes', 'ND');
        [$invoice] = $this->invoices($company, 1);
        $notes = array_map(fn (): string => $this->draft($company, 'debit-notes', $this->note($company, 'debit-notes', $invoice)), [1, 2, 3]);

        $answers = array_column(Parallel::run(count($notes), fn (int $index): array => $this->counted(fn (): array => $this->issueAnswer($company, 'debit-notes', $notes[$index], key: "synthetic-issue-{$index}"))), 'value');

        $this->assertSame(array_fill(0, count($notes), [[200, '100.00'], 1]), $answers);
        $this->assertIssuedOnce($company, $notes, ['ND1', 'ND2', 'ND3']);
    }

    /**
     * Each note has one of the numbers given, which are all taken, and one event that starts its chain.
     *
     * @param  list<string>  $notes
     * @param  list<string>  $numbers
     */
    private function assertIssuedOnce(TemporaryCompany $company, array $notes, array $numbers): void
    {
        $this->actingIn($company);
        $this->assertEqualsCanonicalizing($numbers, Document::query()->whereKey($notes)->pluck('full_number')->all());
        $this->assertEqualsCanonicalizing($notes, OutboxEvent::query()
            ->whereIn('aggregate_id', $notes)
            ->whereIn('type', [ChainEvents::CREDIT_NOTE_ISSUED, ChainEvents::DEBIT_NOTE_ISSUED])
            ->pluck('aggregate_id')
            ->all());
    }

    /**
     * Accepted invoices of 1,000.00 each, in the order in which they were made; their ids.
     *
     * @return list<string>
     */
    private function invoices(TemporaryCompany $company, int $count): array
    {
        $lines = [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '1000', 'tax_id' => null]];

        return array_map(fn (): string => $this->accepted($company, 'invoices', ['lines' => $lines])->id, range(1, $count));
    }

    /**
     * What a request that drafts a note of an invoice, of 100.00, carries.
     *
     * @return array<string, mixed>
     */
    private function note(TemporaryCompany $company, string $path, string $invoice): array
    {
        return [...$this->header($company, $path), 'related_document_id' => $invoice, 'lines' => self::LINES];
    }

    /**
     * Drafts a note with an Idempotency-Key.
     *
     * @param  array<string, mixed>  $body
     * @return array{int, mixed}
     */
    private function create(TemporaryCompany $company, string $path, array $body, string $key): array
    {
        return $this->answer($this->signedIn($company->user, $company)->postJson("/api/v1/{$path}", $body, ['Idempotency-Key' => $key]));
    }
}
