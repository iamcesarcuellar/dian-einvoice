<?php

namespace App\Modules\Billing;

use App\Modules\Billing\Console\StressNumberingCommand;
use App\Modules\Billing\Enums\DocumentType;
use App\Modules\Billing\Ledger\BillingInvoiceLedger;
use App\Modules\Billing\Ledger\BillingReceiptNumbering;
use App\Modules\Billing\Listeners\ProvisionReceiptNumbering;
use App\Modules\Billing\Models\Document;
use App\Modules\Identity\Events\CompanyCreated;
use App\Modules\Identity\Tenancy\Actor;
use App\Modules\Payments\Ports\InvoiceLedger;
use App\Modules\Payments\Ports\ReceiptNumbering;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Routing\Route as RoutingRoute;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\ServiceProvider;

/**
 * Billing module: numbering ranges, invoices, the credit and debit notes that correct them, and
 * the invoice side of the payments: Billing implements the ports through which a payment reaches its
 * invoices and gets its receipt number, and asks which receipt numbers are used through a third one,
 * which the payments module implements.
 */
final class BillingServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->bind(InvoiceLedger::class, BillingInvoiceLedger::class);
        $this->app->bind(ReceiptNumbering::class, BillingReceiptNumbering::class);
    }

    public function boot(): void
    {
        $this->loadMigrationsFrom(__DIR__.'/Database/Migrations');
        $this->loadTranslationsFrom(__DIR__.'/Lang', 'billing');

        Event::listen(CompanyCreated::class, ProvisionReceiptNumbering::class);

        // The live totals of the editor: 120 previews a minute per user or API key (a key also
        // counts them against its own limit).
        RateLimiter::for('preview', fn (Request $request): Limit => Limit::perMinute(120)->by('preview|'.Actor::limitKey($request)));

        // {document} resolves only to documents of the current company of the type of the route:
        // an invoice under /invoices, a credit note under /credit-notes, a debit note under
        // /debit-notes. Anything else is a 404.
        Route::bind('document', fn (string $value, RoutingRoute $route): Document => Document::query()
            ->where('type', DocumentType::forRoute($route->getName()))
            ->findOrFail($value));

        if ($this->app->runningInConsole()) {
            $this->commands([StressNumberingCommand::class]);
        }
    }
}
