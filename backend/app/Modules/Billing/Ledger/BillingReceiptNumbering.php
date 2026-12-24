<?php

namespace App\Modules\Billing\Ledger;

use App\Modules\Billing\Enums\NumberingStatus;
use App\Modules\Billing\Enums\NumberingType;
use App\Modules\Billing\Listeners\ProvisionReceiptNumbering;
use App\Modules\Billing\Models\NumberTemplate;
use App\Modules\Billing\Services\UsedNumbers;
use App\Modules\Identity\Models\Company;
use App\Modules\Identity\Tenancy\CurrentCompany;
use App\Modules\Payments\Ports\ReceiptNumber;
use App\Modules\Payments\Ports\ReceiptNumbering;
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
        private readonly UsedNumbers $numbers,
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
     * create it. It starts at the first number that no receipt has with its prefix: an earlier range,
     * no longer the default, may have given some.
     */
    private function provision(): NumberTemplate
    {
        Company::query()->whereKey($this->currentCompany->id())->lockForUpdate()->first();

        $template = $this->lock();

        if ($template === null) {
            $next = $this->numbers->firstUnused(NumberingType::Payment, ProvisionReceiptNumbering::PREFIX, ProvisionReceiptNumbering::FROM, ProvisionReceiptNumbering::TO);
            // With every number used, the range is exhausted, and the payment is refused for that.
            ProvisionReceiptNumbering::create($this->currentCompany->id(), $next ?? ProvisionReceiptNumbering::TO + 1);
            $template = $this->lock();
        }

        return $template ?? throw ValidationException::withMessages(['numbering' => [__('billing::errors.receipts.not_created')]]);
    }
}
