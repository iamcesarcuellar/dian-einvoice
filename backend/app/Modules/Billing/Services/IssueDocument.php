<?php

namespace App\Modules\Billing\Services;

use App\Modules\Billing\Enums\BalanceStatus;
use App\Modules\Billing\Enums\DocumentEventType;
use App\Modules\Billing\Enums\DocumentStatus;
use App\Modules\Billing\Enums\DocumentType;
use App\Modules\Billing\Enums\ElectronicStatus;
use App\Modules\Billing\Enums\InvoicePaymentStatus;
use App\Modules\Billing\Enums\NumberingStatus;
use App\Modules\Billing\Enums\NumberingType;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Models\DocumentEvent;
use App\Modules\Billing\Models\NumberTemplate;
use App\Modules\Catalog\Models\Tax;
use App\Modules\Catalog\Models\Withholding;
use App\Modules\Dian\Models\DianSetting;
use App\Modules\Dian\Models\SigningCertificate;
use App\Modules\Dian\Pipeline\ChainEvents;
use App\Modules\Dian\Services\DocumentStamp;
use App\Modules\Dian\Services\IssueRequirements;
use App\Modules\Identity\Models\User;
use App\Modules\Identity\Tenancy\CurrentCompany;
use App\Modules\Reference\Enums\CreditNoteConcept;
use App\Modules\Reference\Enums\DebitNoteConcept;
use App\Modules\Reference\Enums\PaymentForm;
use App\Support\Observability\LogEvent;
use App\Support\Observability\Telemetry;
use App\Support\Outbox\Outbox;
use Brick\Math\BigDecimal;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use LogicException;
use PDOException;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;

/**
 * Issues a draft invoice, credit note or debit note in one database transaction. An invoice locks
 * its row and then its numbering's, so issues of one numbering queue for it. A note locks its
 * numbering, then the invoice it corrects, and only then its own row. The database locks the first
 * two in that order when a request drafts a note, and whoever records a note's acceptance or
 * resends it also locks the invoice before the note. So notes of one invoice wait in line, and one
 * that waits holds no note that another one reads.
 * The issue takes the next number, freezes the copies and stamps the CUFE of an invoice or the CUDE
 * of a note. The lock on the invoice makes the credit ceiling and the limit of its balance hold
 * between notes issued at the same time. Any failure rolls everything back, so a number is never
 * skipped or repeated. Another numbering can make the same full number, and the database lets only
 * one document have it: the other one gets 409.
 * The database can still end the transaction for a deadlock, as when another draft of the invoice
 * moves to the numbering of the credit note being issued. The issue itself ends it when the draft
 * changed while it waited, and what it had read is out of date (outdated). Either way it is retried:
 * this transaction runs again or, when that of an Idempotency-Key wraps it, the whole request does
 * (HandleIdempotency).
 * The same transaction records the issued event, which starts the electronic document chain:
 * generating and signing the XML, sending it to the DIAN (the local simulator) and recording the
 * answer all run in the queue.
 *
 * @phpstan-import-type LineCopy from DocumentPricing
 * @phpstan-import-type WithholdingCopy from DocumentPricing
 */
final class IssueDocument
{
    /** Attempts when the database reports a deadlock. */
    private const int ATTEMPTS = 5;

    /**
     * The index that keeps two documents of a company from having the same type, prefix and number.
     * The database checks it before the next one, so it is the one named when a document breaks both.
     */
    private const string NUMBER_INDEX = 'documents_number_unique';

    /**
     * The index that keeps two documents of a company from having the same type and full number, the
     * prefix and the number together: the prefix A1 and 23 make the full number of A and 123.
     */
    private const string FULL_NUMBER_INDEX = 'documents_full_number_unique';

    /** The index that keeps two documents from having the same CUFE or CUDE, on issue and when one is resent. */
    public const string STAMP_INDEX = 'documents_cufe_unique';

