<?php

namespace App\Modules\Billing\Services;

use App\Modules\Billing\BillingEvents;
use App\Modules\Billing\Domain\AmountLimit;
use App\Modules\Billing\Enums\BalanceStatus;
use App\Modules\Billing\Enums\DocumentEventType;
use App\Modules\Billing\Enums\DocumentStatus;
use App\Modules\Billing\Enums\DocumentType;
use App\Modules\Billing\Enums\ElectronicStatus;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Models\DocumentEvent;
use App\Modules\Delivery\Support\ColombianFormat;
use App\Modules\Reference\Enums\CreditNoteConcept;
use App\Support\Outbox\Outbox;
use Brick\Math\BigDecimal;
use Illuminate\Support\Carbon;
use Illuminate\Validation\ValidationException;

/**
 * The balance of an invoice after its notes, calculated on the server from the payable amounts:
 * credited and debited count the notes the local simulator accepted; what is left to credit also
 * subtracts the credit notes still on their way (issued, processing or failed, not rejected), so
 * two credit notes can never credit more than the invoice plus its accepted debit notes. Less than
 * one peso left counts as nothing left: the invoice is credited in full, and a void may leave it.
 * What is left to collect follows the nets to receive instead (InvoiceReceivables), and no note may
 * take it past the largest amount its column holds.
 */
final class InvoiceBalance
{
    /** Less than this left to credit counts as credited in full. */
    public const string ONE_PESO = '1.00';

    public function __construct(
        private readonly InvoiceReceivables $receivables,
        private readonly Outbox $outbox,
    ) {}

    /**
     * $notes, when given, are the notes of the invoice already loaded; otherwise they are read.
     *
     * @param  iterable<Document>|null  $notes
     * @return array{total: string, credited: string, debited: string, balance: string, pending_credits: string, remaining_to_credit: string, can_credit: bool}
     */
    public function of(Document $invoice, ?string $exceptNoteId = null, ?iterable $notes = null): array
    {
        $credited = BigDecimal::zero();
        $debited = BigDecimal::zero();
        $committed = BigDecimal::zero();

        foreach ($notes ?? $this->issuedNotes($invoice) as $note) {
            if ($note->status !== DocumentStatus::Issued || $note->getKey() === $exceptNoteId) {
                continue;
            }

            $amount = BigDecimal::of((string) $note->payable_amount);
            $accepted = $note->electronic_status === ElectronicStatus::Accepted;

            if ($note->type === DocumentType::CreditNote) {
                $credited = $accepted ? $credited->plus($amount) : $credited;
                $committed = $note->electronic_status === ElectronicStatus::Rejected ? $committed : $committed->plus($amount);
            } elseif ($accepted) {
                $debited = $debited->plus($amount);
            }
        }

        $total = BigDecimal::of((string) $invoice->payable_amount);
        $remaining = $total->plus($debited)->minus($committed);

        return [
            'total' => (string) $total->toScale(2),
            'credited' => (string) $credited->toScale(2),
            'debited' => (string) $debited->toScale(2),
            'balance' => (string) $total->plus($debited)->minus($credited)->toScale(2),
            'pending_credits' => (string) $committed->minus($credited)->toScale(2),
            'remaining_to_credit' => (string) ($remaining->isNegative() ? BigDecimal::zero() : $remaining)->toScale(2),
            // One peso or more left: a new credit note makes sense.
            'can_credit' => $remaining->isGreaterThanOrEqualTo(self::ONE_PESO),
        ];
    }

    /** Both checks of a note that is sent again, with the invoice locked and the net to receive the note has stored. */
    public function assertFits(Document $note, Document $invoice, BigDecimal $payable): void
    {
        $this->assertCreditFits($note, $invoice, $payable);
        $this->assertReceivableFits($note, $invoice, BigDecimal::of((string) $note->amount_due));
    }

    /**
     * Checks, with the invoice locked, that a credit note fits what is left to credit, and that a void
     * covers all of it. Debit notes have no ceiling here.
     */
    public function assertCreditFits(Document $note, Document $invoice, BigDecimal $payable): void
    {
        if ($note->type !== DocumentType::CreditNote) {
            return;
        }

        $remaining = BigDecimal::of($this->of($invoice, $note->id, $this->lockedNotes($invoice))['remaining_to_credit']);

        if ($payable->isGreaterThan($remaining)) {
            throw ValidationException::withMessages(['lines' => [__('billing::errors.credit_exceeds', [
                'amount' => ColombianFormat::money((string) $payable),
                'remaining' => ColombianFormat::money((string) $remaining),
                'number' => $invoice->full_number,
            ])]]);
        }

        // A void takes all that is left; less than one peso may stay, and then counts as credited.
        if ($note->reason_code === CreditNoteConcept::Void->value && $remaining->minus($payable)->isGreaterThanOrEqualTo(self::ONE_PESO)) {
            throw ValidationException::withMessages(['reason_code' => [__('billing::errors.void_mismatch', [
                'number' => $invoice->full_number,
                'remaining' => ColombianFormat::money((string) $remaining),
                'amount' => ColombianFormat::money((string) $payable),
            ])]]);
        }
    }

