<?php

namespace Tests\Integration\Billing;

use App\Modules\Billing\Enums\DocumentType;
use App\Modules\Billing\Enums\ElectronicStatus;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Models\DocumentLine;
use App\Modules\Reference\Enums\WithholdingType;
use App\Support\Outbox\OutboxEvent;
use App\Support\Storage\DocumentStorage;
use Tests\IntegrationTestCase;

/**
 * The document endpoints the other tests reach through the services: the preview, the list's
 * filters and search, the downloads of the signed XML and of the simulator's response, deleting a
 * draft and sending a rejected document again. A preview that stored something, or a download of
 * another document's file, would put wrong figures or files in front of a customer.
 */
final class DocumentsTest extends IntegrationTestCase
{
    public function test_the_preview_prices_a_draft_with_its_withholdings_and_stores_nothing(): void
    {
        $company = $this->company();
        $iva = $this->text($company->iva());
        $withholdings = [$this->withholding($company, WithholdingType::ReteFuente, '4'), $this->withholding($company, WithholdingType::ReteIva, '15')];
        $api = $this->signedIn($company->user, $company);
        $stored = fn (): array => [Document::query()->count(), DocumentLine::query()->count(), OutboxEvent::query()->where('company_id', $company->company->id)->count()];
        $before = $stored();

        // Two hours at 100,000 less 10 %, with IVA 19 %, and 50,000 of expenses with no tax.
        $api->postJson('/api/v1/invoices/preview', [
            'contact_id' => $company->customer()->id,
            'lines' => [
                ['description' => 'Synthetic consulting hour', 'quantity' => '2', 'unit_price' => '100000', 'discount_rate' => '10', 'tax_id' => $iva],
                ['description' => 'Synthetic travel expenses in Medellín', 'quantity' => '1', 'unit_price' => '50000', 'tax_id' => null],
            ],
            'withholding_ids' => $withholdings,
        ])
            ->assertOk()
            ->assertJsonPath('data.lines.0', ['position' => 1, 'discount_amount' => '20000.00', 'line_extension_amount' => '180000.00', 'tax_amount' => '34200.00'])
            ->assertJsonPath('data.lines.1', ['position' => 2, 'discount_amount' => '0.00', 'line_extension_amount' => '50000.00', 'tax_amount' => '0.00'])
            ->assertJsonPath('data.taxes.0.dian_code', '01')
            ->assertJsonPath('data.taxes.0.taxable_amount', '180000.00')
            ->assertJsonPath('data.taxes.0.tax_amount', '34200.00')
            ->assertJsonCount(1, 'data.taxes')
            // ReteFuente on the 230,000 before taxes; ReteIVA on the 34,200 of IVA.
            ->assertJsonPath('data.withholdings.0.withholding_id', $withholdings[0])
            ->assertJsonPath('data.withholdings.0.dian_code', '06')
            ->assertJsonPath('data.withholdings.0.base_amount', '230000.00')
            ->assertJsonPath('data.withholdings.0.amount', '9200.00')
            ->assertJsonPath('data.withholdings.1.withholding_id', $withholdings[1])
            ->assertJsonPath('data.withholdings.1.dian_code', '05')
            ->assertJsonPath('data.withholdings.1.base_amount', '34200.00')
            ->assertJsonPath('data.withholdings.1.amount', '5130.00')
            ->assertJsonPath('data.totals', [
                'subtotal_amount' => '250000.00',
                'discount_total' => '20000.00',
                'line_extension_amount' => '230000.00',
                'tax_exclusive_amount' => '180000.00',
                'tax_total' => '34200.00',
                'tax_inclusive_amount' => '264200.00',
                'payable_amount' => '264200.00',
                'withholding_total' => '14330.00',
                'amount_due' => '249870.00',
            ]);

        // No document, line or event was stored, and no number was taken.
        $this->assertSame($before, $stored());
        $this->assertSame(1, $company->numbering()->next_number);

        // A note is priced with the rate its invoice froze, not the rate the tax has now.
        $invoice = $this->acceptedInvoice($company);
        $api->patchJson("/api/v1/taxes/{$iva}", ['rate' => '16'])->assertOk();
        $before = $stored();

        $api->postJson('/api/v1/credit-notes/preview', [
            'related_document_id' => $invoice->id,
            'lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '50000', 'tax_id' => $iva]],
        ])
            ->assertOk()
            ->assertJsonPath('data.taxes.0.rate', '19.0000')
            ->assertJsonPath('data.totals.tax_total', '9500.00')
            ->assertJsonPath('data.totals.payable_amount', '59500.00');

        $this->assertSame($before, $stored());
        $this->assertSame(2, $company->numbering()->next_number);
    }