    /**
     * Length of the description of a correction, written by the user. It goes into cbc:Note of the
     * XML (5 to 5000 characters, CAD11 and DAD11), while DiscrepancyResponse/Description carries the
     * official name of the concept (CBF04, DBF04); 20 keeps it a real explanation.
     */
    private const int REASON_MIN = 20;

    private const int REASON_MAX = 5000;

    public function __construct(
        private readonly DocumentPricing $pricing,
        private readonly DocumentSnapshots $snapshots,
        private readonly CurrentCompany $currentCompany,
        private readonly Outbox $outbox,
        private readonly IssueRequirements $requirements,
        private readonly DocumentStamp $stamp,
        private readonly InvoiceBalance $balances,
    ) {}

    public function __invoke(string $documentId, ?User $actor = null): Document
    {
        $started = hrtime(true);
        [$numberingId, $invoiceId] = $this->lockedFirst($documentId);
        $document = DB::transaction(function () use ($documentId, $actor, $numberingId, $invoiceId): Document {
            // 1. A note: its numbering, and then the invoice it corrects. A draft refers to both, and the
            // database locks them in that order when it is created, and then its place next to the notes
            // of the invoice, which the checks below also lock.
            $template = $numberingId === null ? null : $this->lockNumbering($numberingId);
            $invoice = $invoiceId === null ? null : Document::query()->whereKey($invoiceId)->lockForUpdate()->first();

            // 2. The document. A second click waits for it, or for what a note locks before it, and then
            // finds it issued. From here on it is what this row says, not what was read before the locks.
            $document = Document::query()->whereKey($documentId)->lockForUpdate()->firstOrFail();

            if (! $document->isDraft()) {
                throw new ConflictHttpException(__("billing::errors.issued.{$document->type->value}"));
            }

            if ($document->isNote()) {
                $template = $this->currentNumbering($document, $template);
                $invoice = $this->corrected($invoice);
            }

            $document->load('contact.municipality.department');

            // The system sets the moment of issue: Colombian date and time with its offset, UTC instant.
            $now = Carbon::now();
            $local = $now->copy()->setTimezone(NumberTemplate::TIMEZONE);
            $today = $local->toDateString();

            $company = $this->currentCompany->company();
            $settings = DianSetting::current();
            // The draft's copies, as its last change left them.
            [$lines, $withholdings] = $this->pricing->currentCopies($document) ?? throw $this->outdated();

            $this->validate($document, $invoice, $lines, $withholdings, $today, $settings);

            // Totals are recalculated on the server from the line copies, which were just checked
            // against the current taxes and withholdings. Nothing is written yet.
            $totals = $this->pricing->calculate($lines, $withholdings)->totals;

            if (! $totals->payableAmount->isPositive()) {
                throw ValidationException::withMessages(['lines' => [__('billing::errors.zero_total')]]);
            }

            if ($invoice !== null) {
                $this->balances->assertCreditFits($document, $invoice, $totals->payableAmount);
            }

            // 3. The numbering. An invoice locks it only now, so the other issues of the range wait as
            // little as they can. From here on every write is serialized by these locks.
            $template = $this->numberingToUse($document, $document->isNote() ? $template : $this->currentNumbering($document));

            if ($invoice !== null) {
                $this->balances->assertReceivableFits($document, $invoice, $totals->amountDue);
            }

            $number = $template->next_number;
            $template->next_number = $number + 1;
            $template->save();

            // 4. The number, saved before the rest of the document, so the database refuses a repeated
            // one before the CUFE or CUDE made from it can repeat too, and the message speaks of the
            // number. A document that takes the same full number from another numbering at the same time
            // waits here for this one, before it writes any line.
            $prefix = $template->prefix ?? '';
            $this->saveUnrepeated($document->fill([
                'number_template_id' => $template->getKey(),
                'prefix' => $prefix,
                'number' => $number,
                'full_number' => $prefix.$number,
            ]));

            $this->pricing->apply($document, $lines, $withholdings);

            $document->fill([
                'status' => DocumentStatus::Issued,
                'issue_date' => $today,
                'issue_time' => $local->format('H:i:sP'),
                'issued_at' => $now,
                'company_snapshot' => $this->snapshots->company($company),
                // A note keeps the customer exactly as its invoice froze it.
                'customer_snapshot' => $invoice->customer_snapshot ?? $this->snapshots->customer($document->contact ?? throw new LogicException('validate() requires the customer.')),
                'numbering_snapshot' => $this->snapshots->numbering($template),
                'balance_status' => $document->isNote() ? null : BalanceStatus::Open,
                // An invoice owes its amount due until notes and payments change it.
                'paid_amount' => '0.00',
                'receivable_amount' => $document->isNote() ? null : (string) $document->amount_due,
                'payment_status' => $document->isNote() ? null : InvoicePaymentStatus::Unpaid,
                // The invoice a note corrects, as its XML and PDF reference it.
                'related_snapshot' => $invoice === null ? null : [
                    'id' => $invoice->getKey(),
                    'full_number' => $invoice->full_number,
                    'cufe' => $invoice->cufe,
                    'issue_date' => ($invoice->issue_date ?? throw new LogicException('An issued invoice has a date of issue.'))->toDateString(),
                    'issue_time' => $invoice->issue_time,
                    'payable_amount' => (string) $invoice->payable_amount,
                ],
                // The chain starts: first run, no attempt yet.
                'electronic_status' => ElectronicStatus::Pending,
                'electronic_status_at' => $now,
                'electronic_run' => 1,
                'electronic_attempt' => 0,
            ]);

            // 5. CUFE or CUDE, software security code, QR URL and environment, from what was just frozen.
            $this->saveUnrepeated($document->fill($this->stamp->stamp($document, $document->isNote() ? null : $template, $settings)));

            DocumentEvent::create([
                'document_id' => $document->id,
                'type' => DocumentEventType::Issued,
                'payload' => [
                    'number' => $number,
                    'full_number' => $document->full_number,
                    'cufe' => $document->cufe,
                    'related_number' => $invoice?->full_number,
                ],
                'occurred_at' => $now,
                'actor_id' => $actor?->getKey(),
            ]);

            $this->outbox->record($document->company_id, 'document', $document->id, ChainEvents::issued($document->type), [
                'document_id' => $document->id,
                'run' => 1,
                'type' => $document->type->value,
                'full_number' => $document->full_number,
                'cufe' => $document->cufe,
                'issue_date' => $today,
                'contact_id' => $document->contact_id,
                'related_document_id' => $document->related_document_id,
                'reason_code' => $document->reason_code,
                'payable_amount' => $document->payable_amount,
                'amount_due' => $document->amount_due,
                'currency' => $document->currency,
            ]);

            return $document;
        }, self::ATTEMPTS);

        // After the commit: the document is issued, and its chain starts from the outbox. With an
        // Idempotency-Key, that is the commit of the request. A deadlock can still end it first, and the
        // request runs again: a metric counts these lines, so only the issue that stays writes one.
        $noun = $document->type->noun();
        $duration = Telemetry::since($started);
        DB::afterCommit(fn () => Telemetry::record(
            LogEvent::DocumentIssued,
            sprintf('%s %s was issued.', preg_match('/^[aeiou]/', $noun) === 1 ? 'An' : 'A', $noun),
            outcome: 'success',
            durationMs: $duration,
            documentId: $document->id,
            detail: ['document_type' => $document->type->value],
        ));

        return $document;
    }

