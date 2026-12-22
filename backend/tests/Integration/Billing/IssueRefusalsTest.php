<?php

namespace Tests\Integration\Billing;

use App\Modules\Billing\Enums\DocumentStatus;
use App\Modules\Billing\Enums\DocumentType;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Models\NumberTemplate;
use App\Modules\Billing\Tools\TemporaryCompany;
use App\Modules\Reference\Enums\WithholdingType;
use Illuminate\Support\Carbon;
use Illuminate\Testing\TestResponse;
use Symfony\Component\HttpFoundation\Response;
use Tests\IntegrationTestCase;

/**
 * Why a draft is not issued, through the API, as the web app sends it: each reason answers 422 with its message on the
 * field it concerns, the draft stays a draft and the numbering keeps its next number.
 */
final class IssueRefusalsTest extends IntegrationTestCase
{
    public function test_a_draft_without_its_customer_a_line_description_a_quantity_or_its_payment_terms_is_refused(): void
    {
        $company = $this->company();
        $api = $this->signedIn($company->user, $company);
        $draft = $this->created($api->postJson('/api/v1/invoices', [
            'contact_id' => null,
            'payment_form' => null,
            'payment_means_code' => null,
            'lines' => [
                ['description' => null, 'quantity' => '1', 'unit_price' => '1000', 'tax_id' => null],
                ['description' => 'Synthetic consulting service', 'quantity' => '0', 'unit_price' => '1000', 'tax_id' => null],
            ],
        ]));

        $this->assertRefused($company, $draft, [
            'contact_id' => ['Choose the customer.'],
            'lines.0.description' => ['Describe the line.'],
            'lines.1.quantity' => ['The quantity must be greater than zero.'],
            'payment_form' => ['Choose the payment form.'],
            'payment_means_code' => ['Choose the payment means.'],
        ]);
    }

    public function test_a_credit_invoice_needs_a_due_date_from_today_on_an_active_customer_and_a_total_above_zero(): void
    {
        $company = $this->company();
        $api = $this->signedIn($company->user, $company);
        $today = Carbon::now(NumberTemplate::TIMEZONE);
        $customer = $this->created($api->postJson('/api/v1/contacts', [
            'organization_type' => '1',
            'identification_type' => '31',
            'identification_number' => '900123456',
            'legal_name' => 'Synthetic Customer SAS',
            'tax_scheme' => '01',
            'fiscal_responsibilities' => ['O-48'],
            'email' => 'synthetic-customer@example.com',
            'municipality_code' => '05001',
        ]));
        $credit = $this->created($api->postJson('/api/v1/invoices', [
            'contact_id' => $customer,
            'payment_form' => '2',
            'lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '100000', 'tax_id' => $company->iva()]],
        ]));

        $this->assertRefused($company, $credit, ['due_date' => ['A credit invoice needs a due date.']]);

        $api->patchJson("/api/v1/invoices/{$credit}", ['due_date' => $today->copy()->subDay()->toDateString()])->assertOk();
        $this->assertRefused($company, $credit, ['due_date' => ['The due date cannot be before today.']]);

        $api->patchJson("/api/v1/invoices/{$credit}", ['due_date' => $today->copy()->addDays(30)->toDateString()])->assertOk();
        $api->patchJson("/api/v1/contacts/{$customer}", ['is_active' => false])->assertOk();
        $this->assertRefused($company, $credit, ['contact_id' => ['The customer is inactive. Activate it or choose another one.']]);

        // A line at no price leaves nothing to invoice.
        $free = $this->created($api->postJson('/api/v1/invoices', [
            'contact_id' => $company->customer()->id,
            'lines' => [['description' => 'Synthetic courtesy visit', 'quantity' => '1', 'unit_price' => '0', 'tax_id' => $company->iva()]],
        ]));
        $this->assertRefused($company, $free, ['lines' => ['The total must be greater than zero.']]);
    }

    public function test_a_tax_or_a_withholding_deactivated_or_changed_after_the_draft_was_saved_is_refused(): void
    {
        $company = $this->company();
        $api = $this->signedIn($company->user, $company);
        $iva = $this->text($company->iva());
        $reteFuente = $this->withholding($company, WithholdingType::ReteFuente, '4');
        $ivaName = $this->text($api->getJson("/api/v1/taxes/{$iva}")->assertOk()->json('data.name'));
        $reteFuenteName = $this->text($api->getJson("/api/v1/withholdings/{$reteFuente}")->assertOk()->json('data.name'));
        $draft = $this->created($api->postJson('/api/v1/invoices', [
            'contact_id' => $company->customer()->id,
            'lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '1000000', 'tax_id' => $iva]],
            'withholding_ids' => [$reteFuente],
        ]));

        $api->patchJson("/api/v1/taxes/{$iva}", ['is_active' => false])->assertOk();
        $api->patchJson("/api/v1/withholdings/{$reteFuente}", ['rate' => '3.5'])->assertOk();
        $this->assertRefused($company, $draft, [
            'lines.0.tax_id' => ["{$ivaName} is no longer active. Review the draft and choose another one."],
            'withholdings.0' => ["{$reteFuenteName} changed from 4 % to 3.5 % since the draft was saved. Review the draft and save it again."],
        ]);

        $api->patchJson("/api/v1/taxes/{$iva}", ['is_active' => true])->assertOk();
        $api->patchJson("/api/v1/withholdings/{$reteFuente}", ['rate' => '4', 'is_active' => false])->assertOk();
        $this->assertRefused($company, $draft, [
            'withholdings.0' => ["{$reteFuenteName} is no longer active. Review the draft and choose another one."],
        ]);
    }

