<?php

namespace Tests\Integration\Billing;

use App\Modules\Billing\Enums\BalanceStatus;
use App\Modules\Billing\Enums\DocumentStatus;
use App\Modules\Billing\Enums\DocumentType;
use App\Modules\Billing\Enums\ElectronicStatus;
use App\Modules\Billing\Enums\NumberingType;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Models\NumberTemplate;
use App\Modules\Billing\Services\InvoiceBalance;
use App\Modules\Billing\Services\IssueDocument;
use App\Modules\Billing\Services\NotePrefill;
use App\Modules\Billing\Tools\TemporaryCompany;
use App\Modules\Reference\Enums\WithholdingType;
use Brick\Math\BigDecimal;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;
use Tests\IntegrationTestCase;
use Tests\Support\DocumentRequests;
use Tests\Support\Parallel;

/**
 * Credit and debit notes against the balance of their invoice: crediting more than an invoice
 * is worth, or a void that leaves a balance, would be wrong money in every report.
 */
final class NotesTest extends IntegrationTestCase
{
    use DocumentRequests;

    public function test_credit_notes_never_credit_more_than_is_left_and_the_balance_follows(): void
    {
        $company = $this->company();
        $invoice = $this->acceptedInvoice($company);

        $this->acceptedNote($company, DocumentType::CreditNote, $invoice, '50000');
        $this->assertBalance($invoice, BalanceStatus::PartiallyCredited, credited: '59500.00', remaining: '59500.00', receivable: '59500.00');

        // 60,000 plus IVA is 71,400: more than the 59,500 left.
        $this->assertRefused(fn () => $this->issue($company, $this->draftNote($company, DocumentType::CreditNote, $invoice, '60000')), 'lines');

        $this->acceptedNote($company, DocumentType::CreditNote, $invoice, '50000');
        $this->assertBalance($invoice, BalanceStatus::Credited, credited: '119000.00', remaining: '0.00', receivable: '0.00');
        $this->expectException(ConflictHttpException::class);
        app(NotePrefill::class)->for(DocumentType::CreditNote, $invoice->refresh());
    }

    public function test_two_simultaneous_credit_notes_cannot_both_take_what_is_left(): void
    {
        $company = $this->company();
        $invoice = $this->acceptedInvoice($company);
        // Each one fits alone (83,300 of 119,000); together they do not.
        $notes = [
            $this->draftNote($company, DocumentType::CreditNote, $invoice, '70000')->id,
            $this->draftNote($company, DocumentType::CreditNote, $invoice, '70000')->id,
        ];

        $outcomes = Parallel::run(2, fn (int $index): ?string => app(IssueDocument::class)($notes[$index], $company->user)->full_number);

        $this->assertSame([true, false], $this->sorted(array_column($outcomes, 'ok')));
        $this->assertContains(ValidationException::class, array_column($outcomes, 'exception'));
        $this->assertSame(1, Document::query()->whereKey($notes)->where('status', DocumentStatus::Issued)->count());
    }

