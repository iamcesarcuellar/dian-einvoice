<?php

namespace App\Modules\Billing\Services;

use App\Modules\Billing\Domain\AmountLimit;
use App\Modules\Billing\Domain\Calculation;
use App\Modules\Billing\Domain\DocumentCalculator;
use App\Modules\Billing\Domain\LineInput;
use App\Modules\Billing\Domain\WithholdingInput;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Models\DocumentLine;
use App\Modules\Billing\Models\DocumentWithholding;
use App\Modules\Catalog\Models\Item;
use App\Modules\Catalog\Models\Tax;
use App\Modules\Catalog\Models\Withholding;
use App\Modules\Delivery\Support\ColombianFormat;
use App\Modules\Reference\Enums\TaxType;
use App\Modules\Reference\Enums\UnitOfMeasure;
use App\Modules\Reference\Enums\WithholdingBase;
use App\Modules\Reference\Enums\WithholdingType;
use Brick\Math\BigDecimal;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Validation\ValidationException;

/**
 * Turns draft input into the copies a document keeps, runs the calculator over them and writes
 * the results. Line copies carry the document_lines columns; withholding copies carry the
 * document_withholdings columns.
 *
 * @phpstan-type DraftLine array{item_id?: string|null, code?: string|null, description?: string|null, unit_code?: string|null, quantity?: string|int|null, unit_price?: string|int|null, discount_rate?: string|int|null, tax_id?: string|null}
 * @phpstan-type LineCopy array{position: int, item_id: string|null, code: string|null, description: string|null, standard_scheme: string|null, standard_code: string|null, unit_code: string|null, quantity: string, unit_price: string, discount_rate: string, tax_id: string|null, tax_code: string|null, tax_name: string|null, tax_rate: string|null}
 * @phpstan-type WithholdingCopy array{position: int, withholding_id: string|null, dian_code: string, name: string, rate: string}
 */
final class DocumentPricing
{
    /** Fields of a line copy, before amounts. */
    private const array LINE_FIELDS = [
        'position',
        'item_id',
        'code',
        'description',
        'standard_scheme',
        'standard_code',
        'unit_code',
        'quantity',
        'unit_price',
        'discount_rate',
        'tax_id',
        'tax_code',
        'tax_name',
        'tax_rate',
    ];

    /** Fields of a withholding copy, before amounts. */
    private const array WITHHOLDING_FIELDS = ['position', 'withholding_id', 'dian_code', 'name', 'rate'];

    public function __construct(private readonly DocumentCalculator $calculator) {}

    /**
     * Copies the item and tax data of the current company into each line. A field left out falls
     * back to the item; an explicit null tax_id means excluded (no tax). For a note, $invoice is the
     * invoice it corrects: a tax the invoice carried keeps the rate frozen on the invoice, not the
     * current one.
     *
     * @param  array<DraftLine>  $lines  Validated input lines.
     * @return list<LineCopy>
     */
    public function resolveLines(array $lines, ?Document $invoice = null): array
    {
        $lines = array_values($lines);
        $items = Item::query()->with('tax')->whereKey(array_filter(array_column($lines, 'item_id')))->get()->keyBy('id');
        $taxes = Tax::query()->whereKey(array_filter(array_column($lines, 'tax_id')))->get()->keyBy('id');
        $frozen = $invoice === null ? [] : $this->frozenTaxes($invoice);

        $resolved = [];

        foreach ($lines as $index => $line) {
            $item = isset($line['item_id']) ? $items->get($line['item_id']) : null;
            $tax = array_key_exists('tax_id', $line)
                ? ($line['tax_id'] === null ? null : $taxes->get($line['tax_id']))
                : $item?->tax;
            $copy = $tax === null ? null : ($frozen[$tax->id] ?? null);

            $resolved[] = [
                'position' => $index + 1,
                'item_id' => $item?->id,
                'code' => $line['code'] ?? $item?->code,
                'description' => $line['description'] ?? $item?->name,
                // The product standard always comes from the item; free lines have none.
                'standard_scheme' => $item?->standard_scheme,
                'standard_code' => $item?->standard_code,
                'unit_code' => $line['unit_code'] ?? $item?->unit_code->value ?? UnitOfMeasure::Unit->value,
                'quantity' => (string) ($line['quantity'] ?? '0'),
                'unit_price' => (string) ($line['unit_price'] ?? $item->unit_price ?? '0'),
                'discount_rate' => (string) ($line['discount_rate'] ?? '0'),
                'tax_id' => $tax?->id,
                'tax_code' => $copy['tax_code'] ?? $tax?->dian_code->value,
                'tax_name' => $copy['tax_name'] ?? $tax?->name,
                'tax_rate' => $copy['tax_rate'] ?? $tax?->rate,
            ];
        }

        return $resolved;
    }

