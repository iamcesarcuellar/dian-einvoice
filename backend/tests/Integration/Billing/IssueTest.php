<?php

namespace Tests\Integration\Billing;

use App\Modules\Billing\Enums\DeliveryStatus;
use App\Modules\Billing\Enums\DocumentStatus;
use App\Modules\Billing\Enums\DocumentType;
use App\Modules\Billing\Enums\ElectronicStatus;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Services\IssueDocument;
use App\Modules\Dian\Models\DianSetting;
use App\Modules\Dian\Models\SigningCertificate;
use App\Support\Storage\DocumentStorage;
use Tests\IntegrationTestCase;
use Tests\Support\Parallel;

/**
 * Issuing: the moment a draft becomes a numbered, final document. Gaps or repeats in the numbers,
 * or an issued document that still changes, are faults the DIAN does not forgive. Its copies of the
 * customer, the items and the taxes hold when those change, and a draft whose tax changed is not
 * issued until it is saved again.
 */
final class IssueTest extends IntegrationTestCase
{
    public function test_missing_requirements_answer_422_and_consume_no_number(): void
    {
        $company = $this->company();
        $draft = $this->draftInvoice($company, lines: []);
        SigningCertificate::query()->delete();
        DianSetting::current()->forceFill(['software_pin' => null])->save();
        $company->company->forceFill(['email' => null])->save();

        $response = $this->signedIn($company->user, $company)->postJson("/api/v1/invoices/{$draft->id}/issue");

        $response->assertStatus(422)
            ->assertHeader('Content-Type', 'application/problem+json')
            ->assertJsonValidationErrors(['lines', 'dian.certificate', 'dian.software_pin', 'company.email']);
        $this->assertSame(DocumentStatus::Draft, $draft->refresh()->status);
        $this->assertNull($draft->number);
        $this->assertSame(1, $company->numbering()->next_number);
    }

    public function test_an_issued_document_cannot_be_issued_again_changed_or_deleted(): void
    {
        $company = $this->company();
        $draft = $this->draftInvoice($company);
        $api = $this->signedIn($company->user, $company);

        $api->postJson("/api/v1/invoices/{$draft->id}/issue")
            ->assertOk()
            ->assertJsonPath('data.status', 'issued')
            ->assertJsonPath('data.full_number', 'TST1');

        $api->postJson("/api/v1/invoices/{$draft->id}/issue")->assertStatus(409);
        $api->patchJson("/api/v1/invoices/{$draft->id}", ['notes' => 'Changed after issue', 'lines' => [['description' => 'Other', 'quantity' => '9', 'unit_price' => '1']]])->assertStatus(409);
        $api->deleteJson("/api/v1/invoices/{$draft->id}")->assertStatus(409);

        $issued = $draft->refresh();
        $this->assertSame('TST1', $issued->full_number);
        $this->assertSame('119000.00', (string) $issued->payable_amount);
        $this->assertNull($issued->notes);
        $this->assertSame(1, $issued->lines()->count());
        $this->assertSame(2, $company->numbering()->next_number);
    }

    public function test_an_issued_document_keeps_its_copies_after_its_customer_item_and_tax_change(): void
    {
        $company = $this->company();
        $iva = $this->text($company->iva());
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
        $item = $this->text($api->postJson('/api/v1/items', ['code' => 'SYN-1', 'name' => 'Synthetic advisory hour', 'type' => 'service', 'unit_code' => 'HUR', 'unit_price' => '100000', 'tax_id' => $iva])->assertCreated()->json('data.id'));
        $issued = $this->issue($company, $this->draftInvoice($company, [['item_id' => $item, 'quantity' => '2']], ['contact_id' => $customer]));
        $copies = $this->copies($issued->id);

        $api->patchJson("/api/v1/contacts/{$customer}", ['legal_name' => 'Synthetic Renamed Customer SAS', 'email' => 'synthetic-renamed@example.com', 'address' => 'Calle 10 # 43-12'])->assertOk();
        $api->patchJson("/api/v1/items/{$item}", ['code' => 'SYN-2', 'name' => 'Synthetic renamed day', 'unit_code' => 'DAY'])->assertOk();
        $api->patchJson("/api/v1/taxes/{$iva}", ['rate' => '16'])->assertOk();
        // The chain writes the XML after the changes, and the delivery sends the email.
        $accepted = $this->runChain($issued);

        $this->assertSame(ElectronicStatus::Accepted, $accepted->electronic_status);
        $this->assertSame($copies, $this->copies($issued->id));
        $this->assertSame('Synthetic Customer SAS', $copies['customer_name']);
        $this->assertSame('238000.00', $accepted->payable_amount);
        $this->assertSame('synthetic-customer@example.com', $accepted->delivery_recipient);
        $this->assertSame(DeliveryStatus::Delivered, $accepted->delivery_status);

        $xml = app(DocumentStorage::class)->get($this->text($accepted->xml_path));

        foreach (['Synthetic Customer SAS', 'synthetic-customer@example.com', 'Carrera 43A # 1-50', 'Synthetic advisory hour', '<cbc:ID>SYN-1</cbc:ID>', 'unitCode="HUR"', '<cbc:Percent>19.00</cbc:Percent>'] as $kept) {
            $this->assertStringContainsString($kept, $xml);
        }

        foreach (['Synthetic Renamed', 'synthetic-renamed@example.com', 'Calle 10 # 43-12', 'Synthetic renamed day', 'SYN-2', 'unitCode="DAY"', '<cbc:Percent>16.00</cbc:Percent>'] as $changed) {
            $this->assertStringNotContainsString($changed, $xml);
        }
    }