    /**
     * The error that ends an attempt whose draft changed while it waited, once it had read how the
     * draft was before. MySQL gives a transaction the current rows when it locks them, and those of
     * its first plain read when it does not: the document issued, and its response, could mix the
     * two. This is a serialization failure, the error of a transaction that cannot be put in order
     * with another one. It is retried like a deadlock, and the next attempt reads everything anew.
     */
    private function outdated(): PDOException
    {
        return new PDOException('The draft changed while its issue waited for it.', 40001);
    }

    /**
     * Saves the document with its number, and then with its CUFE or CUDE, which no other document can
     * have.
     *
     * A numbering can still point at a used number, which a document of its own prefix or of another
     * one has. NumberTemplateRequest checks only the next number a request sets: one saved before
     * that check can point at one, and so can one that came to it as it issued. The document gets
     * 409, and is issued once the numbering's next number is corrected.
     *
     * A CUDE takes the number of the note, its second, its values and its customer, but not its
     * type, and a numbering of credit notes can share its prefix with one of debit notes. So two
     * notes issued in the same second can have the same one: the second note gets 409, and issued
     * again it takes another second.
     */
    private function saveUnrepeated(Document $document): void
    {
        try {
            $document->save();
        } catch (UniqueConstraintViolationException $exception) {
            throw new ConflictHttpException(match ($exception->index) {
                self::NUMBER_INDEX => __('billing::errors.numbering.used_number', ['number' => $document->full_number]),
                self::FULL_NUMBER_INDEX => __('billing::errors.numbering.used_by_another', ['number' => $document->full_number]),
                self::STAMP_INDEX => __('billing::errors.repeated_stamp', ['number' => $document->full_number]),
                default => throw $exception,
            }, $exception);
        }
    }