    /**
     * Checks, with the invoice locked, that a note with this net to receive cannot take what is left
     * to collect past the largest amount the invoice holds, above or below zero.
     *
     * What is left to collect moves with the net to receive of every accepted note and with every
     * payment. This is as far as it can go the way this note moves it: with the accepted notes, and
     * with those on their way that move it the same way. Upwards, no payment counts, since voiding
     * one gives it back; downwards, a payment can first take what is left.
     */
    public function assertReceivableFits(Document $note, Document $invoice, BigDecimal $amountDue): void
    {
        $pending = $this->change($note, $amountDue);
        $rises = $pending->isPositive();
        $settled = BigDecimal::of((string) $invoice->amount_due);

        foreach ($this->otherNotes($note, $invoice) as $other) {
            $change = $this->change($other, BigDecimal::of((string) $other->amount_due));

            if ($other->electronic_status === ElectronicStatus::Accepted) {
                $settled = $settled->plus($change);
            } elseif ($change->isPositive() === $rises) {
                $pending = $pending->plus($change);
            }
        }

        $furthest = $rises
            ? $settled->plus($pending)
            : BigDecimal::min($settled->minus((string) $invoice->paid_amount), 0)->plus($pending);

        if (! AmountLimit::fits($furthest)) {
            throw ValidationException::withMessages(['lines' => [__('billing::errors.balance_exceeds.'.($rises ? 'highest' : 'lowest'), [
                'number' => $invoice->full_number,
                'amount' => ColombianFormat::money((string) $furthest),
                'limit' => ColombianFormat::money(($rises ? '' : '-').AmountLimit::LARGEST),
            ])]]);
        }
    }

    /** What a note with this net to receive adds to what is left to collect, below zero when it takes. */
    private function change(Document $note, BigDecimal $amountDue): BigDecimal
    {
        return $note->type === DocumentType::CreditNote ? $amountDue->negated() : $amountDue;
    }

    /**
     * The other notes of an invoice the caller holds locked that can still move what is left to
     * collect: the accepted ones and those on their way. Unlike lockedNotes, it waits for no note.
     * Another request that issues a note of the invoice holds that note and waits for the invoice, so
     * waiting for it would be a deadlock, and a request with an Idempotency-Key does not run again
     * after one. A note somebody holds, because it is being issued or a step of its chain is running,
     * is read as this transaction first saw it, and counts as on its way unless it is accepted. Its
     * amounts are older ones only if its draft was changed and issued since then.
     *
     * @return iterable<Document>
     */
    private function otherNotes(Document $note, Document $invoice): iterable
    {
        $others = Document::query()->where('related_document_id', $invoice->getKey())->whereKeyNot($note->getKey());
        $free = $others->clone()->lock('for share skip locked')->get();
        $held = $others->clone()->whereKeyNot($free->modelKeys())->get();

        return $free
            ->filter(fn (Document $other): bool => $other->status === DocumentStatus::Issued && $other->electronic_status !== ElectronicStatus::Rejected)
            ->concat($held);
    }

    /**
     * The balance status from the accepted notes, written on the locked invoice with a timeline entry
     * of the note: open, partially credited, credited when less than one peso is left, or voided by an
     * accepted credit note with the void concept. Its receivable and payment status follow. The
     * moment an invoice becomes voided, invoice.voided goes to the outbox for integrations.
     */
    public function noteAccepted(Document $invoice, Document $note): void
    {
        $voided = $note->type === DocumentType::CreditNote && $note->reason_code === CreditNoteConcept::Void->value;
        $wasVoided = $invoice->balance_status === BalanceStatus::Voided;
        $balance = $this->of($invoice, null, $this->lockedNotes($invoice));
        $status = match (true) {
            $voided || $invoice->balance_status === BalanceStatus::Voided => BalanceStatus::Voided,
            ! BigDecimal::of($balance['credited'])->isPositive() => BalanceStatus::Open,
            BigDecimal::of($balance['balance'])->isLessThan(self::ONE_PESO) => BalanceStatus::Credited,
            default => BalanceStatus::PartiallyCredited,
        };

        $invoice->fill(['balance_status' => $status])->save();
        $this->receivables->refresh($invoice);

        DocumentEvent::create([
            'document_id' => $invoice->getKey(),
            'type' => DocumentEventType::NoteAccepted,
            'payload' => [
                'note_id' => $note->getKey(),
                'note_type' => $note->type->value,
                'number' => $note->full_number,
                'amount' => (string) $note->payable_amount,
                'voided' => $voided,
                'balance_status' => $status->value,
            ],
            'occurred_at' => Carbon::now(),
        ]);

        if ($status === BalanceStatus::Voided && ! $wasVoided) {
            $this->outbox->record($invoice->company_id, 'document', $invoice->id, BillingEvents::INVOICE_VOIDED, [
                'document_id' => $invoice->getKey(),
                'number' => $invoice->full_number,
                'note_id' => $note->getKey(),
                'note_number' => $note->full_number,
            ]);
        }
    }

    /**
     * @return iterable<Document>
     */
    public function issuedNotes(Document $invoice): iterable
    {
        return Document::query()
            ->where('related_document_id', $invoice->getKey())
            ->where('status', DocumentStatus::Issued)
            ->orderBy('issued_at')
            ->get();
    }

    /**
     * The issued notes of an invoice the caller holds locked, read with a locking read, which sees
     * the latest committed rows. A plain read inside the transaction would see its snapshot, taken at
     * its first read, often before the invoice lock was granted: a note another transaction issued or
     * accepted meanwhile would be missed, and two simultaneous credit notes could both take what is
     * left. A deadlock with a transaction issuing another note of the same invoice is retried by the
     * transaction of the caller, except in a request with an Idempotency-Key.
     *
     * @return iterable<Document>
     */
    private function lockedNotes(Document $invoice): iterable
    {
        return Document::query()
            ->where('related_document_id', $invoice->getKey())
            ->where('status', DocumentStatus::Issued)
            ->orderBy('issued_at')
            ->sharedLock()
            ->get();
    }
}