    public function test_the_list_filters_by_state_and_the_search_finds_a_number_a_customer_or_the_invoice_of_a_note(): void
    {
        $company = $this->company();
        $api = $this->signedIn($company->user, $company);
        $customer = $this->text($api->postJson('/api/v1/contacts', [
            'organization_type' => '1',
            'identification_type' => '31',
            'identification_number' => '900123456',
            'legal_name' => 'Synthetic Customer SAS',
            'tax_scheme' => '01',
            'fiscal_responsibilities' => ['O-48'],
            'email' => 'synthetic-customer@example.com',
            'address' => 'Carrera 43A # 1-50',
            'municipality_code' => '05001',
        ])->assertCreated()->json('data.id'));

        $accepted = $this->acceptedInvoice($company, header: ['contact_id' => $customer]);
        $pending = $this->issue($company, $this->draftInvoice($company));
        $draft = $this->draftInvoice($company);
        $note = $this->draftNote($company, DocumentType::CreditNote, $accepted, '10000');
        $api = $this->signedIn($company->user, $company);

        $list = fn (string $query): array => $this->ids($api->getJson("/api/v1/{$query}")->assertOk()->json('data'));

        $this->assertSame([$draft->id, $pending->id, $accepted->id], $list('invoices'));
        $this->assertSame([$draft->id], $list('invoices?status=draft'));
        $this->assertSame([$pending->id], $list('invoices?electronic_status=processing'));
        $this->assertSame([$accepted->id], $list('invoices?electronic_status=accepted'));
        $this->assertSame([$accepted->id], $list("invoices?search={$accepted->full_number}"));
        $this->assertSame([$accepted->id], $list('invoices?search=synthetic+customer'));
        $this->assertSame([$accepted->id], $list('invoices?search=900123456'));
        $this->assertSame([$note->id], $list("credit-notes?search={$accepted->full_number}"));
        $this->assertSame([], $list("credit-notes?search={$pending->full_number}"));
    }

    public function test_the_signed_xml_and_the_simulator_response_download_once_they_exist(): void
    {
        $company = $this->company();
        $accepted = $this->acceptedInvoice($company);
        $pending = $this->issue($company, $this->draftInvoice($company));
        $draft = $this->draftInvoice($company);
        $storage = app(DocumentStorage::class);
        $api = $this->signedIn($company->user, $company);

        $api->getJson("/api/v1/invoices/{$draft->id}/xml")->assertStatus(409)->assertJsonPath('detail', 'Drafts have no XML. Issue the document first.');
        $api->getJson("/api/v1/invoices/{$pending->id}/xml")->assertStatus(409)->assertJsonPath('detail', 'The signed XML of this document is not available yet.');
        $api->getJson("/api/v1/invoices/{$pending->id}/dian-response")->assertStatus(409)->assertJsonPath('detail', 'The local DIAN simulator has not responded for this document yet.');

        $xml = $api->get("/api/v1/invoices/{$accepted->id}/xml")
            ->assertOk()
            ->assertHeader('Content-Type', 'application/xml; charset=UTF-8')
            ->assertHeader('Content-Disposition', "attachment; filename=\"{$accepted->full_number}.xml\"")
            ->assertHeader('X-Content-Type-Options', 'nosniff');
        $this->assertSame($storage->get($this->text($accepted->xml_path)), $xml->getContent());
        $this->assertStringContainsString($this->text($accepted->cufe), (string) $xml->getContent());

        $response = $api->get("/api/v1/invoices/{$accepted->id}/dian-response")
            ->assertOk()
            ->assertHeader('Content-Type', 'application/xml; charset=UTF-8')
            ->assertHeader('Content-Disposition', "attachment; filename=\"{$accepted->full_number}-simulator-response.xml\"");
        $this->assertSame($storage->get($this->text($accepted->dian_response_path)), $response->getContent());
        $this->assertStringContainsString('ApplicationResponse', (string) $response->getContent());
    }

    public function test_a_draft_is_deleted_and_a_rejected_invoice_is_sent_again(): void
    {
        $company = $this->company();
        $draft = $this->draftInvoice($company);
        $api = $this->signedIn($company->user, $company);

        $api->deleteJson("/api/v1/invoices/{$draft->id}")->assertNoContent();
        $this->assertNull(Document::query()->find($draft->id));
        $this->assertSame(0, DocumentLine::query()->where('document_id', $draft->id)->count());

        // The simulator rejects the next document of this NIT only; tearDown() forgets the NIT and its mode.
        $this->simulator()->setMode($company->company->identification_number, ['mode' => 'reject', 'rule' => 'FAU02', 'count' => 1]);
        $rejected = $this->acceptedInvoice($company);
        $this->assertSame(ElectronicStatus::Rejected, $rejected->electronic_status);

        $api = $this->signedIn($company->user, $company);
        $api->postJson("/api/v1/invoices/{$rejected->id}/resend")
            ->assertOk()
            ->assertJsonPath('data.electronic.status', 'pending')
            ->assertJsonPath('data.electronic.run', 2);
        $this->assertSame(2, $rejected->refresh()->electronic_run);

        $invoice = $this->runChain($rejected);
        $this->assertSame(ElectronicStatus::Accepted, $invoice->electronic_status);
        $api->postJson("/api/v1/invoices/{$invoice->id}/resend")->assertStatus(409);
        $this->assertSame(2, $invoice->refresh()->electronic_run);
    }

    /**
     * The ids of a list's rows, in their order.
     *
     * @return list<string>
     */
    private function ids(mixed $rows): array
    {
        $this->assertIsArray($rows);

        return array_values(array_map(fn (mixed $row): string => $this->text(is_array($row) ? ($row['id'] ?? null) : null), $rows));
    }
}