    /**
     * @param  list<LineCopy>  $lines
     * @param  list<WithholdingCopy>  $withholdings
     */
    private function validate(Document $document, ?Document $invoice, array $lines, array $withholdings, string $today, DianSetting $settings): void
    {
        /** @var array<string, list<string>> $errors */
        $errors = [];

        if ($document->contact === null) {
            $errors['contact_id'][] = __('billing::errors.choose_customer');
        } elseif (! $document->isNote() && ! $document->contact->is_active) {
            $errors['contact_id'][] = __('billing::errors.inactive_customer');
        }

        if ($lines === []) {
            $errors['lines'][] = __('billing::errors.no_lines');
        }

        foreach ($lines as $index => $line) {
            if (blank($line['description'])) {
                $errors["lines.{$index}.description"][] = __('billing::errors.describe_line');
            }

            if (! BigDecimal::of($line['quantity'])->isPositive()) {
                $errors["lines.{$index}.quantity"][] = __('billing::errors.quantity');
            }

            if (BigDecimal::of($line['unit_price'])->isNegative()) {
                $errors["lines.{$index}.unit_price"][] = __('billing::errors.unit_price');
            }
        }

        if ($document->payment_form === null) {
            $errors['payment_form'][] = __('billing::errors.payment_form');
        }

        if ($document->payment_means_code === null) {
            $errors['payment_means_code'][] = __('billing::errors.payment_means');
        }

        // A note takes the payment terms of its invoice as they are.
        if (! $document->isNote() && $document->payment_form === PaymentForm::Credit) {
            if ($document->due_date === null) {
                $errors['due_date'][] = __('billing::errors.due_date_required');
            } elseif ($document->due_date->toDateString() < $today) {
                $errors['due_date'][] = __('billing::errors.due_date_past');
            }
        }

        if ($invoice !== null) {
            $errors = array_merge($errors, $this->noteProblems($document, $invoice));
        }

        $errors = array_merge(
            $errors,
            $this->staleRates($lines, $withholdings, $invoice),
            $this->requirements->missing(
                $this->currentCompany->company(),
                $settings,
                SigningCertificate::current(),
                // Only invoices need a resolution, its date and a technical key.
                $document->isNote() ? null : $this->numbering($document),
                $document->contact,
            ),
        );

        if ($errors !== []) {
            throw ValidationException::withMessages($errors);
        }
    }

