<?php

namespace Tests\Integration\Billing;

use App\Modules\Billing\Enums\DocumentStatus;
use App\Modules\Billing\Enums\ElectronicStatus;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Tools\TemporaryCompany;
use Illuminate\Support\Carbon;
use Tests\IntegrationTestCase;
use Tests\Support\DocumentRequests;
use Tests\Support\Parallel;

/**
 * The CUDE of a note takes its number, its date and time to the second, its values and its customer, but not whether it
 * credits or debits, and a numbering of credit notes can share its prefix with one of debit notes. So two notes issued in
 * the same second can have the same CUDE, and no two documents can. The second one is not issued: 409, with a message in
 * the request's language, and the note stays a draft and takes no number. A second later, it is issued. Every value enters
 * through the API, and the clock of the test stands still.
 */
final class RepeatedCudeTest extends IntegrationTestCase
{
    use DocumentRequests;

    private const array REFUSED = [
        'en' => [409, 'Another document was just issued with the same number, NC1, in the same second and with the same values. Issue this one again.'],
        'es' => [409, 'Otro documento acaba de emitirse con el mismo número, NC1, en el mismo segundo y con los mismos valores. Emite este otra vez.'],
    ];

    public function test_the_second_of_two_notes_with_the_same_cude_is_issued_a_second_later(): void
    {
        $company = $this->company();
        $notes = $this->twins($company);
        Carbon::setTestNow(Carbon::now());

        $this->assertSame([200, '1000.00'], $this->issueAnswer($company, 'credit-notes', $notes['credit-notes']));
        $this->assertNotIssued($company, 'debit-notes', $notes['debit-notes'], self::REFUSED);

        Carbon::setTestNow(Carbon::now()->addSecond());
        $this->assertSame([200, '1000.00'], $this->issueAnswer($company, 'debit-notes', $notes['debit-notes']));
        $this->assertBothAccepted($notes);
    }

    /**
     * Each request carries an Idempotency-Key, as those of the web app do. The key keeps the refusal as its answer, so the
     * note is issued with a new one.
     */
    public function test_of_two_notes_with_the_same_cude_issued_at_the_same_time_only_one_is_issued(): void
    {
        $company = $this->company();
        $notes = $this->twins($company);
        $paths = array_keys($notes);
        $issue = fn (string $path, string $key): array => $this->issueAnswer($company, $path, $notes[$path], key: "synthetic-{$path}-{$key}");
        Carbon::setTestNow(Carbon::now());

        $answers = array_column(Parallel::run(2, fn (int $index): array => $issue($paths[$index], 'first')), 'value');
        sort($answers);
        $this->assertSame([[200, '1000.00'], self::REFUSED['en']], $answers);

        $left = Document::query()->whereKey($notes)->where('status', DocumentStatus::Draft)->sole();
        $path = (string) array_search($left->id, $notes, true);

        Carbon::setTestNow(Carbon::now()->addSecond());
        $this->assertSame(self::REFUSED['en'], $issue($path, 'first'));
        $this->assertSame([200, '1000.00'], $issue($path, 'second'));
        $this->assertBothAccepted($notes);
    }

    /**
     * A draft of a credit note and one of a debit note with the same customer and lines, whose numberings share their prefix
     * and start at 1; their ids by the path of their type. Each corrects an invoice of its own, so nothing but the CUDE
     * can stop one because of the other.
     *
     * @return array{'credit-notes': string, 'debit-notes': string}
     */
    private function twins(TemporaryCompany $company): array
    {
        $lines = [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '1000', 'tax_id' => null]];
        $note = function (string $path) use ($company, $lines): string {
            $this->noteNumbering($company, $path, 'NC');
            $invoice = $this->accepted($company, 'invoices', ['lines' => $lines]);

            return $this->draft($company, $path, ['related_document_id' => $invoice->id, 'lines' => $lines]);
        };

        return ['credit-notes' => $note('credit-notes'), 'debit-notes' => $note('debit-notes')];
    }

    /**
     * The local simulator accepts both notes, each with the number its numbering gives and a CUDE of its own.
     *
     * @param  array{'credit-notes': string, 'debit-notes': string}  $notes
     */
    private function assertBothAccepted(array $notes): void
    {
        $credit = $this->runChain(Document::query()->findOrFail($notes['credit-notes']));
        $debit = $this->runChain(Document::query()->findOrFail($notes['debit-notes']));

        $this->assertSame([ElectronicStatus::Accepted, ElectronicStatus::Accepted], [$credit->electronic_status, $debit->electronic_status]);
        $this->assertSame(['NC1', 'NC1'], [$credit->full_number, $debit->full_number]);
        $this->assertNotSame($credit->cufe, $debit->cufe);
    }
}
