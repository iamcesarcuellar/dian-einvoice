<?php

namespace App\Modules\Billing\Ledger;

use App\Modules\Billing\Enums\NumberingStatus;
use App\Modules\Billing\Enums\NumberingType;
use App\Modules\Billing\Listeners\ProvisionReceiptNumbering;
use App\Modules\Billing\Models\NumberTemplate;
use App\Modules\Identity\Models\Company;
use App\Modules\Identity\Tenancy\CurrentCompany;
use App\Modules\Payments\Ports\ReceiptNumber;
use App\Modules\Payments\Ports\ReceiptNumbering;
use App\Modules\Payments\Ports\RecordedReceipts;
use Illuminate\Validation\ValidationException;

/**
 * The receipt numbering kept with the other numbering ranges: the default range of type payment,
 * locked and advanced inside the transaction of the payment, as invoices take theirs. A company
 * without a default one, such as one created before receipts existed, gets an RC range on its next
 * payment.
 */
final class BillingReceiptNumbering implements ReceiptNumbering
{
    public function __construct(
        private readonly CurrentCompany $currentCompany,
        private readonly RecordedReceipts $receipts,
    ) {}

    public function next(): ReceiptNumber
    {
        $template = $this->lock() ?? $this->provision();

        $problem = match (true) {
            ! $template->is_active => __('billing::errors.receipts.inactive'),
            $template->status() === NumberingStatus::Exhausted => __('billing::errors.receipts.exhausted'),
            $template->status() === NumberingStatus::Expired => __('billing::errors.receipts.expired'),
            $template->status() === NumberingStatus::Upcoming => __('billing::errors.receipts.upcoming'),
            default => null,
        };

        if ($problem !== null) {
            throw ValidationException::withMessages(['numbering' => [$problem]]);
        }

        $number = $template->next_number;
        $template->next_number = $number + 1;
        $template->save();

        return new ReceiptNumber($template->id, (string) ($template->prefix ?? ''), $number);
    }

    private function lock(): ?NumberTemplate
    {
        return NumberTemplate::query()
            ->where('document_type', NumberingType::Payment)
            ->where('is_default', true)
            ->lockForUpdate()
            ->first();
    }

    /**
     * Creates the default range once, with the company row locked so two first payments cannot both
     * create it. An earlier range, no longer the default, may have given numbers with its prefix: it
     * starts after the last of them, so it does not come to a used one as it advances.
     */
    private function provision(): NumberTemplate
    {
        Company::query()->whereKey($this->currentCompany->id())->lockForUpdate()->first();

        $template = $this->lock();

        if ($template === null) {
            $last = $this->receipts->lastNumber(ProvisionReceiptNumbering::PREFIX, ProvisionReceiptNumbering::TO);
            // With the range's last number used, it is created exhausted, and the payment is refused for that.
            ProvisionReceiptNumbering::create($this->currentCompany->id(), $last === null ? ProvisionReceiptNumbering::FROM : $last + 1);
            $template = $this->lock();
        }

        return $template ?? throw ValidationException::withMessages(['numbering' => [__('billing::errors.receipts.not_created')]]);
    }
}