    /**
     * A note corrects an invoice the local simulator accepted and nobody voided, with a concept of
     * its own type and a description of 20 to 5000 characters.
     *
     * @return array<string, list<string>>
     */
    private function noteProblems(Document $note, Document $invoice): array
    {
        /** @var array<string, list<string>> $errors */
        $errors = [];

        if ($invoice->electronic_status !== ElectronicStatus::Accepted) {
            $errors['related_document_id'][] = __('billing::errors.invoice_not_accepted', ['number' => $invoice->full_number]);
        } elseif ($invoice->balance_status === BalanceStatus::Voided) {
            $errors['related_document_id'][] = __('billing::errors.invoice_voided', ['number' => $invoice->full_number]);
        }

        $concepts = $note->type === DocumentType::CreditNote ? CreditNoteConcept::class : DebitNoteConcept::class;

        if (blank($note->reason_code) || $concepts::tryFrom((string) $note->reason_code) === null) {
            $errors['reason_code'][] = __("billing::errors.choose_concept.{$note->type->value}");
        }

        $length = mb_strlen(trim((string) $note->reason_text));

        if ($length < self::REASON_MIN || $length > self::REASON_MAX) {
            $errors['reason_text'][] = __('billing::errors.describe_correction', ['min' => self::REASON_MIN, 'max' => self::REASON_MAX]);
        }

        return $errors;
    }

    /** The invoice a note corrects, already locked, which must be an issued one. */
    private function corrected(?Document $invoice): Document
    {
        if ($invoice === null || $invoice->type !== DocumentType::Invoice || $invoice->isDraft()) {
            throw ValidationException::withMessages(['related_document_id' => [__('billing::errors.choose_invoice')]]);
        }

        return $invoice;
    }

    /**
     * Taxes and withholdings copied into the draft that are no longer active, or whose rate
     * changed since the draft was saved. The draft is never recalculated in silence: the user
     * reviews it, and saving it again takes the current rates. A note keeps the rates frozen on its
     * invoice: a copy equal to the one of the invoice is never stale.
     *
     * @param  list<LineCopy>  $lines
     * @param  list<WithholdingCopy>  $withholdings
     * @return array<string, list<string>>
     */
    private function staleRates(array $lines, array $withholdings, ?Document $invoice = null): array
    {
        /** @var array<string, list<string>> $errors */
        $errors = [];
        $taxes = Tax::query()->whereKey(array_filter(array_column($lines, 'tax_id')))->get()->keyBy('id');
        $frozenTaxes = $invoice === null ? [] : $this->pricing->frozenTaxes($invoice);
        $frozenWithholdings = $invoice === null ? [] : $this->pricing->frozenWithholdings($invoice);

        foreach ($lines as $index => $line) {
            if ($line['tax_id'] === null) {
                continue;
            }

            $copy = $frozenTaxes[(string) $line['tax_id']] ?? null;

            if ($copy !== null && $copy['tax_code'] === (string) $line['tax_code'] && BigDecimal::of($copy['tax_rate'])->isEqualTo((string) $line['tax_rate'])) {
                continue;
            }

            $problem = $this->rateProblem($taxes->get($line['tax_id']), (string) $line['tax_name'], (string) $line['tax_code'], (string) $line['tax_rate']);

            if ($problem !== null) {
                $errors["lines.{$index}.tax_id"][] = $problem;
            }
        }

        $current = Withholding::query()->whereKey(array_filter(array_column($withholdings, 'withholding_id')))->get()->keyBy('id');

        foreach ($withholdings as $index => $withholding) {
            if ($withholding['withholding_id'] === null) {
                continue;
            }

            $copy = $frozenWithholdings[(string) $withholding['withholding_id']] ?? null;

            if ($copy !== null && $copy['dian_code'] === (string) $withholding['dian_code'] && BigDecimal::of($copy['rate'])->isEqualTo((string) $withholding['rate'])) {
                continue;
            }

            $problem = $this->rateProblem($current->get($withholding['withholding_id']), (string) $withholding['name'], (string) $withholding['dian_code'], (string) $withholding['rate']);

            if ($problem !== null) {
                $errors["withholdings.{$index}"][] = $problem;
            }
        }

        return $errors;
    }

