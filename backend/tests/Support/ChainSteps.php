<?php

namespace Tests\Support;

use App\Modules\Billing\Tools\TemporaryCompany;
use App\Support\Outbox\OutboxEvent;
use App\Support\Outbox\OutboxSubscribers;
use Illuminate\Support\Carbon;
use LogicException;
use Tests\IntegrationTestCase;

/**
 * The steps of a document's chain one by one, for a test that runs one next to a request, or again after it failed. A step
 * is not a request: a worker of the queue runs it, and here the test does. The simulator's responses are its own.
 *
 * @phpstan-require-extends IntegrationTestCase
 */
trait ChainSteps
{
    /** Runs the chain of a document until the event given; that event, published, whose step has not run. */
    private function chainUntil(TemporaryCompany $company, string $document, string $type): OutboxEvent
    {
        $this->actingIn($company);

        while (true) {
            $event = OutboxEvent::query()->where('aggregate_id', $document)->whereNull('published_at')->orderBy('id')->firstOrFail();
            $event->forceFill(['published_at' => Carbon::now()])->save();

            if ($event->type === $type) {
                return $event;
            }

            $this->runStep($event);
        }
    }

    /** Runs the step of the chain that an event starts. What the step throws goes to the queue, and here to the test. */
    private function runStep(OutboxEvent $event): void
    {
        foreach (app(OutboxSubscribers::class)->jobsFor($event, OutboxSubscribers::CHAIN) as $job) {
            $handle = [$job, 'handle'];

            if (! is_callable($handle)) {
                throw new LogicException($job::class.' has no handle() method.');
            }

            app()->call($handle);
        }
    }
}
