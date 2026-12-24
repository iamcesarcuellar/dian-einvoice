<?php

namespace Tests\Integration\Billing;

use App\Modules\Billing\Enums\DocumentStatus;
use App\Modules\Billing\Enums\ElectronicStatus;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Models\NumberTemplate;
use App\Modules\Billing\Tools\TemporaryCompany;
use App\Modules\Delivery\Tools\LongestValues;
use App\Modules\Reference\Enums\WithholdingType;
use Brick\Math\BigDecimal;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\IntegrationTestCase;
use Tests\Support\DocumentRequests;
use Tests\Support\Parallel;

/**
 * The balance of an invoice moves with the net to receive of each note the local simulator accepts, and it can hold
 * 9,999,999,999,999,999.99, above or below zero. A note that could take it further is not issued: 422 on lines, with a
 * message in the request's language that names the invoice, and the note stays a draft, takes no number and is not sent.
 * The notes already issued and not rejected count, whichever way the simulator will answer. Every value enters through
 * the API, in the request a client of it sends.
 */
final class BalanceLimitTest extends IntegrationTestCase
{
    use DocumentRequests;

    public function test_a_debit_note_that_would_take_the_balance_too_far_below_zero_is_not_issued(): void
    {
        $company = $this->issuer();
        // The withholding takes the whole invoice: nothing is left to collect, and all of it can be credited.
        $invoice = $this->accepted($company, 'invoices', [
            'lines' => [$this->line('10000', LongestValues::DECIMAL)],
            'withholding_ids' => [$this->newWithholding($company, WithholdingType::ReteFuente, '100')],
        ]);
        $this->accepted($company, 'credit-notes', ['lines' => [$this->line('10000', '777777777777.777777')]]);
        $this->assertBalance('-7777777777777777.77', $invoice);

        // 5,000,000,000,000,000.00 less 99.9999 % and 99.999 % of it: a net to receive of -4,999,945,000,000,000.00.
        $note = $this->draft($company, 'debit-notes', [
            'lines' => [$this->line('5000', LongestValues::DECIMAL)],
            'withholding_ids' => [$this->newWithholding($company, WithholdingType::ReteFuente, '99.9999'), $this->newWithholding($company, WithholdingType::ReteIca, '99.999')],
        ]);

        $this->assertNotIssued($company, 'debit-notes', $note, $this->falls('$ -12.777.722.777.777.777,77'));
        $this->assertBalance('-7777777777777777.77', $invoice);
    }

    public function test_the_balance_falls_to_the_largest_amount_below_zero_and_not_a_cent_further(): void
    {
        $company = $this->issuer();
        $whole = $this->newWithholding($company, WithholdingType::ReteFuente, '100');
        $line = $this->line('10000', LongestValues::DECIMAL);
        $invoice = $this->accepted($company, 'invoices', ['lines' => [$line], 'withholding_ids' => [$whole]]);

        $this->accepted($company, 'credit-notes', ['lines' => [$line]]);
        $this->assertBalance('-'.LongestValues::AMOUNT, $invoice);

        // One cent less two withholdings of 100 %: a net to receive of -0.01.
        $cent = $this->draft($company, 'debit-notes', ['lines' => [$this->line('1', '0.01')], 'withholding_ids' => [$whole, $this->newWithholding($company, WithholdingType::ReteIca, '100')]]);
        $this->assertNotIssued($company, 'debit-notes', $cent, $this->falls('$ -10.000.000.000.000.000,00'));
    }