    private function rateProblem(Tax|Withholding|null $rate, string $name, string $code, string $copiedRate): ?string
    {
        if ($rate === null || ! $rate->is_active) {
            return __('billing::errors.rate_inactive', ['name' => $name]);
        }

        if ($rate->dian_code->value !== $code || ! BigDecimal::of($rate->rate)->isEqualTo($copiedRate)) {
            return __('billing::errors.rate_changed', [
                'name' => $name,
                'from' => (string) BigDecimal::of($copiedRate)->strippedOfTrailingZeros(),
                'to' => (string) BigDecimal::of($rate->rate)->strippedOfTrailingZeros(),
            ]);
        }

        return null;
    }

    /** The numbering the draft will take, read without a lock to check its technical key. */
    private function numbering(Document $document): ?NumberTemplate
    {
        $id = $this->numberingId($document);

        return $id === null ? null : NumberTemplate::query()->find($id);
    }

    private function numberingId(Document $document): ?string
    {
        return $document->number_template_id ?? NumberTemplate::query()
            ->where('document_type', $document->type)
            ->where('is_default', true)
            ->first(['id'])?->id;
    }

    /**
     * What a note locks before its own row: its numbering and the invoice it corrects, by their ids.
     * Both are null for an invoice, which locks nothing before its row.
     *
     * They are read before the transaction starts, and without a lock. Inside it, this would be its
     * first plain read, and MySQL shows a transaction the data as it was at that moment: an issue
     * would then check what it read before it had to wait. The invoice of a note never changes, and
     * its numbering is compared with the one of the locked row (currentNumbering), in every attempt.
     *
     * @return array{string|null, string|null}
     */
    private function lockedFirst(string $documentId): array
    {
        $document = Document::query()->find($documentId, ['id', 'type', 'number_template_id', 'related_document_id']);

        return $document?->isNote() === true ? [$this->numberingId($document), $document->related_document_id] : [null, null];
    }

    /** A numbering, locked until the transaction ends. */
    private function lockNumbering(string $id): ?NumberTemplate
    {
        return NumberTemplate::query()->whereKey($id)->lockForUpdate()->first();
    }

    /**
     * The numbering that the locked document takes, locked until the transaction ends. A note comes
     * with the one it locked before its row. A change of the draft can have given it another one
     * meanwhile: then that one is locked now, and the other gives no number.
     */
    private function currentNumbering(Document $document, ?NumberTemplate $locked = null): ?NumberTemplate
    {
        $id = $this->numberingId($document);

        return match (true) {
            $id === null => null,
            $id === $locked?->id => $locked,
            default => $this->lockNumbering($id),
        };
    }

    /** The numbering, already locked, once the document can take its next number. */
    private function numberingToUse(Document $document, ?NumberTemplate $template): NumberTemplate
    {
        $type = $document->type->value;

        if ($template === null) {
            throw ValidationException::withMessages(['number_template_id' => [__("billing::errors.numbering.choose.{$type}")]]);
        }

        $name = trim(__('billing::errors.numbering.range', ['prefix' => $template->prefix ?? '', 'from' => $template->from_number, 'to' => $template->to_number]));

        $problem = match (true) {
            $template->document_type !== NumberingType::forDocument($document->type) => __("billing::errors.numbering.wrong_type.{$type}"),
            ! $template->is_active => __('billing::errors.numbering.inactive', ['name' => $name]),
            default => match ($template->status()) {
                NumberingStatus::Exhausted => __('billing::errors.numbering.exhausted', ['name' => $name]),
                NumberingStatus::Expired => __('billing::errors.numbering.expired', ['name' => $name, 'date' => $template->valid_to?->format(__('formats.date')) ?? '']),
                NumberingStatus::Upcoming => __('billing::errors.numbering.upcoming', ['name' => $name, 'date' => $template->valid_from?->format(__('formats.date')) ?? '']),
                NumberingStatus::Active => null,
            },
        };

        if ($problem !== null) {
            throw ValidationException::withMessages(['number_template_id' => [$problem]]);
        }

        return $template;
    }
}