    public function test_a_note_keeps_the_withholding_rates_of_its_invoice(): void
    {
        $company = $this->company();
        $reteFuente = $this->withholding($company, WithholdingType::ReteFuente, '4');
        $invoice = $this->acceptedInvoice($company, [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '1000000', 'tax_id' => $company->iva()]], ['withholding_ids' => [$reteFuente]]);
        $note = $this->draftNote($company, DocumentType::CreditNote, $invoice, '500000');
        $api = $this->signedIn($company->user, $company);
        $api->patchJson("/api/v1/credit-notes/{$note->id}", ['withholding_ids' => [$reteFuente]])->assertOk();

        // The withholding changes after the note was saved: the note still issues with the rate its invoice froze.
        $api->patchJson("/api/v1/withholdings/{$reteFuente}", ['rate' => '3.5'])->assertOk();
        $api->postJson("/api/v1/credit-notes/{$note->id}/issue")
            ->assertOk()
            ->assertJsonPath('data.status', 'issued')
            ->assertJsonPath('data.withholdings.0.rate', '4.0000');
    }

    public function test_a_note_without_its_concept_its_description_or_a_numbering_of_its_type_is_refused(): void
    {
        $company = $this->company();
        $invoice = $this->acceptedInvoice($company);
        $api = $this->signedIn($company->user, $company);
        $note = $this->created($api->postJson('/api/v1/credit-notes', [
            'related_document_id' => $invoice->id,
            'reason_code' => null,
            'reason_text' => 'Too short',
            'lines' => [['description' => 'Synthetic correction', 'quantity' => '1', 'unit_price' => '10000', 'tax_id' => $company->iva()]],
        ]));

        // The invoice took the first number of the invoice numbering.
        $this->assertRefused($company, $note, [
            'reason_code' => ['Choose the concept of the credit note.'],
            'reason_text' => ['Describe the correction in 20 to 5000 characters.'],
        ], 'credit-notes', next: 2);

        // The company never added a numbering for credit notes.
        $api->patchJson("/api/v1/credit-notes/{$note}", ['reason_code' => '1', 'reason_text' => 'Synthetic correction of the integration tests'])->assertOk();
        $this->assertRefused($company, $note, ['number_template_id' => ['Choose the numbering for the credit note. Add one in Settings → Numbering.']], 'credit-notes', next: 2);
    }

    public function test_an_inactive_upcoming_expired_or_exhausted_numbering_is_refused(): void
    {
        $company = $this->company();
        $api = $this->signedIn($company->user, $company);
        $numbering = $company->numbering()->id;
        $today = Carbon::now(NumberTemplate::TIMEZONE);
        $draft = $this->created($api->postJson('/api/v1/invoices', [
            'contact_id' => $company->customer()->id,
            'lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '100000', 'tax_id' => $company->iva()]],
        ]));

        $api->patchJson("/api/v1/number-templates/{$numbering}", ['is_active' => false])->assertOk();
        $this->assertRefused($company, $draft, ['number_template_id' => ['The numbering TST 1 to 999999 is inactive. Activate it or choose another one.']]);

        $tomorrow = $today->copy()->addDay()->toDateString();
        $api->patchJson("/api/v1/number-templates/{$numbering}", ['is_active' => true, 'valid_from' => $tomorrow])->assertOk();
        $this->assertRefused($company, $draft, ['number_template_id' => ["The numbering TST 1 to 999999 is valid from {$tomorrow}."]]);

        $yesterday = $today->copy()->subDay()->toDateString();
        $api->patchJson("/api/v1/number-templates/{$numbering}", ['resolution_date' => $today->copy()->subDays(10)->toDateString(), 'valid_from' => $today->copy()->subDays(10)->toDateString(), 'valid_to' => $yesterday])->assertOk();
        $this->assertRefused($company, $draft, ['number_template_id' => ["The numbering TST 1 to 999999 expired on {$yesterday}. Add the next range in Settings."]]);

        // A range of one number: the first draft takes it, and the next finds none left.
        $api->patchJson("/api/v1/number-templates/{$numbering}", ['valid_to' => $today->copy()->addYear()->toDateString(), 'to_number' => 1])->assertOk();
        $api->postJson("/api/v1/invoices/{$draft}/issue")->assertOk()->assertJsonPath('data.full_number', 'TST1');
        $next = $this->created($api->postJson('/api/v1/invoices', [
            'contact_id' => $company->customer()->id,
            'lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '100000', 'tax_id' => $company->iva()]],
        ]));
        $this->assertRefused($company, $next, ['number_template_id' => ['The numbering TST 1 to 1 has no numbers left. Add the next range in Settings.']], next: 2);
    }

    /**
     * Issuing the draft answers 422 with exactly these errors, in this order, and changes nothing: the draft stays a
     * draft with no number, and the company's invoice numbering keeps its next number.
     *
     * @param  array<string, list<string>>  $errors
     */
    private function assertRefused(TemporaryCompany $company, string $draft, array $errors, string $path = 'invoices', int $next = 1): void
    {
        $response = $this->signedIn($company->user, $company)->postJson("/api/v1/{$path}/{$draft}/issue");

        $response->assertUnprocessable()->assertHeader('Content-Type', 'application/problem+json');
        $this->assertSame($errors, $response->json('errors'));
        $document = Document::query()->findOrFail($draft);
        $this->assertSame([DocumentStatus::Draft, null], [$document->status, $document->number]);
        $this->assertSame($next, $company->numbering()->refresh()->next_number);
    }

    /**
     * The id of what a POST created.
     *
     * @param  TestResponse<Response>  $response
     */
    private function created(TestResponse $response): string
    {
        return $this->text($response->assertCreated()->json('data.id'));
    }
}
