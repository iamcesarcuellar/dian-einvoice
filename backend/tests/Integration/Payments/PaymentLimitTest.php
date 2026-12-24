<?php

namespace Tests\Integration\Payments;

use App\Modules\Billing\Tools\TemporaryCompany;
use App\Modules\Delivery\Tools\LongestValues;
use Illuminate\Support\Carbon;
use Illuminate\Testing\TestResponse;
use Symfony\Component\HttpFoundation\Response;
use Tests\IntegrationTestCase;
use Tests\Support\DocumentRequests;

/**
 * The amount of a payment is the sum applied to its invoices, and it can hold 9,999,999,999,999,999.99, as an invoice's
 * amounts do. A request may leave the amount out, so what fits each invoice can add up to more. Such a payment is not
 * recorded: 422 on allocations, with a message in the request's language. Every value enters through the API, in the
 * request a client of it sends.
 */
final class PaymentLimitTest extends IntegrationTestCase
{
    use DocumentRequests;

    public function test_a_payment_adds_up_to_the_largest_amount_and_not_a_cent_further(): void
    {
        $company = $this->company();
        // Two invoices of 6,000,000,000,000,000.00.
        $body = ['lines' => [['description' => 'Synthetic bulk order', 'quantity' => '7500', 'unit_price' => '800000000000', 'tax_id' => null]]];
        $invoices = [$this->accepted($company, 'invoices', $body)->id, $this->accepted($company, 'invoices', $body)->id];
        $api = $this->signedIn($company->user, $company);
        $state = fn (): array => array_map(fn (string $path): mixed => $api->getJson("/api/v1/{$path}")->assertOk()->json('data'), [
            "invoices/{$invoices[0]}", "invoices/{$invoices[1]}", 'payments', 'number-templates',
        ]);
        $before = $state();

        foreach (['6000000000000000.00' => '$ 12.000.000.000.000.000,00', '4000000000000000.00' => '$ 10.000.000.000.000.000,00'] as $second => $total) {
            $pay = fn (string $language): array => $this->answer($this->pay($company, $invoices, (string) $second, $language));
            $this->assertSame([
                'en' => [422, ['allocations' => ["The payment adds up to {$total}, more than the $ 9.999.999.999.999.999,99 a payment can hold."]]],
                'es' => [422, ['allocations' => ["El pago suma {$total}, más de los $ 9.999.999.999.999.999,99 que caben en un pago."]]],
            ], ['en' => $pay('en'), 'es' => $pay('es')]);
        }

        // Nothing changed: what is left to collect, the payments, and the next receipt number.
        $this->assertSame($before, $state());

        $this->pay($company, $invoices, '3999999999999999.99')
            ->assertCreated()
            ->assertJsonPath('data.amount', LongestValues::AMOUNT)
            ->assertJsonPath('data.full_number', 'RC1');
    }

    /**
     * A payment without its amount, applied to the whole of the first invoice and to an amount of the second.
     *
     * @param  array{string, string}  $invoices
     * @return TestResponse<Response>
     */
    private function pay(TemporaryCompany $company, array $invoices, string $second, string $language = 'en'): TestResponse
    {
        return $this->signedIn($company->user, $company)->postJson('/api/v1/payments', [
            'contact_id' => $company->customer()->id,
            'payment_date' => Carbon::now('America/Bogota')->toDateString(),
            'payment_means_code' => '47',
            'allocations' => [['document_id' => $invoices[0], 'amount' => '6000000000000000.00'], ['document_id' => $invoices[1], 'amount' => $second]],
        ], ['Accept-Language' => $language]);
    }
}