    /**
     * The taxes of an issued invoice as its lines froze them, by tax id.
     *
     * @return array<string, array{tax_code: string, tax_name: string, tax_rate: string}>
     */
    public function frozenTaxes(Document $invoice): array
    {
        $copies = [];

        foreach ($invoice->lines()->whereNotNull('tax_id')->get(['tax_id', 'tax_code', 'tax_name', 'tax_rate']) as $line) {
            /** @var DocumentLine $line */
            $copies[(string) $line->tax_id] ??= [
                'tax_code' => (string) $line->tax_code,
                'tax_name' => (string) $line->tax_name,
                'tax_rate' => (string) $line->tax_rate,
            ];
        }

        return $copies;
    }

    /**
     * The withholdings of an issued invoice as it froze them, by withholding id.
     *
     * @return array<string, array{dian_code: string, name: string, rate: string}>
     */
    public function frozenWithholdings(Document $invoice): array
    {
        $copies = [];

        foreach ($invoice->withholdings()->whereNotNull('withholding_id')->get(['withholding_id', 'dian_code', 'name', 'rate']) as $withholding) {
            /** @var DocumentWithholding $withholding */
            $copies[(string) $withholding->withholding_id] ??= [
                'dian_code' => (string) $withholding->dian_code,
                'name' => (string) $withholding->name,
                'rate' => (string) $withholding->rate,
            ];
        }

        return $copies;
    }

    /**
     * Copies the withholdings of the current company, in the order given. For a note, a withholding
     * its invoice carried keeps the rate frozen on the invoice.
     *
     * @param  array<string>  $ids
     * @return list<WithholdingCopy>
     */
    public function resolveWithholdings(array $ids, ?Document $invoice = null): array
    {
        $withholdings = Withholding::query()->whereKey($ids)->get()->keyBy('id');
        $frozen = $invoice === null ? [] : $this->frozenWithholdings($invoice);
        $resolved = [];

        foreach (array_values($ids) as $id) {
            $withholding = $withholdings->get($id);
            $copy = $frozen[(string) $id] ?? null;

            if ($withholding !== null) {
                $resolved[] = [
                    'position' => count($resolved) + 1,
                    'withholding_id' => $withholding->id,
                    'dian_code' => $copy['dian_code'] ?? $withholding->dian_code->value,
                    'name' => $copy['name'] ?? $withholding->name,
                    'rate' => $copy['rate'] ?? $withholding->rate,
                ];
            }
        }

        return $resolved;
    }

    /**
     * The line copies already stored on the document.
     *
     * @return list<LineCopy>
     */
    public function storedLines(Document $document): array
    {
        return $this->lineCopies($document->lines()->get());
    }

    /**
     * The withholding copies already stored on the document.
     *
     * @return list<WithholdingCopy>
     */
    public function storedWithholdings(Document $document): array
    {
        return array_values($document->withholdings()->get()
            ->map(fn (DocumentWithholding $withholding): array => $withholding->only(self::WITHHOLDING_FIELDS))
            ->all());
    }

