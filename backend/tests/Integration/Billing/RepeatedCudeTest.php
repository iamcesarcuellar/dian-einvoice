<?php

namespace Tests\Integration\Billing;

use App\Modules\Billing\Enums\DocumentStatus;
use App\Modules\Billing\Enums\ElectronicStatus;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Tools\TemporaryCompany;
use App\Modules\Dian\Pipeline\ChainEvents;
use App\Support\Outbox\OutboxEvent;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;
use Tests\IntegrationTestCase;
use Tests\Support\ChainSteps;
use Tests\Support\DocumentRequests;
use Tests\Support\Parallel;

/**
 * The CUDE of a note takes its number, its date and time to the second, its values and its customer, but not whether it
 * credits or debits, and a numbering of credit notes can share its prefix with one of debit notes. So two notes issued in
 * the same second can have the same CUDE, and no two documents can. The second one is not issued: 409, with a message in
 * the request's language, and the note stays a draft and takes no number. A second later, it is issued. A rejected note is
 * not resent with the CUDE of another either. Every value enters through the API, and the clock of the test stands still.
 */
final class RepeatedCudeTest extends IntegrationTestCase
{
    use ChainSteps, DocumentRequests;

    private const array REFUSED = [
        'en' => [409, 'Another document was just issued with the same number, NC1, in the same second and with the same values. Issue this one again.'],
        'es' => [409, 'Otro documento acaba de emitirse con el mismo número, NC1, en el mismo segundo y con los mismos valores. Emite este otra vez.'],
    ];