    public function test_a_draft_whose_tax_rate_changed_is_refused_until_it_is_saved_again(): void
    {
        $company = $this->company();
        $iva = $this->text($company->iva());
        $draft = $this->draftInvoice($company);
        $api = $this->signedIn($company->user, $company);

        $api->patchJson("/api/v1/taxes/{$iva}", ['rate' => '16'])->assertOk();

        $api->postJson("/api/v1/invoices/{$draft->id}/issue")
            ->assertStatus(422)
            ->assertJsonValidationErrors(['lines.0.tax_id' => 'changed from 19 % to 16 %']);
        $this->assertSame(DocumentStatus::Draft, $draft->refresh()->status);
        $this->assertSame(1, $company->numbering()->next_number);

        // Saved again, the draft takes the current rate, and it issues.
        $api->patchJson("/api/v1/invoices/{$draft->id}", ['lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '100000', 'tax_id' => $iva]]])
            ->assertOk()
            ->assertJsonPath('data.lines.0.tax_rate', '16.0000');
        $api->postJson("/api/v1/invoices/{$draft->id}/issue")
            ->assertOk()
            ->assertJsonPath('data.status', 'issued')
            ->assertJsonPath('data.totals.payable_amount', '116000.00');
    }

    public function test_a_note_keeps_the_tax_rates_of_its_invoice(): void
    {
        $company = $this->company();
        $iva = $this->text($company->iva());
        $invoice = $this->acceptedInvoice($company);
        $this->signedIn($company->user, $company)->patchJson("/api/v1/taxes/{$iva}", ['rate' => '16'])->assertOk();

        $note = $this->issue($company, $this->draftNote($company, DocumentType::CreditNote, $invoice, '50000'));

        $this->assertSame(DocumentStatus::Issued, $note->status);
        $this->assertSame(['19.0000'], $note->lines()->pluck('tax_rate')->all());
        $this->assertSame('59500.00', $note->payable_amount);
    }

    public function test_simultaneous_issues_take_consecutive_numbers_without_gaps_or_repeats(): void
    {
        $company = $this->company();
        $drafts = array_map(fn (): string => $this->draftInvoice($company)->id, range(1, 12));

        $outcomes = Parallel::run(count($drafts), fn (int $index): ?int => app(IssueDocument::class)($drafts[$index], $company->user)->number);

        $this->assertSame([], array_values(array_filter(array_column($outcomes, 'error'))));
        $numbers = array_column($outcomes, 'value');
        sort($numbers);
        $this->assertSame(range(1, 12), $numbers);
        $this->assertSame(13, $company->numbering()->next_number);
        $this->assertSame(12, Document::query()->where('status', DocumentStatus::Issued)->distinct()->count('number'));
    }

    /**
     * What an issued document's copies hold, as the API returns it: the customer, the company and the numbering as
     * they were on issue, the totals, the taxes and the lines. Not the contact or the items as they are now, which the
     * API returns next to them.
     *
     * @return array<string, mixed>
     */
    private function copies(string $id): array
    {
        $document = $this->getJson("/api/v1/invoices/{$id}")->assertOk()->json('data');
        $this->assertIsArray($document);
        $lines = $document['lines'] ?? null;
        $this->assertIsArray($lines);

        return [
            ...array_intersect_key($document, array_flip(['customer_name', 'customer_snapshot', 'company_snapshot', 'numbering_snapshot', 'totals', 'taxes'])),
            'lines' => array_map(fn (mixed $line): mixed => is_array($line) ? array_diff_key($line, ['item' => true]) : $line, $lines),
        ];
    }
}