    public function test_the_balance_rises_to_the_largest_amount_and_not_a_cent_further(): void
    {
        $company = $this->issuer();
        $invoice = $this->accepted($company, 'invoices', ['lines' => [$this->line('10000', '999999999999.899999')]]);

        $this->accepted($company, 'debit-notes', ['lines' => [$this->line('1', '1000')]]);
        $this->assertBalance(LongestValues::AMOUNT, $invoice);

        $cent = $this->draft($company, 'debit-notes', ['lines' => [$this->line('1', '0.01')]]);
        $this->assertNotIssued($company, 'debit-notes', $cent, $this->rises('$ 10.000.000.000.000.000,00'));

        // A credit note can raise the balance too: one cent less two withholdings of 100 % is a net to receive of -0.01.
        $withholdings = [$this->newWithholding($company, WithholdingType::ReteFuente, '100'), $this->newWithholding($company, WithholdingType::ReteIca, '100')];
        $credit = $this->draft($company, 'credit-notes', ['lines' => [$this->line('1', '0.01')], 'withholding_ids' => $withholdings]);
        $this->assertNotIssued($company, 'credit-notes', $credit, $this->rises('$ 10.000.000.000.000.000,00'));

        // Without them, it makes room for the debit note.
        $this->accepted($company, 'credit-notes', ['lines' => [$this->line('1', '0.01')]]);
        $this->assertSame([200, '0.01'], $this->issueAnswer($company, 'debit-notes', $cent));
        $this->runChain(Document::query()->findOrFail($cent));
        $this->assertBalance(LongestValues::AMOUNT, $invoice);
    }

    /**
     * Two debit notes that fit an invoice of 1,000 one by one, and as far as the two take its balance.
     *
     * @return array<string, array{array{string, string}, array{string, string}, string}>
     */
    public static function pairs(): array
    {
        return [
            'more than half the limit each' => [['7500', '800000000000'], ['7500', '800000000000'], '$ 12.000.000.000.001.000,00'],
            'one up to the limit and one of a cent' => [['10000', '999999999999.899999'], ['1', '0.01'], '$ 10.000.000.000.000.000,00'],
        ];
    }

    /**
     * @param  array{string, string}  $first
     * @param  array{string, string}  $second
     */
    #[DataProvider('pairs')]
    public function test_two_debit_notes_issued_at_the_same_time_cannot_pass_the_limit_together(array $first, array $second, string $together): void
    {
        $company = $this->issuer();
        $invoice = $this->accepted($company, 'invoices', ['lines' => [$this->line('1', '1000')]]);
        $notes = array_map(fn (array $line): string => $this->draft($company, 'debit-notes', ['lines' => [$this->line(...$line)]]), [$first, $second]);

        $answers = array_column(Parallel::run(2, fn (int $index): array => $this->issueAnswer($company, 'debit-notes', $notes[$index], key: "synthetic-debit-note-{$index}")), 'value');
        sort($answers);

        $issued = Document::query()->whereKey($notes)->where('status', DocumentStatus::Issued)->sole();
        $this->assertSame([[200, (string) $issued->payable_amount], $this->rises($together)['en']], $answers);
        $this->assertSame(ElectronicStatus::Accepted, $this->runChain($issued)->electronic_status);
        $this->assertBalance((string) BigDecimal::of('1000.00')->plus((string) $issued->amount_due), $invoice);
    }

    public function test_a_note_on_its_way_counts_until_it_is_rejected_and_a_rejected_one_is_checked_again_when_it_is_resent(): void
    {
        $company = $this->issuer();
        $invoice = $this->accepted($company, 'invoices', ['lines' => [$this->line('1', '1000')]]);
        [$first, $second] = $this->halves($company);
        $refused = $this->rises('$ 12.000.000.000.001.000,00');

        // The first one is issued and waits for the simulator, so the second one does not fit.
        $this->simulator()->setMode($company->company->identification_number, ['mode' => 'reject', 'rule' => 'DAU14', 'count' => 1]);
        $this->assertSame([200, '6000000000000000.00'], $this->issueAnswer($company, 'debit-notes', $first));
        $this->assertNotIssued($company, 'debit-notes', $second, $refused);

        // The simulator rejects the first one, and the second one takes its room.
        $this->assertSame(ElectronicStatus::Rejected, $this->runChain(Document::query()->findOrFail($first))->electronic_status);
        $this->assertSame([200, '6000000000000000.00'], $this->issueAnswer($company, 'debit-notes', $second));
        $this->assertSame(ElectronicStatus::Accepted, $this->runChain(Document::query()->findOrFail($second))->electronic_status);
        $this->assertBalance('6000000000001000.00', $invoice);

        // The first one is not sent again.
        $api = $this->signedIn($company->user, $company);
        $resend = fn (string $language): array => $this->answer($api->postJson("/api/v1/debit-notes/{$first}/resend", [], ['Accept-Language' => $language]));
        $this->assertSame($refused, ['en' => $resend('en'), 'es' => $resend('es')]);
        $this->assertSame(ElectronicStatus::Rejected, $this->runChain(Document::query()->findOrFail($first))->electronic_status);
    }

