<?php

namespace Tests\Integration\Payments;

use App\Modules\Billing\Enums\DocumentType;
use App\Modules\Billing\Enums\InvoicePaymentStatus;
use App\Modules\Billing\Enums\NumberingType;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Models\NumberTemplate;
use App\Modules\Billing\Tools\TemporaryCompany;
use App\Modules\Payments\Models\Payment;
use App\Modules\Payments\Services\RecordPayment;
use App\Modules\Reference\Enums\PaymentForm;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Illuminate\Validation\ValidationException;
use Tests\IntegrationTestCase;
use Tests\Support\DocumentRequests;
use Tests\Support\Parallel;

/**
 * Payments from customers applied to their accepted invoices: what is collected, and what is
 * still owed, must never be more or less than the money that came in.
 */
final class PaymentsTest extends IntegrationTestCase
{
    use DocumentRequests;

    public function test_a_payment_split_across_invoices_and_its_void_move_the_balances(): void
    {
        $company = $this->company();
        $first = $this->acceptedInvoice($company);
        $second = $this->acceptedInvoice($company);

        $payment = $this->pay($company, '150000.00', [$first->id => '119000.00', $second->id => '31000.00'])
            ->assertCreated()
            ->assertJsonPath('data.amount', '150000.00')
            ->assertJsonPath('data.allocations.1.balance_after', '88000.00');

        $this->assertOwed($first, '0.00', InvoicePaymentStatus::Paid);
        $this->assertOwed($second, '88000.00', InvoicePaymentStatus::PartiallyPaid);

        $api = $this->signedIn($company->user, $company);
        $id = $this->text($payment->json('data.id'));
        // A lowercase ULID, like every other id of the API.
        $this->assertMatchesRegularExpression('/^[0-9a-hjkmnp-tv-z]{26}$/', $id);
        $api->postJson("/api/v1/payments/{$id}/void", ['reason' => 'Synthetic payment recorded twice by mistake'])
            ->assertOk()
            ->assertJsonPath('data.status', 'voided');
        $api->postJson("/api/v1/payments/{$id}/void", ['reason' => 'Synthetic second void of the same payment'])->assertStatus(409);

        $this->assertOwed($first, '119000.00', InvoicePaymentStatus::Unpaid);
        $this->assertOwed($second, '119000.00', InvoicePaymentStatus::Unpaid);
    }

    public function test_a_payment_above_the_balance_is_refused_and_changes_nothing(): void
    {
        $company = $this->company();
        $invoice = $this->acceptedInvoice($company);

        $this->pay($company, '119000.01', [$invoice->id => '119000.01'])
            ->assertStatus(422)
            ->assertJsonValidationErrors(['allocations.0.amount']);

        $this->assertOwed($invoice, '119000.00', InvoicePaymentStatus::Unpaid);
    }

    public function test_simultaneous_payments_never_collect_more_than_the_balance(): void
    {
        $company = $this->company();
        $invoice = $this->acceptedInvoice($company);
        $input = [
            'contact_id' => $this->text($invoice->contact_id),
            'payment_date' => Carbon::now('America/Bogota')->toDateString(),
            'payment_means_code' => '47',
            'amount' => '29750.00',
            'allocations' => [['document_id' => $invoice->id, 'amount' => '29750.00']],
        ];

        // Eight quarters of the balance at the same moment: exactly four fit.
        $outcomes = Parallel::run(8, fn (): string => app(RecordPayment::class)($input, $company->user)->full_number);

        $this->assertSame(4, count(array_filter(array_column($outcomes, 'ok'))));
        $this->assertSame([ValidationException::class], array_values(array_unique(array_filter(array_column($outcomes, 'exception')))));
        $this->assertOwed($invoice, '0.00', InvoicePaymentStatus::Paid);

        $receipts = NumberTemplate::query()->where('document_type', NumberingType::Payment)->where('is_default', true)->firstOrFail();
        $numbers = array_map(fn (string $number): int => (int) preg_replace('/\D/', '', $number), array_values(array_filter(array_column($outcomes, 'value'))));
        sort($numbers);
        $this->assertSame(range($receipts->from_number, $receipts->from_number + 3), $numbers);
    }