    private const array NOT_RESENT = [
        'en' => [409, 'Another note already has the CUDE this one would get: it was issued with the same number, NC1, in the same second and with the same values. Issue a new note instead of resending this one.'],
        'es' => [409, 'Otra nota ya tiene el CUDE que tendría esta: se emitió con el mismo número, NC1, en el mismo segundo y con los mismos valores. En lugar de reenviar esta, emite una nota nueva.'],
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
     * A CUDE also takes the PIN of the company's software, and a resend calculates it again. So a credit note issued with one
     * PIN and a debit note issued with the next one differ, until the credit note, rejected, is resent: it gets a message of
     * its own and stays as it was. With a third PIN, it is sent.
     */
    public function test_a_rejected_note_is_not_resent_with_the_cude_of_another(): void
    {
        $company = $this->company();
        $notes = $this->twins($company);
        Carbon::setTestNow(Carbon::now());
        $this->reject($company, $notes['credit-notes']);
        $this->changePin($company);
        $this->assertSame([200, '1000.00'], $this->issueAnswer($company, 'debit-notes', $notes['debit-notes']));
        $this->drainOutbox($company);

        $state = fn (): array => [
            $this->signedIn($company->user, $company)->getJson("/api/v1/credit-notes/{$notes['credit-notes']}")->assertOk()->json('data'),
            OutboxEvent::query()->where('aggregate_id', $notes['credit-notes'])->count(),
        ];
        $before = $state();
        $this->assertSame(self::NOT_RESENT, ['en' => $this->resend($company, $notes['credit-notes']), 'es' => $this->resend($company, $notes['credit-notes'], 'es')]);
        $this->assertSame($before, $state());

        $this->changePin($company);
        $this->assertSame([200, '1000.00'], $this->resend($company, $notes['credit-notes']));
        $this->drainOutbox($company);
        $this->assertBothAccepted($notes);
    }

    /**
     * What that message says to do. Resent again a day later, the note gets the same refusal, since it keeps its date. A new
     * note with the same correction takes the next number, and so a CUDE of its own, even in the same second as the other two:
     * the simulator accepts it, and its invoice counts it once. The rejected one no longer fits that invoice.
     */
    public function test_a_new_note_takes_the_place_of_one_that_is_not_resent(): void
    {
        $company = $this->company();
        $notes = $this->twins($company);
        $second = Carbon::now();
        Carbon::setTestNow($second);
        $this->reject($company, $notes['credit-notes']);
        $this->changePin($company);
        $this->assertSame([200, '1000.00'], $this->issueAnswer($company, 'debit-notes', $notes['debit-notes']));
        $this->drainOutbox($company);
        $rejected = Document::query()->findOrFail($notes['credit-notes']);

        Carbon::setTestNow($second->copy()->addDay());
        $this->assertSame(self::NOT_RESENT['en'], $this->resend($company, $rejected->id));

        Carbon::setTestNow($second);
        $new = $this->draft($company, 'credit-notes', [
            'related_document_id' => $rejected->related_document_id,
            'lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '1000', 'tax_id' => null]],
        ]);
        $this->assertSame([200, '1000.00'], $this->issueAnswer($company, 'credit-notes', $new));
        $accepted = $this->runChain(Document::query()->findOrFail($new));
        $this->assertSame(
            ['NC2', $rejected->issue_date?->toDateString(), $rejected->issue_time, ElectronicStatus::Accepted],
            [$accepted->full_number, $accepted->issue_date?->toDateString(), $accepted->issue_time, $accepted->electronic_status],
        );

        $invoice = $this->signedIn($company->user, $company)->getJson("/api/v1/invoices/{$rejected->related_document_id}")->assertOk();
        $this->assertSame(['0.00', 'credited'], [$invoice->json('data.receivable_amount'), $invoice->json('data.balance_status')]);
        $this->assertSame([422, ElectronicStatus::Rejected], [$this->resend($company, $rejected->id)[0], $rejected->refresh()->electronic_status]);
    }

    /**
     * A note resent on a later day takes that day's date, and a new CUDE with it, when its chain writes the XML. If another
     * note has that CUDE, the step fails and changes nothing. The queue runs it again a second later, with another one. The
     * step is not a request, so here the test runs it.
     */
    public function test_a_note_resent_on_a_later_day_takes_the_next_second_when_another_has_its_cude(): void
    {
        $company = $this->company();
        $notes = $this->twins($company);
        Carbon::setTestNow(Carbon::now());
        $this->reject($company, $notes['credit-notes']);

        Carbon::setTestNow(Carbon::now()->addDay());
        $this->assertSame([200, '1000.00'], $this->issueAnswer($company, 'debit-notes', $notes['debit-notes']));
        $this->assertSame([200, '1000.00'], $this->resend($company, $notes['credit-notes']));
        $step = $this->chainUntil($company, $notes['credit-notes'], ChainEvents::GENERATE);
        $before = Document::query()->findOrFail($notes['credit-notes'])->getAttributes();
        $this->assertThrows(fn () => $this->runStep($step), UniqueConstraintViolationException::class, 'documents_cufe_unique');
        $this->assertSame($before, Document::query()->findOrFail($notes['credit-notes'])->getAttributes());

        Carbon::setTestNow(Carbon::now()->addSecond());
        $this->runStep($step);
        $this->assertBothAccepted($notes);
    }

    /** Issues the note, and the local simulator rejects it. */
    private function reject(TemporaryCompany $company, string $note): void
    {
        $this->simulator()->setMode($company->company->identification_number, ['mode' => 'reject', 'rule' => 'CAU14', 'count' => 1]);
        $this->assertSame([200, '1000.00'], $this->issueAnswer($company, 'credit-notes', $note));
        $this->assertSame(ElectronicStatus::Rejected, $this->runChain(Document::query()->findOrFail($note))->electronic_status);
    }

    /** Saves a new PIN of the software in the company's DIAN settings. */
    private function changePin(TemporaryCompany $company): void
    {
        $this->signedIn($company->user, $company)->patchJson('/api/v1/dian-settings', ['software_pin' => Str::random(12)])->assertOk();
    }

    /**
     * What the API returns when a rejected credit note is resent.
     *
     * @return array{int, mixed}
     */
    private function resend(TemporaryCompany $company, string $note, string $language = 'en'): array
    {
        return $this->answer($this->signedIn($company->user, $company)->postJson("/api/v1/credit-notes/{$note}/resend", [], ['Accept-Language' => $language]));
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