    public function test_a_payment_makes_no_room_for_a_note_since_voiding_it_gives_the_balance_back(): void
    {
        $company = $this->issuer();
        $invoice = $this->accepted($company, 'invoices', ['lines' => [$this->line('10000', LongestValues::DECIMAL)]]);
        $api = $this->signedIn($company->user, $company);
        $payment = $this->text($api->postJson('/api/v1/payments', [
            'contact_id' => $company->customer()->id,
            'payment_date' => Carbon::now('America/Bogota')->toDateString(),
            'payment_means_code' => '47',
            'allocations' => [['document_id' => $invoice->id, 'amount' => LongestValues::AMOUNT]],
        ])->assertCreated()->json('data.id'));
        $this->assertBalance('0.00', $invoice);

        $note = $this->draft($company, 'debit-notes', ['lines' => [$this->line('1', '1000')]]);
        $this->assertNotIssued($company, 'debit-notes', $note, $this->rises('$ 10.000.000.000.000.999,99'));

        $api->postJson("/api/v1/payments/{$payment}/void", ['reason' => 'Synthetic payment recorded twice by mistake'])->assertOk();
        $this->assertBalance(LongestValues::AMOUNT, $invoice);
    }

    /**
     * The check must not make debit notes issued at the same time wait for each other: the database would end one of them
     * for a deadlock. The API would run it again, and its response would not show it: SimultaneousNotesTest counts how many
     * times each one runs.
     */
    public function test_ordinary_debit_notes_issued_at_the_same_time_with_a_key_are_all_issued(): void
    {
        $company = $this->issuer();
        $invoice = $this->accepted($company, 'invoices', ['lines' => [$this->line('1', '1000')]]);
        $notes = array_map(fn (): string => $this->draft($company, 'debit-notes', ['lines' => [$this->line('1', '500')]]), [1, 2, 3]);

        $outcomes = Parallel::run(3, fn (int $index): array => $this->issueAnswer($company, 'debit-notes', $notes[$index], key: "synthetic-debit-note-{$index}"));

        $this->assertSame(array_fill(0, 3, [200, '500.00']), array_column($outcomes, 'value'));

        foreach ($notes as $note) {
            $this->assertSame(ElectronicStatus::Accepted, $this->runChain(Document::query()->findOrFail($note))->electronic_status);
        }

        $this->assertBalance('2500.00', $invoice);
    }