    /**
     * With a key, the second void has already read the payment, not voided yet, when the first one ends: each process tells
     * the other through a socket. The second one is refused, and the invoice gets its balance back once.
     */
    public function test_a_payment_voided_twice_at_the_same_time_gives_the_balance_back_once(): void
    {
        $company = $this->company();
        $invoice = $this->accepted($company, 'invoices', ['lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '1000', 'tax_id' => null]]]);
        $payment = $this->text($this->pay($company, '900.00', [$invoice->id => '900.00'])->assertCreated()->json('data.id'));
        $sockets = stream_socket_pair(STREAM_PF_UNIX, STREAM_SOCK_STREAM, 0);
        $this->assertIsArray($sockets);
        // Only if the other process fails before it says anything.
        array_map(fn ($socket): bool => stream_set_timeout($socket, 30), $sockets);

        $outcomes = Parallel::run(2, function (int $index) use ($company, $payment, $sockets): int {
            $socket = $sockets[$index];
            $void = fn (): int => $this->signedIn($company->user, $company)
                ->postJson("/api/v1/payments/{$payment}/void", ['reason' => 'Synthetic payment recorded twice by mistake'], ['Idempotency-Key' => "synthetic-void-{$index}"])
                ->getStatusCode();

            if ($index === 0) {
                fread($socket, 1);
                $status = $void();
                fwrite($socket, '.');

                return $status;
            }

            $waited = false;
            DB::connection()->beforeExecuting(function (string $query) use ($socket, &$waited): void {
                if (! $waited && str_contains($query, 'from `payments`') && str_ends_with($query, 'for update')) {
                    $waited = true;
                    fwrite($socket, '.');
                    fread($socket, 1);
                }
            });

            return $void();
        });

        $this->assertSame([200, 409], array_column($outcomes, 'value'));
        $this->assertOwed($invoice, '1000.00', InvoicePaymentStatus::Unpaid);
    }

    public function test_payments_are_listed_newest_first_by_each_filter_found_by_number_customer_or_reference_and_shown_with_their_invoices(): void
    {
        $company = $this->company();
        $customer = $this->customer($company);
        $first = $this->acceptedInvoice($company);
        $second = $this->acceptedInvoice($company, header: ['contact_id' => $customer]);
        $third = $this->acceptedInvoice($company);
        $today = Carbon::now('America/Bogota');

        $cash = $this->pay($company, '50000.00', [$first->id => '50000.00'], ['payment_date' => $today->copy()->subDays(3)->toDateString(), 'reference' => 'Synthetic cash receipt'])->assertCreated();
        $transfer = $this->pay($company, '119000.00', [$second->id => '119000.00'], ['contact_id' => $customer, 'payment_date' => $today->copy()->subDay()->toDateString(), 'payment_means_code' => '47', 'reference' => 'Synthetic transfer 4471'])->assertCreated();
        $voided = $this->pay($company, '20000.00', [$third->id => '20000.00'], ['payment_means_code' => '47', 'reference' => 'Synthetic transfer 9902'])->assertCreated();
        [$cash, $transfer, $voided] = array_map(fn (TestResponse $response): string => $this->text($response->json('data.id')), [$cash, $transfer, $voided]);
        $api = $this->signedIn($company->user, $company);
        $api->postJson("/api/v1/payments/{$voided}/void", ['reason' => 'Synthetic payment recorded twice by mistake'])->assertOk();

        $list = fn (string $query): array => $this->ids($api->getJson("/api/v1/payments{$query}")->assertOk()->json('data'));
        $number = $this->text(Payment::query()->findOrFail($transfer)->full_number);

        $this->assertSame([$voided, $transfer, $cash], $list(''));
        $this->assertSame([$transfer], $list("?contact_id={$customer}"));
        $this->assertSame([$cash], $list('?payment_means_code=10'));
        $this->assertSame([$voided], $list('?status=voided'));
        $this->assertSame([$transfer, $cash], $list('?status=recorded'));
        $this->assertSame([$voided, $transfer], $list('?from='.$today->copy()->subDay()->toDateString()));
        $this->assertSame([$cash], $list('?to='.$today->copy()->subDays(2)->toDateString()));
        $this->assertSame([$transfer], $list("?search={$number}"));
        $this->assertSame([$transfer], $list('?search=synthetic+customer'));
        $this->assertSame([$transfer], $list('?search=900123456'));
        $this->assertSame([$voided], $list('?search=transfer+99'));
        $api->getJson('/api/v1/payments?from='.$today->toDateString().'&to='.$today->copy()->subDay()->toDateString())->assertStatus(422)->assertJsonValidationErrors(['to']);

        // A payment comes with the invoices it was applied to, who recorded it, and its timeline.
        $api->getJson("/api/v1/payments/{$transfer}")
            ->assertOk()
            ->assertJsonPath('data.full_number', $number)
            ->assertJsonPath('data.customer_name', 'Synthetic Customer SAS')
            ->assertJsonPath('data.customer_identification', '900123456')
            ->assertJsonPath('data.amount', '119000.00')
            ->assertJsonPath('data.allocations.0.document_id', $second->id)
            ->assertJsonPath('data.allocations.0.document_number', $second->full_number)
            ->assertJsonPath('data.allocations.0.amount', '119000.00')
            ->assertJsonPath('data.allocations.0.balance_after', '0.00')
            ->assertJsonPath('data.created_by.id', $company->user->id)
            ->assertJsonPath('data.events.0.type', 'recorded');
        $api->getJson("/api/v1/payments/{$voided}")
            ->assertOk()
            ->assertJsonPath('data.status', 'voided')
            ->assertJsonPath('data.void_reason', 'Synthetic payment recorded twice by mistake')
            ->assertJsonPath('data.voided_by.id', $company->user->id)
            ->assertJsonPath('data.events.1.type', 'voided');

        $this->assertSame(['recorded', 'recorded', 'voided'], Payment::query()->whereKey([$cash, $transfer, $voided])->orderBy('payment_date')->get()->map(fn (Payment $payment): string => $payment->status->value)->all());
        $this->assertOwed($first, '69000.00', InvoicePaymentStatus::PartiallyPaid);
        $this->assertOwed($second, '0.00', InvoicePaymentStatus::Paid);
        $this->assertOwed($third, '119000.00', InvoicePaymentStatus::Unpaid);
    }

    public function test_a_customers_open_invoices_come_oldest_due_first_with_the_overdue_ones_and_the_credits_in_their_favor_apart(): void
    {
        $company = $this->company();
        $customer = $this->customer($company);
        $today = Carbon::now('America/Bogota');
        $credit = fn (int $days): array => ['contact_id' => $customer, 'payment_form' => PaymentForm::Credit->value, 'due_date' => $today->copy()->addDays($days)->toDateString()];

        $soon = $this->acceptedInvoice($company, header: $credit(10));
        $cash = $this->acceptedInvoice($company, header: ['contact_id' => $customer]);
        $later = $this->acceptedInvoice($company, header: $credit(30));
        $paid = $this->acceptedInvoice($company, header: ['contact_id' => $customer]);
        $overpaid = $this->acceptedInvoice($company, header: ['contact_id' => $customer]);
        // Another customer's invoice, which the list leaves out.
        $other = $this->acceptedInvoice($company);
        $this->assertNotSame($customer, $other->contact_id);
        $this->pay($company, '19000.00', [$soon->id => '19000.00'], ['contact_id' => $customer])->assertCreated();
        $this->pay($company, '238000.00', [$paid->id => '119000.00', $overpaid->id => '119000.00'], ['contact_id' => $customer])->assertCreated();
        // A credit note after the invoice was paid in full leaves 59,500 in the customer's favor.
        $this->runChain($this->issue($company, $this->draftNote($company, DocumentType::CreditNote, $overpaid, '50000')));

        // Fifteen days later: the cash invoice is 15 days past due, the first credit one 5, the last one not due.
        Carbon::setTestNow(Carbon::now()->addDays(15));
        $this->signedIn($company->user, $company)->getJson("/api/v1/contacts/{$customer}/open-invoices")
            ->assertOk()
            ->assertJsonPath('data.*.id', [$cash->id, $soon->id, $later->id])
            ->assertJsonPath('data.*.days_past_due', [15, 5, 0])
            ->assertJsonPath('data.*.overdue', [true, true, false])
            ->assertJsonPath('data.*.balance', ['119000.00', '100000.00', '119000.00'])
            ->assertJsonPath('data.1.due_date', $today->copy()->addDays(10)->toDateString())
            ->assertJsonPath('data.1.paid', '19000.00')
            ->assertJsonPath('data.0.due_date', null)
            ->assertJsonPath('meta.contact_id', $customer)
            ->assertJsonPath('meta.total', '338000.00')
            ->assertJsonPath('meta.credits.*.id', [$overpaid->id])
            ->assertJsonPath('meta.credits.0.balance', '-59500.00')
            ->assertJsonPath('meta.credits.0.credited', '59500.00')
            ->assertJsonPath('meta.credits.0.paid', '119000.00')
            ->assertJsonPath('meta.credits.0.overdue', false);

        $this->assertOwed($cash, '119000.00', InvoicePaymentStatus::Unpaid);
        $this->assertOwed($soon, '100000.00', InvoicePaymentStatus::PartiallyPaid);
        $this->assertSame('-59500.00', (string) Document::query()->findOrFail($overpaid->id)->receivable_amount);
        $this->assertSame('0.00', (string) Document::query()->findOrFail($paid->id)->receivable_amount);
    }

    /**
     * @param  array<string, string>  $allocations  Amount by invoice id.
     * @param  array<string, string>  $fields  Other fields of the payment: the customer, date, means or reference.
     * @return TestResponse<JsonResponse>
     */
    private function pay(TemporaryCompany $company, string $amount, array $allocations, array $fields = []): TestResponse
    {
        return $this->signedIn($company->user, $company)->postJson('/api/v1/payments', [
            'contact_id' => $company->customer()->id,
            'payment_date' => Carbon::now('America/Bogota')->toDateString(),
            'payment_means_code' => '10',
            'reference' => 'Synthetic transfer',
            ...$fields,
            'amount' => $amount,
            'allocations' => array_map(fn (string $id, string $value): array => ['document_id' => $id, 'amount' => $value], array_keys($allocations), $allocations),
        ]);
    }

    /** A customer of Medellín with a NIT, created through the API. */
    private function customer(TemporaryCompany $company): string
    {
        return $this->text($this->signedIn($company->user, $company)->postJson('/api/v1/contacts', [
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

    private function assertOwed(Document $invoice, string $receivable, InvoicePaymentStatus $status): void
    {
        $invoice = Document::query()->findOrFail($invoice->id);

        $this->assertSame($receivable, (string) $invoice->receivable_amount, "Receivable of {$invoice->full_number}.");
        $this->assertSame($status, $invoice->payment_status, "Payment status of {$invoice->full_number}.");
    }
}
