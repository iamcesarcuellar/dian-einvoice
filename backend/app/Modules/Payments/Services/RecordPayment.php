<?php

namespace App\Modules\Payments\Services;

use App\Modules\Catalog\Models\Contact;
use App\Modules\Delivery\Support\ColombianFormat;
use App\Modules\Identity\Models\User;
use App\Modules\Identity\Tenancy\CurrentCompany;
use App\Modules\Payments\Enums\PaymentEventType;
use App\Modules\Payments\Enums\PaymentStatus;
use App\Modules\Payments\Models\Payment;
use App\Modules\Payments\Models\PaymentAllocation;
use App\Modules\Payments\Models\PaymentEvent;
use App\Modules\Payments\PaymentEvents;
use App\Modules\Payments\Ports\AmountExceedsBalance;
use App\Modules\Payments\Ports\InvoiceLedger;
use App\Modules\Payments\Ports\InvoiceNotPayable;
use App\Modules\Payments\Ports\PaymentReference;
use App\Modules\Payments\Ports\ReceiptNumbering;
use App\Support\Outbox\Outbox;
use Brick\Math\BigDecimal;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;

/**
 * Records a payment of one customer and applies it to some of its accepted invoices, in one
 * transaction. It locks the receipt numbering first (payments of a company queue there), then each
 * invoice through the ledger in the order of their ids, so two payments never take the same balance
 * twice and never deadlock. Each invoice checks that what is applied fits what is left to collect;
 * any failure rolls everything back, the receipt number included, and so does a receipt number that
 * another receipt of the company has: the payment gets 409. The amount of the payment is the
 * sum applied, which cannot pass the largest amount a payment holds. The same transaction writes
 * payment.recorded, and invoice.paid for each invoice left with nothing to collect.
 *
 * The validated body; decimals arrive as strings or whole numbers (see DecimalString):
 *
 * @phpstan-type PaymentInput array{contact_id: string, payment_date: string, payment_means_code: string, reference?: string|null, notes?: string|null, amount?: string|int|null, allocations: array<array{document_id: string, amount: string|int}>}
 */
final class RecordPayment
{
    /** Attempts when the database reports a deadlock. */
    private const int ATTEMPTS = 5;

    /** The index that keeps a numbering from giving a number twice. The database checks it before the next one. */
    private const string NUMBER_INDEX = 'payments_company_id_number_template_id_number_unique';

    /** The index that keeps two receipts of a company from having the same full number, the prefix and the number together. */
    private const string FULL_NUMBER_INDEX = 'payments_full_number_unique';

    public function __construct(
        private readonly InvoiceLedger $ledger,
        private readonly ReceiptNumbering $numbering,
        private readonly Outbox $outbox,
        private readonly CurrentCompany $currentCompany,
    ) {}

