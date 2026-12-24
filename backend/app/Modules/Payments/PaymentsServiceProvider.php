<?php

namespace App\Modules\Payments;

use App\Modules\Payments\Console\PaymentsCheckCommand;
use App\Modules\Payments\Ports\RecordedReceipts;
use App\Modules\Payments\Services\PaymentReceipts;
use Illuminate\Support\ServiceProvider;

/**
 * Payments module: payments received from customers, applied to their accepted invoices, and the
 * accounts receivable. A payment reaches Billing's invoices and its receipt numbering through two of
 * the ports in Ports, which Billing implements. Through the third, RecordedReceipts, which this
 * module implements, Billing asks which numbers the receipts have. The module's other uses of
 * Billing are NumberTemplate's time zone, in RecordPaymentRequest, and PaymentsCheckCommand, which
 * issues the invoices it pays. It publishes what happens as outbox events (payment.recorded,
 * payment.voided, invoice.paid).
 */
final class PaymentsServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->bind(RecordedReceipts::class, PaymentReceipts::class);
    }

    public function boot(): void
    {
        $this->loadMigrationsFrom(__DIR__.'/Database/Migrations');
        $this->loadTranslationsFrom(__DIR__.'/Lang', 'payments');

        if ($this->app->runningInConsole()) {
            $this->commands([PaymentsCheckCommand::class]);
        }
    }
}