    /**
     * The line and withholding copies of a draft whose row is locked, or null when they are out of
     * date: a change of them ended after this transaction first read something without a lock, as
     * that of an Idempotency-Key does before it waits for the draft. From then on, every plain read
     * gives it the data from before that change.
     *
     * A change of any copy writes all the lines again, with new ids. So the lines read are locked by
     * their ids: if they are all still there, no copy has changed. A locking read by document would
     * also lock the index gap next to them, where the lines of the next draft go. The request that
     * creates it already holds the numbering that the issue of an invoice locks after this, and each
     * would wait for the other.
     *
     * @return array{list<LineCopy>, list<WithholdingCopy>}|null
     */
    public function currentCopies(Document $document): ?array
    {
        $lines = $document->lines()->get();
        // By the primary key, whatever the optimizer prefers: another index has gaps to lock too. A draft
        // read without lines has no ids to look for, and its issue ends here or is refused.
        $current = $lines->isEmpty()
            ? $document->lines()->lockForUpdate()->count()
            : DocumentLine::query()->forceIndex('PRIMARY')->whereKey($lines->modelKeys())->lockForUpdate()->count();

        return $current === $lines->count() ? [$this->lineCopies($lines), $this->storedWithholdings($document)] : null;
    }

    /**
     * @param  Collection<int, DocumentLine>  $lines
     * @return list<LineCopy>
     */
    private function lineCopies(Collection $lines): array
    {
        return array_values($lines->map(fn (DocumentLine $line): array => $line->only(self::LINE_FIELDS))->all());
    }

    /**
     * Calculates the document its copies make. The preview, a new draft, a change of a draft and an
     * issue all go through here, so none returns or stores an amount that does not fit: it is
     * refused with 422.
     *
     * @param  list<LineCopy>  $lines
     * @param  list<WithholdingCopy>  $withholdings
     */
    public function calculate(array $lines, array $withholdings): Calculation
    {
        $calculation = $this->calculator->calculate(
            array_map(fn (array $line): LineInput => new LineInput(
                quantity: (string) $line['quantity'],
                unitPrice: (string) $line['unit_price'],
                discountRate: (string) $line['discount_rate'],
                taxCode: $line['tax_code'],
                taxRate: $line['tax_rate'] === null ? null : (string) $line['tax_rate'],
            ), $lines),
            array_map(fn (array $withholding): WithholdingInput => new WithholdingInput(
                rate: (string) $withholding['rate'],
                onTax: WithholdingType::from($withholding['dian_code'])->base() === WithholdingBase::Tax,
            ), $withholdings),
        );

        $this->assertFits($calculation);

        return $calculation;
    }

    /**
     * Checks every amount a document stores or returns against the largest one (AmountLimit). Each
     * line that does not fit gets its error on its quantity: without one the line is worth nothing,
     * while the price may come from the item. When every line fits, the first total that does not
     * gets its error on lines.
     *
     * The amounts are checked in groups, each named by its first one, which no other in the group
     * exceeds: a discount, a tax and a withholding are at most 100 %, and the net to receive, the
     * total less the withholdings, is never further from zero than the larger of the two.
     */
    private function assertFits(Calculation $calculation): void
    {
        $errors = [];

        foreach ($calculation->lines as $index => $line) {
            $problem = $this->tooLarge('line', [$line->baseAmount, $line->discountAmount, $line->lineExtensionAmount, $line->taxAmount]);

            if ($problem !== null) {
                $errors["lines.{$index}.quantity"] = [$problem];
            }
        }

        if ($errors === []) {
            $totals = $calculation->totals;
            $taxes = $calculation->taxes;
            $withholdings = $calculation->withholdings;

            $problem = $this->tooLarge('subtotal', [$totals->subtotalAmount, $totals->discountTotal, $totals->lineExtensionAmount, $totals->taxExclusiveAmount, ...array_column($taxes, 'taxableAmount')])
                ?? $this->tooLarge('total', [$totals->payableAmount, $totals->taxInclusiveAmount, $totals->taxTotal, ...array_column($taxes, 'taxAmount'), ...array_column($withholdings, 'baseAmount')])
                ?? $this->tooLarge('withholdings', [$totals->withholdingTotal, ...array_column($withholdings, 'amount'), $totals->amountDue]);

            if ($problem !== null) {
                $errors['lines'] = [$problem];
            }
        }

        if ($errors !== []) {
            throw ValidationException::withMessages($errors);
        }
    }

