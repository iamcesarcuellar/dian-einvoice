<?php

namespace App\Modules\Billing\Services;

use App\Modules\Billing\Enums\NumberingType;
use App\Modules\Billing\Models\Document;
use App\Modules\Payments\Ports\RecordedReceipts;

/**
 * Finds the numbers a numbering cannot give, because a document of the company with its type already has them, or a payment
 * receipt when it numbers receipts. What no two of them share is the full number, the prefix and the number together, so the
 * prefix counts only for what it makes: with the prefix A1, 23 is used once a document has A123, which can be the 123 of the
 * prefix A. The receipts belong to Payments, which answers through its port.
 */
final class UsedNumbers
{
    /** How many numbers each query looks up. */
    private const int BATCH = 1000;

    public function __construct(private readonly RecordedReceipts $receipts) {}

    /**
     * The first number, from one to the last of the range, that is unused with this type and prefix; null when none is. The
     * numbering, when it exists, never gives a receipt a number again either, not even after its prefix changes.
     */
    public function firstUnused(NumberingType $type, string $prefix, int $number, int $last, ?string $numberingId = null): ?int
    {
        for ($from = $number; $from <= $last; $from += self::BATCH) {
            $numbers = range($from, min($from + self::BATCH - 1, $last));
            $fullNumbers = array_combine($numbers, array_map(fn (int $number): string => $prefix.$number, $numbers));
            $unused = array_diff($fullNumbers, $this->used($type, array_values($fullNumbers)));

            if ($type === NumberingType::Payment && $numberingId !== null) {
                $unused = array_diff_key($unused, array_flip($this->receipts->givenBy($numberingId, $numbers)));
            }

            if ($unused !== []) {
                return array_key_first($unused);
            }
        }

        return null;
    }

    /**
     * What a message calls a used number: the full number or, when the numbering gave it to a receipt with an earlier
     * prefix, so nothing has that full number, the number alone.
     */
    public function name(NumberingType $type, string $prefix, int $number): string
    {
        return $this->used($type, [$prefix.$number]) === [] ? (string) $number : $prefix.$number;
    }

    /**
     * The full numbers, of those given, that a document of the type has, or a receipt.
     *
     * @param  list<string>  $fullNumbers
     * @return array<string>
     */
    private function used(NumberingType $type, array $fullNumbers): array
    {
        return $type === NumberingType::Payment
            ? $this->receipts->withFullNumber($fullNumbers)
            : array_filter(Document::query()->where('type', $type->value)->whereIn('full_number', $fullNumbers)->pluck('full_number')->all(), is_string(...));
    }
}
