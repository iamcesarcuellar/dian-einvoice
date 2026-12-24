<?php

namespace Tests\Support;

use App\Modules\Billing\Enums\DocumentType;
use App\Modules\Billing\Enums\ElectronicStatus;
use App\Modules\Billing\Enums\NumberingType;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Tools\TemporaryCompany;
use App\Modules\Reference\Enums\WithholdingType;
use App\Support\Outbox\OutboxEvent;
use Illuminate\Testing\TestResponse;
use Symfony\Component\HttpFoundation\Response;
use Tests\IntegrationTestCase;

/**
 * Documents made as a client of the API makes them, one request for each step, so the rules of the API check every value.
 * The helpers of IntegrationTestCase save their drafts with the service, which those rules do not check.
 *
 * @phpstan-require-extends IntegrationTestCase
 */
trait DocumentRequests
{
    /**
     * What every document of a type is sent with: the final consumer for an invoice, and for a note an accepted invoice of
     * the company, its first one, with the concept and the description of the correction.
     *
     * @return array<string, string>
     */
    private function header(TemporaryCompany $company, string $path): array
    {
        $this->actingIn($company);

        if ($path === 'invoices') {
            return ['contact_id' => $company->customer()->id];
        }

        $invoice = Document::query()->where('type', DocumentType::Invoice)->where('electronic_status', ElectronicStatus::Accepted)->orderBy('number')->first()
            ?? $this->accepted($company, 'invoices', ['lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '1000', 'tax_id' => null]]]);

        return ['related_document_id' => $invoice->id, 'reason_code' => '1', 'reason_text' => 'Synthetic correction of the integration tests'];
    }

    /**
     * A draft, with what header() gives unless the body says otherwise; its id.
     *
     * @param  array<string, mixed>  $body
     */
    private function draft(TemporaryCompany $company, string $path, array $body): string
    {
        $body = [...$this->header($company, $path), ...$body];

        return $this->text($this->signedIn($company->user, $company)->postJson("/api/v1/{$path}", $body)->assertCreated()->json('data.id'));
    }

    /**
     * What the API returns when a draft is issued, with an Idempotency-Key, as the web app sends one, or without.
     *
     * @return array{int, mixed}
     */
    private function issueAnswer(TemporaryCompany $company, string $path, string $id, string $language = 'en', ?string $key = null): array
    {
        $headers = ['Accept-Language' => $language, ...($key === null ? [] : ['Idempotency-Key' => $key])];

        return $this->answer($this->signedIn($company->user, $company)->postJson("/api/v1/{$path}/{$id}/issue", [], $headers));
    }

    /**
     * Issuing the draft gets each answer given, by the language of the request. The document reads as it did, still a draft,
     * no numbering moved, and no event of the document waits to be published.
     *
     * @param  array{en: array{int, mixed}, es: array{int, mixed}}  $answers
     */
    private function assertNotIssued(TemporaryCompany $company, string $path, string $id, array $answers): void
    {
        $api = $this->signedIn($company->user, $company);
        $state = fn (): array => [
            $api->getJson("/api/v1/{$path}/{$id}")->assertOk()->json('data'),
            $api->getJson('/api/v1/number-templates')->assertOk()->json('data'),
            OutboxEvent::query()->where('aggregate_id', $id)->count(),
        ];
        $before = $state();

        $this->assertSame($answers, ['en' => $this->issueAnswer($company, $path, $id), 'es' => $this->issueAnswer($company, $path, $id, 'es')]);
        $this->assertSame($before, $state());
    }

    /**
     * A document drafted, issued and accepted by the local simulator.
     *
     * @param  array<string, mixed>  $body
     */
    private function accepted(TemporaryCompany $company, string $path, array $body): Document
    {
        $id = $this->draft($company, $path, $body);
        $answer = $this->issueAnswer($company, $path, $id);
        $this->assertSame(200, $answer[0], (string) json_encode($answer[1]));
        $this->actingIn($company);
        $document = $this->runChain(Document::query()->findOrFail($id));
        $this->assertSame(ElectronicStatus::Accepted, $document->electronic_status, (string) json_encode($document->dian_messages));

        return $document;
    }

    /** A numbering of credit or debit notes, from 1, that their drafts take unless they name another; its id. */
    private function noteNumbering(TemporaryCompany $company, string $path, string $prefix): string
    {
        return $this->text($this->signedIn($company->user, $company)->postJson('/api/v1/number-templates', [
            'document_type' => $path === 'credit-notes' ? NumberingType::CreditNote->value : NumberingType::DebitNote->value,
            'prefix' => $prefix,
            'from_number' => 1,
            'to_number' => 99_999_999,
            'next_number' => 1,
            'is_default' => true,
        ])->assertCreated()->json('data.id'));
    }

    /** A withholding of the rate given, as a percentage; its id. */
    private function newWithholding(TemporaryCompany $company, WithholdingType $type, string $rate, string $name = 'Synthetic withholding'): string
    {
        return $this->text($this->signedIn($company->user, $company)->postJson('/api/v1/withholdings', [
            'dian_code' => $type->value,
            'name' => "{$name}, {$type->label()} {$rate} %",
            'rate' => $rate,
        ])->assertCreated()->json('data.id'));
    }

    /**
     * The status of a response with its document's total or, when the request failed, with its errors by field, or with
     * its detail when it names no field.
     *
     * @param  TestResponse<Response>  $response
     * @return array{int, mixed}
     */
    private function answer(TestResponse $response): array
    {
        return [$response->getStatusCode(), $response->isSuccessful() ? $response->json('data.totals.payable_amount') : $response->json('errors') ?? $response->json('detail')];
    }
}
