<?php

namespace App\Modules\Payments\Services;

use App\Modules\Payments\Models\Payment;
use App\Modules\Payments\Ports\RecordedReceipts;

/** The receipts of the current company's payments, voided ones included, for the numbering that gives their numbers. */
final class PaymentReceipts implements RecordedReceipts
{
    public function numberedBy(string $numberingId): bool
    {
        return Payment::query()->where('number_template_id', $numberingId)->exists();
    }

    public function withFullNumber(array $fullNumbers): array
    {
        return array_filter(Payment::query()->whereIn('full_number', $fullNumbers)->pluck('full_number')->all(), is_string(...));
    }

    public function givenBy(string $numberingId, array $numbers): array
    {
        return array_filter(Payment::query()->where('number_template_id', $numberingId)->whereIn('number', $numbers)->pluck('number')->all(), is_int(...));
    }
}