    /**
     * @param  PaymentInput  $input
     */
    public function __invoke(array $input, ?User $actor = null): Payment
    {
        $allocations = $this->allocations($input);
        $total = array_reduce($allocations, fn (BigDecimal $sum, array $allocation): BigDecimal => $sum->plus($allocation['amount']), BigDecimal::zero())->toScale(2);

        if (filled($input['amount'] ?? null) && ! BigDecimal::of((string) $input['amount'])->isEqualTo($total)) {
            throw ValidationException::withMessages(['amount' => [__('payments::errors.amount_mismatch', ['total' => ColombianFormat::money((string) $total)])]]);
        }

        $contact = Contact::query()->findOrFail($input['contact_id']);

        return DB::transaction(function () use ($input, $allocations, $total, $contact, $actor): Payment {
            // 1. The receipt number: the numbering stays locked until the end.
            $number = $this->numbering->next();
            // Lowercase, as HasUlids writes every other id.
            $paymentId = Str::lower((string) Str::ulid());
            $reference = new PaymentReference($paymentId, $number->full(), $input['payment_date'], $input['payment_means_code']);

            // 2. The invoices, always in the order of their ids.
            $applied = [];
            $sorted = $allocations;
            uasort($sorted, fn (array $a, array $b): int => strcmp($a['document_id'], $b['document_id']));

            foreach ($sorted as $index => $allocation) {
                try {
                    $applied[$index] = $this->ledger->apply($allocation['document_id'], $contact->id, (string) $allocation['amount'], $reference);
                } catch (AmountExceedsBalance $exception) {
                    throw ValidationException::withMessages(["allocations.{$index}.amount" => [__('payments::errors.exceeds_balance', [
                        'number' => $exception->invoiceNumber,
                        'balance' => ColombianFormat::money($exception->balance),
                        'amount' => ColombianFormat::money($exception->amount),
                    ])]]);
                } catch (InvoiceNotPayable $exception) {
                    throw ValidationException::withMessages(["allocations.{$index}.document_id" => [$exception->getMessage()]]);
                }
            }

            ksort($applied);

            // Each amount fits its invoice, and their sum has to fit the payment.
            if ($total->isGreaterThan($this->ledger->largestAmount())) {
                throw ValidationException::withMessages(['allocations' => [__('payments::errors.amount_exceeds', [
                    'amount' => ColombianFormat::money((string) $total),
                    'limit' => ColombianFormat::money($this->ledger->largestAmount()),
                ])]]);
            }

            $payment = new Payment([
                'id' => $paymentId,
                'number_template_id' => $number->numberingId,
                'prefix' => $number->prefix,
                'number' => $number->number,
                'full_number' => $number->full(),
                'payment_date' => $input['payment_date'],
                'contact_id' => $contact->getKey(),
                'customer_name' => $contact->legal_name,
                'customer_identification' => $contact->identification_number,
                'amount' => (string) $total,
                'payment_means_code' => $input['payment_means_code'],
                'reference' => filled($input['reference'] ?? null) ? trim((string) $input['reference']) : null,
                'notes' => filled($input['notes'] ?? null) ? trim((string) $input['notes']) : null,
                'status' => PaymentStatus::Recorded,
                'created_by' => $actor?->getKey(),
            ]);
            $this->saveNumbered($payment);

            $invoices = [];

            foreach ($applied as $index => $invoice) {
                PaymentAllocation::create([
                    'payment_id' => $paymentId,
                    'document_id' => $invoice->id,
                    'document_number' => $invoice->number,
                    'document_issue_date' => $invoice->issueDate,
                    'document_due_date' => $invoice->dueDate,
                    'amount' => (string) $allocations[$index]['amount'],
                    'balance_after' => $invoice->balance,
                ]);

                $invoices[] = ['document_id' => $invoice->id, 'number' => $invoice->number, 'amount' => (string) $allocations[$index]['amount'], 'balance' => $invoice->balance];
            }

            PaymentEvent::create([
                'payment_id' => $paymentId,
                'type' => PaymentEventType::Recorded,
                'payload' => ['number' => $number->full(), 'amount' => (string) $total, 'invoices' => $invoices],
                'occurred_at' => Carbon::now(),
                'actor_id' => $actor?->getKey(),
            ]);

            $companyId = $this->currentCompany->id();

            $this->outbox->record($companyId, 'payment', $paymentId, PaymentEvents::RECORDED, [
                'payment_id' => $paymentId,
                'number' => $number->full(),
                'payment_date' => $input['payment_date'],
                'contact_id' => $contact->getKey(),
                'amount' => (string) $total,
                'currency' => $payment->currency,
                'payment_means_code' => $input['payment_means_code'],
                'invoices' => $invoices,
            ]);

            foreach ($applied as $invoice) {
                if (! BigDecimal::of($invoice->balance)->isPositive()) {
                    $this->outbox->record($companyId, 'document', $invoice->id, PaymentEvents::INVOICE_PAID, [
                        'document_id' => $invoice->id,
                        'number' => $invoice->number,
                        'payment_id' => $paymentId,
                        'payment_number' => $number->full(),
                        'balance' => $invoice->balance,
                    ]);
                }
            }

            return $payment;
        }, self::ATTEMPTS);
    }

    /**
     * Saves the payment with its receipt number, which no other receipt of the company can have.
     *
     * The numbering can still point at a used number. Its next number is checked only when a request
     * sets it: one saved before that check can point at one, and so can one that came to it as it
     * advanced. The payment gets 409, and is recorded once the numbering's next number is corrected.
     */
    private function saveNumbered(Payment $payment): void
    {
        try {
            $payment->save();
        } catch (UniqueConstraintViolationException $exception) {
            throw new ConflictHttpException(__('payments::errors.used_number', ['number' => match ($exception->index) {
                // The numbering gave the number to a receipt that may have an earlier prefix of it: no
                // receipt has this full number then, only the number.
                self::NUMBER_INDEX => Payment::query()->where('full_number', $payment->full_number)->exists() ? $payment->full_number : $payment->number,
                self::FULL_NUMBER_INDEX => $payment->full_number,
                default => throw $exception,
            }]), $exception);
        }
    }

    /**
     * Allocations with a positive amount, keyed by their position in the request so errors point at
     * the right row.
     *
     * @param  PaymentInput  $input
     * @return array<int, array{document_id: string, amount: string}>
     */
    private function allocations(array $input): array
    {
        $allocations = [];

        foreach (array_values($input['allocations']) as $index => $allocation) {
            $amount = BigDecimal::of((string) $allocation['amount'])->toScale(2);

            if (! $amount->isPositive()) {
                throw ValidationException::withMessages(["allocations.{$index}.amount" => [__('payments::errors.zero_amount')]]);
            }

            $allocations[$index] = ['document_id' => (string) $allocation['document_id'], 'amount' => (string) $amount];
        }

        if ($allocations === []) {
            throw ValidationException::withMessages(['allocations' => [__('payments::errors.no_invoices')]]);
        }

        return $allocations;
    }
}