    /**
     * The check reads the invoice's other notes with locks that also hold back a new note next to them. The request that
     * creates a draft locks its numbering, which the draft refers to, before its place next to them. An issue that locked
     * the notes first and the numbering after would wait for that request, and that request for the issue. The API would run
     * the issue again: SimultaneousNotesTest counts how many times it runs.
     *
     * Here the draft's request holds the numbering from the start, and asks for its place just as the issue asks for the
     * numbering: each process tells the other through a socket.
     */
    public function test_a_debit_note_is_issued_while_a_draft_for_another_invoice_is_created(): void
    {
        $company = $this->company();
        $numbering = $this->noteNumbering($company, 'debit-notes', 'ND');
        [$invoice, $next] = array_map(fn (): Document => $this->accepted($company, 'invoices', ['lines' => [$this->line('1', '1000')]]), [1, 2]);
        $body = ['lines' => [$this->line('1', '500')], ...$this->header($company, 'debit-notes')];
        $note = $this->draft($company, 'debit-notes', [...$body, 'related_document_id' => $invoice->id]);
        $sockets = stream_socket_pair(STREAM_PF_UNIX, STREAM_SOCK_STREAM, 0);
        $this->assertIsArray($sockets);
        [$issuer, $creator] = $sockets;
        // Only if the other process fails before it says anything.
        stream_set_timeout($issuer, 30);
        stream_set_timeout($creator, 30);

        $outcomes = Parallel::run(2, function (int $index) use ($company, $numbering, $next, $body, $note, $issuer, $creator): array {
            if ($index === 0) {
                fread($issuer, 1);
                DB::connection()->beforeExecuting(function (string $query) use ($issuer): void {
                    if (str_contains($query, 'number_templates') && str_ends_with($query, 'for update')) {
                        fwrite($issuer, '.');
                    }
                });

                return $this->issueAnswer($company, 'debit-notes', $note, key: 'synthetic-debit-note');
            }

            return DB::transaction(function () use ($company, $numbering, $next, $body, $creator): array {
                NumberTemplate::query()->whereKey($numbering)->sharedLock()->firstOrFail();
                fwrite($creator, '.');
                fread($creator, 1);

                return $this->answer($this->signedIn($company->user, $company)->postJson('/api/v1/debit-notes', [...$body, 'related_document_id' => $next->id]));
            });
        });

        $this->assertSame([[200, '500.00'], [201, '500.00']], array_column($outcomes, 'value'));
    }

    /** A company with a numbering for its credit notes and one for its debit notes. */
    private function issuer(): TemporaryCompany
    {
        $company = $this->company();
        $this->noteNumbering($company, 'credit-notes', 'NC');
        $this->noteNumbering($company, 'debit-notes', 'ND');

        return $company;
    }

    /**
     * Two drafts of a debit note of 6,000,000,000,000,000.00 each, for the company's invoice: one fits, two do not.
     *
     * @return array{string, string}
     */
    private function halves(TemporaryCompany $company): array
    {
        $body = ['lines' => [$this->line('7500', '800000000000')]];

        return [$this->draft($company, 'debit-notes', $body), $this->draft($company, 'debit-notes', $body)];
    }

    private function assertBalance(string $balance, Document $invoice): void
    {
        $this->assertSame($balance, (string) $invoice->refresh()->receivable_amount);
    }

    /**
     * What the API answers, by language, to a note that could take the balance of the invoice above the largest amount.
     *
     * @return array{en: array{int, mixed}, es: array{int, mixed}}
     */
    private function rises(string $amount): array
    {
        return [
            'en' => [422, ['lines' => ["With this note, the balance of invoice TST1, before its payments, could rise to {$amount}, more than the $ 9.999.999.999.999.999,99 it can hold."]]],
            'es' => [422, ['lines' => ["Con esta nota, el saldo de la factura TST1, sin contar sus pagos, podría subir a {$amount}, más de los $ 9.999.999.999.999.999,99 que le caben."]]],
        ];
    }

    /**
     * What the API answers, by language, to a note that could take the balance of the invoice below the largest amount
     * under zero.
     *
     * @return array{en: array{int, mixed}, es: array{int, mixed}}
     */
    private function falls(string $amount): array
    {
        return [
            'en' => [422, ['lines' => ["With this note, the balance of invoice TST1 could fall to {$amount}, less than the $ -9.999.999.999.999.999,99 it can hold."]]],
            'es' => [422, ['lines' => ["Con esta nota, el saldo de la factura TST1 podría bajar a {$amount}, menos de los $ -9.999.999.999.999.999,99 que le caben."]]],
        ];
    }

    /**
     * A line with no tax.
     *
     * @return array<string, string|null>
     */
    private function line(string $quantity, string $unitPrice): array
    {
        return ['description' => 'Synthetic bulk order', 'quantity' => $quantity, 'unit_price' => $unitPrice, 'tax_id' => null];
    }
}
