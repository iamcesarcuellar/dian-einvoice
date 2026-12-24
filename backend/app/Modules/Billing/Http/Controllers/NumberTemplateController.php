<?php

namespace App\Modules\Billing\Http\Controllers;

use App\Http\Listing;
use App\Modules\Billing\Enums\NumberingType;
use App\Modules\Billing\Http\Requests\NumberTemplateRequest;
use App\Modules\Billing\Http\Resources\NumberTemplateResource;
use App\Modules\Billing\Models\NumberTemplate;
use App\Modules\Dian\Pipeline\ChainEvents;
use App\Modules\Identity\Tenancy\CurrentCompany;
use App\Modules\Payments\Ports\RecordedReceipts;
use App\Support\Deletion;
use App\Support\Outbox\Outbox;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;

/**
 * Numbering ranges of the current company. Every change registers the company again with the local
 * DIAN simulator (event dian.taxpayer_changed), so it knows the ranges and their technical keys.
 */
final class NumberTemplateController
{
    public function __construct(
        private readonly Outbox $outbox,
        private readonly CurrentCompany $currentCompany,
    ) {}

    /**
     * List numbering ranges.
     *
     * Sorted by document type, the default first. ?search= matches the prefix and the resolution.
     */
    public function index(Request $request): AnonymousResourceCollection
    {
        $query = NumberTemplate::query()
            ->orderBy('document_type')
            ->orderByDesc('is_default')
            ->orderBy('prefix')
            ->orderBy('from_number');

        return NumberTemplateResource::collection(Listing::paginate($query, $request, ['prefix', 'resolution_number']));
    }

    /**
     * Create a numbering range.
     *
     * Marking it as the default unmarks the previous default for its document type. Owners and
     * admins, in the web app; API keys get 403.
     *
     * The next number cannot make a full number that a document of the company with the same type
     * already has or, in a range of payment receipts, one of its receipts. The full number is the
     * prefix and the number together, so A with 123 and A1 with 23 both make A123. That returns 422,
     * on next_number, and the message gives the first unused number after it, if the range has one.
     */
    public function store(NumberTemplateRequest $request): JsonResponse
    {
        $template = DB::transaction(function () use ($request): NumberTemplate {
            $template = new NumberTemplate($request->validated());

            if ($template->is_default) {
                $this->clearDefault($template->document_type);
            }

            $template->save();
            $this->taxpayerChanged();

            return $template;
        });

        return NumberTemplateResource::make($template->refresh())->response()->setStatusCode(201);
    }

    /**
     * Show a numbering range.
     */
    public function show(NumberTemplate $numberTemplate): NumberTemplateResource
    {
        return NumberTemplateResource::make($numberTemplate);
    }

    /**
     * Update a numbering range.
     *
     * Owners and admins, in the web app; API keys get 403.
     *
     * A change of the document type, the prefix or the next number cannot leave the range at a full
     * number, the prefix and the number together, that is already used. It returns 422, on
     * next_number, as a new range does. A range of payment receipts does not give a number twice
     * either, not even with another prefix.
     *
     * An exhausted range takes the changes that leave its next number as it is, such as deactivating
     * it or new dates, and one that widens it, so that its next number is inside it again. Widening
     * it returns 422, on next_number, when that number is already used.
     */
    public function update(NumberTemplateRequest $request, NumberTemplate $numberTemplate): NumberTemplateResource
    {
        DB::transaction(function () use ($request, $numberTemplate): void {
            $numberTemplate->fill($request->validated());

            if ($numberTemplate->is_default) {
                $this->clearDefault($numberTemplate->document_type, except: $numberTemplate);
            }

            $numberTemplate->save();
            $this->taxpayerChanged();
        });

        return NumberTemplateResource::make($numberTemplate->refresh());
    }

    /**
     * Delete a numbering range.
     *
     * A range that a document or a payment uses is deactivated instead: deleting it returns 409. Owners
     * and admins, in the web app; API keys get 403.
     */
    public function destroy(NumberTemplate $numberTemplate, RecordedReceipts $receipts): Response
    {
        DB::transaction(function () use ($numberTemplate, $receipts): void {
            // Locked before asking: a payment taking a number ends first, and no other takes one after it. Locked by type,
            // as a payment finds its range: by its id, this would hold the range and wait for its place in the index by
            // type, which a payment holds while it waits for the range.
            if ($numberTemplate->document_type === NumberingType::Payment) {
                NumberTemplate::query()->where('document_type', NumberingType::Payment)->lockForUpdate()->get();
            }

            // The payments have no foreign key to the range, so the database would let it go.
            if ($receipts->numberedBy($numberTemplate->id)) {
                throw new ConflictHttpException(__('billing::errors.numbering.in_use_by_payments'));
            }

            Deletion::deleteOrConflict($numberTemplate, __('billing::errors.numbering.in_use'));
            $this->taxpayerChanged();
        });

        return response()->noContent();
    }

    private function taxpayerChanged(): void
    {
        $this->outbox->record($this->currentCompany->id(), 'company', $this->currentCompany->id(), ChainEvents::TAXPAYER_CHANGED);
    }

    private function clearDefault(NumberingType $type, ?NumberTemplate $except = null): void
    {
        NumberTemplate::query()
            ->where('document_type', $type)
            ->where('is_default', true)
            ->when($except, fn ($query, NumberTemplate $template) => $query->whereKeyNot($template->getKey()))
            ->update(['is_default' => false]);
    }
}
