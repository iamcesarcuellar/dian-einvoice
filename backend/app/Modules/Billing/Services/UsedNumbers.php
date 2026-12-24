<?php

namespace App\Modules\Billing\Services;

use App\Modules\Billing\Enums\NumberingType;
use App\Modules\Billing\Models\Document;

/**
 * Finds the numbers a numbering cannot give, because a document of the company with its type already has them. What no two
 * documents share is the full number, the prefix and the number together, so the prefix counts only for what it makes: with
 * the prefix A1, 23 is used once a document has A123, which can be the 123 of the prefix A.
 */
final class UsedNumbers
{
    /** How many numbers each query looks up. */
    private const int BATCH = 1000;

    /** The first number, from one to the last of the range, that is unused with this type and prefix; null when none is. */
    public function firstUnused(NumberingType $type, string $prefix, int $number, int $last): ?int
    {
        for ($from = $number; $from <= $last; $from += self::BATCH) {
            $numbers = range($from, min($from + self::BATCH - 1, $last));
            $fullNumbers = array_combine($numbers, array_map(fn (int $number): string => $prefix.$number, $numbers));
            $unused = array_diff($fullNumbers, $this->used($type, array_values($fullNumbers)));

            if ($unused !== []) {
                return array_key_first($unused);
            }
        }

        return null;
    }

    /**
     * The full numbers, of those given, that a document of the type has.
     *
     * @param  list<string>  $fullNumbers
     * @return array<string>
     */
    private function used(NumberingType $type, array $fullNumbers): array
    {
        return array_filter(Document::query()->where('type', $type->value)->whereIn('full_number', $fullNumbers)->pluck('full_number')->all(), is_string(...));
    }
}