    /** Through the API, in the requests a client of it sends. */
    public function test_a_rejected_credit_note_must_still_fit_what_is_left_to_credit_when_it_is_resent(): void
    {
        $company = $this->company();
        $this->noteNumbering($company, 'credit-notes', 'NC');
        $body = fn (string $amount): array => ['lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => $amount, 'tax_id' => null]]];
        $this->accepted($company, 'invoices', $body('100000'));

        // The simulator rejects the first note, and another one of the same amount takes its room: 40,000 are left.
        $first = $this->draft($company, 'credit-notes', $body('60000'));
        $this->simulator()->setMode($company->company->identification_number, ['mode' => 'reject', 'rule' => 'CAU14', 'count' => 1]);
        $this->assertSame([200, '60000.00'], $this->issueAnswer($company, 'credit-notes', $first));
        $this->assertSame(ElectronicStatus::Rejected, $this->runChain(Document::query()->findOrFail($first))->electronic_status);
        $this->accepted($company, 'credit-notes', $body('60000'));

        // The first one is not sent again.
        $api = $this->signedIn($company->user, $company);
        $resend = fn (string $language): array => $this->answer($api->postJson("/api/v1/credit-notes/{$first}/resend", [], ['Accept-Language' => $language]));
        $this->assertSame([
            'en' => [422, ['lines' => ['The credit note is for $ 60.000,00, more than the $ 40.000,00 left to credit on invoice TST1.']]],
            'es' => [422, ['lines' => ['La nota crédito es por $ 60.000,00, más de los $ 40.000,00 que quedan por acreditar en la factura TST1.']]],
        ], ['en' => $resend('en'), 'es' => $resend('es')]);
        $this->assertSame(ElectronicStatus::Rejected, $this->runChain(Document::query()->findOrFail($first))->electronic_status);
    }

    public function test_a_void_takes_all_that_is_left_and_closes_the_invoice_to_notes(): void
    {
        $company = $this->company();
        $invoice = $this->acceptedInvoice($company);
        $this->acceptedNote($company, DocumentType::CreditNote, $invoice, '20000');

        // A void must take the 95,200 left, not 59,500 of it.
        $this->assertRefused(fn () => $this->issue($company, $this->draftNote($company, DocumentType::CreditNote, $invoice, '50000', concept: '2')), 'reason_code');

        $this->acceptedNote($company, DocumentType::CreditNote, $invoice, '80000', concept: '2');
        $this->assertBalance($invoice, BalanceStatus::Voided, credited: '119000.00', remaining: '0.00', receivable: '0.00');

        // A voided invoice takes no more notes, not even a debit note.
        $this->assertRefused(fn () => $this->issue($company, $this->draftNote($company, DocumentType::DebitNote, $invoice->refresh(), '1000')), 'related_document_id');
        $this->expectException(ConflictHttpException::class);
        app(NotePrefill::class)->for(DocumentType::CreditNote, $invoice->refresh());
    }

    public function test_an_accepted_debit_note_raises_what_is_owed_and_what_can_be_credited(): void
    {
        $company = $this->company();
        $invoice = $this->acceptedInvoice($company);

        $this->acceptedNote($company, DocumentType::DebitNote, $invoice, '10000');

        $balance = app(InvoiceBalance::class)->of($invoice->refresh());
        $this->assertSame(['130900.00', '11900.00', '130900.00'], [$balance['balance'], $balance['debited'], $balance['remaining_to_credit']]);
        $this->assertSame('130900.00', (string) $invoice->receivable_amount);
    }

    public function test_an_unsaved_note_starts_from_what_its_invoice_has_left_and_nothing_is_saved(): void
    {
        $company = $this->company();
        $iva = $company->iva();
        $hour = ['description' => 'Synthetic consulting hour', 'quantity' => '1', 'unit_price' => '100000', 'tax_id' => $iva];
        // Four hours with IVA and 50,000 of expenses with no tax: 526,000, with a ReteFuente of 4 %.
        $invoice = $this->acceptedInvoice($company, [
            [...$hour, 'quantity' => '4'],
            ['description' => 'Synthetic travel expenses in Medellín', 'quantity' => '1', 'unit_price' => '50000', 'tax_id' => null],
        ], ['withholding_ids' => [$this->withholding($company, WithholdingType::ReteFuente, '4')]]);

        // One credit note took an hour and was accepted, another took one more and waits for the
        // simulator, and an accepted debit note added an extra hour.
        $this->runChain($this->issue($company, $this->draftNoteWithLines($company, DocumentType::CreditNote, $invoice, [$hour])));
        $this->issue($company, $this->draftNoteWithLines($company, DocumentType::CreditNote, $invoice, [$hour]));
        $this->runChain($this->issue($company, $this->draftNoteWithLines($company, DocumentType::DebitNote, $invoice, [['description' => 'Synthetic extra hour', 'quantity' => '1', 'unit_price' => '80000', 'tax_id' => $iva]])));
        $documents = Document::query()->count();
        $api = $this->signedIn($company->user, $company);
        $balance = ['total' => '526000.00', 'credited' => '119000.00', 'debited' => '95200.00', 'balance' => '502200.00', 'pending_credits' => '119000.00', 'remaining_to_credit' => '383200.00', 'can_credit' => true];
        $creditable = [['Synthetic consulting hour', '2'], ['Synthetic travel expenses in Medellín', '1'], ['Synthetic extra hour', '1']];

        $credit = $api->getJson("/api/v1/credit-notes/prefill?invoice_id={$invoice->id}")
            ->assertOk()
            ->assertJsonPath('data.type', 'credit_note')
            ->assertJsonPath('data.status', 'draft')
            ->assertJsonPath('data.related_document.full_number', $invoice->full_number)
            ->assertJsonPath('data.number_template_id', $this->defaultNumbering(NumberingType::CreditNote))
            ->assertJsonPath('data.reason_code', null)
            ->assertJsonPath('data.balance', $balance)
            ->assertJsonPath('data.withholdings.0.dian_code', '06')
            ->assertJsonPath('data.withholdings.0.base_amount', '450000.00')
            ->assertJsonPath('data.withholdings.0.amount', '18000.00');
        $this->assertSame($creditable, $this->lines($credit->json('data.lines')));

        // A void takes the same lines, with its concept and a description of what it credits.
        $void = $api->getJson("/api/v1/credit-notes/prefill?invoice_id={$invoice->id}&void=1")
            ->assertOk()
            ->assertJsonPath('data.reason_code', '2')
            ->assertJsonPath('data.reason_text', "Void of invoice {$invoice->full_number} of {$invoice->issue_date?->toDateString()}: all that was left to credit, $ 383.200,00, is credited.")
            ->assertJsonPath('data.balance', $balance);
        $this->assertSame($creditable, $this->lines($void->json('data.lines')));

        // A debit note starts from the invoice's lines as they are, and is never a void.
        $debit = $api->getJson("/api/v1/debit-notes/prefill?invoice_id={$invoice->id}&void=1")
            ->assertOk()
            ->assertJsonPath('data.type', 'debit_note')
            ->assertJsonPath('data.number_template_id', $this->defaultNumbering(NumberingType::DebitNote))
            ->assertJsonPath('data.reason_code', null)
            ->assertJsonPath('data.reason_text', null)
            ->assertJsonPath('data.withholdings.0.amount', '18000.00');
        $this->assertSame([['Synthetic consulting hour', '4'], ['Synthetic travel expenses in Medellín', '1']], $this->lines($debit->json('data.lines')));

        $this->assertSame($documents, Document::query()->count());
        $this->assertSame([['Synthetic consulting hour', '4'], ['Synthetic travel expenses in Medellín', '1']], $this->lines($invoice->lines()->get()->toArray()));
    }

    public function test_no_note_is_prefilled_for_an_invoice_the_simulator_has_not_accepted_and_no_credit_note_for_one_with_nothing_left_to_credit(): void
    {
        $company = $this->company();
        $pending = $this->issue($company, $this->draftInvoice($company));
        $credited = $this->acceptedInvoice($company);
        $note = $this->acceptedNote($company, DocumentType::CreditNote, $credited, '100000');
        $api = $this->signedIn($company->user, $company);

        foreach (['credit-notes', 'debit-notes'] as $notes) {
            $api->getJson("/api/v1/{$notes}/prefill?invoice_id={$pending->id}")
                ->assertStatus(409)
                ->assertJsonPath('detail', "Invoice {$pending->full_number} has not been accepted by the local simulator, so no note can correct it yet.");
        }
        $api->getJson("/api/v1/credit-notes/prefill?invoice_id={$credited->id}")
            ->assertStatus(409)
            ->assertJsonPath('detail', "Nothing is left to credit on invoice {$credited->full_number}.");
        // A debit note can still correct it.
        $api->getJson("/api/v1/debit-notes/prefill?invoice_id={$credited->id}")
            ->assertOk()
            ->assertJsonPath('data.balance.remaining_to_credit', '0.00');

        // Only an invoice is prefilled from, and only when one is named.
        $api->getJson("/api/v1/credit-notes/prefill?invoice_id={$note->id}")->assertNotFound();
        $api->getJson('/api/v1/credit-notes/prefill')->assertStatus(422)->assertJsonValidationErrors(['invoice_id']);
    }

    private function acceptedNote(TemporaryCompany $company, DocumentType $type, Document $invoice, string $base, string $concept = '1'): Document
    {
        $note = $this->runChain($this->issue($company, $this->draftNote($company, $type, $invoice, $base, $concept)));
        $this->assertSame(ElectronicStatus::Accepted, $note->electronic_status, "{$note->full_number} was not accepted.");

        return $note;
    }

    private function assertBalance(Document $invoice, BalanceStatus $status, string $credited, string $remaining, string $receivable): void
    {
        $invoice->refresh();
        $balance = app(InvoiceBalance::class)->of($invoice);

        $this->assertSame($status, $invoice->balance_status);
        $this->assertSame([$credited, $remaining], [$balance['credited'], $balance['remaining_to_credit']]);
        $this->assertSame($receivable, (string) $invoice->receivable_amount);
    }

    private function assertRefused(callable $issue, string $field): void
    {
        try {
            $issue();
            $this->fail("The note was issued; a refusal on {$field} was expected.");
        } catch (ValidationException $exception) {
            $this->assertArrayHasKey($field, $exception->errors());
        }
    }

    private function defaultNumbering(NumberingType $type): string
    {
        return NumberTemplate::query()->where('document_type', $type)->where('is_default', true)->firstOrFail()->id;
    }

    /**
     * Description and quantity of each line, the quantity without trailing zeros.
     *
     * @return list<array{string, string}>
     */
    private function lines(mixed $lines): array
    {
        $this->assertIsArray($lines);

        return array_values(array_map(function (mixed $line): array {
            $this->assertIsArray($line);

            return [$this->text($line['description'] ?? null), (string) BigDecimal::of($this->text($line['quantity'] ?? null))->strippedOfTrailingZeros()];
        }, $lines));
    }

    /**
     * @param  list<bool>  $values
     * @return list<bool>
     */
    private function sorted(array $values): array
    {
        rsort($values);

        return $values;
    }
}