    /**
     * What to say of the first of some amounts that does not fit, or null when they all do.
     *
     * @param  list<BigDecimal>  $amounts
     */
    private function tooLarge(string $name, array $amounts): ?string
    {
        foreach ($amounts as $amount) {
            if (! AmountLimit::fits($amount)) {
                return __("billing::errors.amount_exceeds.{$name}", [
                    'amount' => ColombianFormat::money((string) $amount),
                    'limit' => ColombianFormat::money(AmountLimit::LARGEST),
                ]);
            }
        }

        return null;
    }

    /**
     * Replaces the lines, tax subtotals and withholdings of the document and writes its totals.
     *
     * @param  list<LineCopy>  $lines
     * @param  list<WithholdingCopy>  $withholdings
     */
    public function apply(Document $document, array $lines, array $withholdings): Calculation
    {
        return $this->write($document, $lines, $withholdings, true);
    }

    /**
     * Writes the lines, tax subtotals and withholdings of a document just created, and its totals.
     * It has none yet, so nothing is deleted first. A delete that finds no rows still locks the
     * index gap where they would go. Two documents created at the same time then each wait for the
     * other's gap to insert their own: a deadlock, which the database ends by failing one of them.
     *
     * @param  list<LineCopy>  $lines
     * @param  list<WithholdingCopy>  $withholdings
     */
    public function applyToNew(Document $document, array $lines, array $withholdings): Calculation
    {
        return $this->write($document, $lines, $withholdings, false);
    }

    /**
     * Writes the copies one table at a time. To replace them, it deletes a table's rows just before
     * it writes that table's new ones. A delete keeps the index gaps around the document's rows
     * locked until the commit. Deleting from every table first would hold those locks while the
     * change waits in another table, and two changes of neighboring drafts could each wait for the
     * other.
     *
     * @param  list<LineCopy>  $lines
     * @param  list<WithholdingCopy>  $withholdings
     */
    private function write(Document $document, array $lines, array $withholdings, bool $replace): Calculation
    {
        $calculation = $this->calculate($lines, $withholdings);

        if ($replace) {
            $document->lines()->delete();
        }

        foreach ($lines as $index => $line) {
            $result = $calculation->lines[$index];

            $document->lines()->create([
                ...$line,
                'discount_amount' => (string) $result->discountAmount,
                'line_extension_amount' => (string) $result->lineExtensionAmount,
                'tax_amount' => (string) $result->taxAmount,
            ]);
        }

        if ($replace) {
            $document->taxes()->delete();
        }

        foreach ($calculation->taxes as $tax) {
            $document->taxes()->create([
                'dian_code' => $tax->code,
                'name' => TaxType::from($tax->code)->label(),
                'rate' => (string) $tax->rate,
                'taxable_amount' => (string) $tax->taxableAmount,
                'tax_amount' => (string) $tax->taxAmount,
            ]);
        }

        if ($replace) {
            $document->withholdings()->delete();
        }

        foreach ($withholdings as $index => $withholding) {
            $result = $calculation->withholdings[$index];

            $document->withholdings()->create([
                ...$withholding,
                'base_amount' => (string) $result->baseAmount,
                'amount' => (string) $result->amount,
            ]);
        }

        $document->fill($calculation->totals->toArray())->save();

        return $calculation;
    }
}
