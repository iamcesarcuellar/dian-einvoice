<?php

namespace Tests\Support;

use App\Modules\Billing\Enums\NumberingType;
use App\Modules\Billing\Models\NumberTemplate;
use App\Modules\Billing\Tools\TemporaryCompany;
use Illuminate\Support\Carbon;
use Illuminate\Testing\TestResponse;
use Symfony\Component\HttpFoundation\Response;
use Tests\IntegrationTestCase;

/**
 * Payments of an invoice recorded as a client of the API does it, so the rules of the API check every value. For a test
 * that uses DocumentRequests too, which makes the invoice.
 *
 * @phpstan-require-extends IntegrationTestCase
 */
trait PaymentRequests
{
    use CountsAttempts;

    /**
     * A company with an accepted invoice of 1,000,000.00, which has room for every payment of a test.
     *
     * @return array{TemporaryCompany, string}
     */
    private function payable(): array
    {
        $company = $this->company();

        return [$company, $this->accepted($company, 'invoices', ['lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '1000000', 'tax_id' => null]]])->id];
    }

    /** The numbering that the receipts of the company take: the default of its type. */
    private function receiptNumbering(TemporaryCompany $company): string
    {
        $this->actingIn($company);

        return NumberTemplate::query()->where('document_type', NumberingType::Payment)->where('is_default', true)->firstOrFail()->id;
    }

    /**
     * Records a payment of 10.00 of the invoice. The status of the response, with the number of the receipt or, when the
     * payment is refused, its detail.
     *
     * @return array{int, mixed}
     */
    private function pay(TemporaryCompany $company, string $invoice, string $language = 'en'): array
    {
        return $this->receipt($this->payment($company, $invoice, ['Accept-Language' => $language]));
    }

    /**
     * The same, with an Idempotency-Key, and whether the response is the one that the key kept. The payment runs once at
     * most: a deadlock would make it run again, and its response would not show it.
     *
     * @return array{array{int, mixed}, string|null}
     */
    private function payWithKey(TemporaryCompany $company, string $invoice, string $key): array
    {
        [$response, $attempts] = $this->counted(fn (): TestResponse => $this->payment($company, $invoice, ['Idempotency-Key' => $key]));
        $this->assertLessThanOrEqual(1, $attempts, 'The payment ran again after a deadlock.');

        return [$this->receipt($response), $response->headers->get('Idempotent-Replayed')];
    }

    /**
     * @param  array<string, string>  $headers
     * @return TestResponse<Response>
     */
    private function payment(TemporaryCompany $company, string $invoice, array $headers): TestResponse
    {
        return $this->paymentOf($company, [$invoice => '10.00'], $headers);
    }

    /**
     * Records a payment of one or more invoices.
     *
     * @param  array<string, string>  $amounts  What it applies to each invoice, by its id.
     * @param  array<string, string>  $headers
     * @return TestResponse<Response>
     */
    private function paymentOf(TemporaryCompany $company, array $amounts, array $headers = []): TestResponse
    {
        return $this->signedIn($company->user, $company)->postJson('/api/v1/payments', [
            'contact_id' => $company->customer()->id,
            'payment_date' => Carbon::now(NumberTemplate::TIMEZONE)->toDateString(),
            'payment_means_code' => '47',
            'allocations' => array_map(fn (string $invoice, string $amount): array => ['document_id' => $invoice, 'amount' => $amount], array_keys($amounts), $amounts),
        ], $headers);
    }

    /**
     * @param  TestResponse<Response>  $response
     * @return array{int, mixed}
     */
    private function receipt(TestResponse $response): array
    {
        return [$response->getStatusCode(), $response->isSuccessful() ? $response->json('data.full_number') : $response->json('detail')];
    }
}
