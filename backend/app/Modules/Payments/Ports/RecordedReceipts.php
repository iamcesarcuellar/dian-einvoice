<?php

namespace App\Modules\Payments\Ports;

/**
 * What the receipt numbering needs from the payments already recorded: which numbers their receipts
 * have, so it gives none of them again, and whether a numbering can be deleted. Payments implements
 * it, and Billing asks. A voided payment keeps its receipt number.
 */
interface RecordedReceipts
{
    /** Whether any payment took its receipt number from the numbering. */
    public function numberedBy(string $numberingId): bool;

    /**
     * The full numbers, of those given, that a receipt of the company has.
     *
     * @param  list<string>  $fullNumbers
     * @return array<string>
     */
    public function withFullNumber(array $fullNumbers): array;

    /**
     * The largest number, up to the one given, that makes the full number of a receipt after this
     * prefix, whichever numbering gave it; null when none does.
     */
    public function lastNumber(string $prefix, int $upTo): ?int;

    /**
     * The numbers, of those given, that the numbering already gave, with its prefix or an earlier one.
     *
     * @param  list<int>  $numbers
     * @return array<int>
     */
    public function givenBy(string $numberingId, array $numbers): array;
}
