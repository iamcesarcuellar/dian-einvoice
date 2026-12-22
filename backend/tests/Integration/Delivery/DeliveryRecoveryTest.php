<?php

namespace Tests\Integration\Delivery;

use App\Modules\Billing\Enums\DeliveryStatus;
use App\Modules\Billing\Enums\DeliveryStep;
use App\Modules\Billing\Enums\DocumentEventType;
use App\Modules\Billing\Enums\ElectronicStatus;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Models\DocumentEvent;
use App\Modules\Billing\Tools\TemporaryCompany;
use App\Modules\Delivery\Enums\DocumentFileKind;
use App\Modules\Delivery\Enums\EmailOutcome;
use App\Modules\Delivery\Models\DeliveryAttempt;
use App\Modules\Delivery\Pdf\DocumentRenderer;
use App\Modules\Delivery\Pdf\InvoicePdfs;
use App\Modules\Delivery\Pdf\InvoiceRepresentation;
use App\Modules\Delivery\Pdf\RenderedDocument;
use App\Modules\Delivery\Pipeline\DeliveryEvents;
use App\Modules\Delivery\Pipeline\GeneratePdf;
use App\Modules\Delivery\Pipeline\StalledDeliverySweeper;
use App\Modules\Delivery\Services\DocumentFiles;
use App\Support\Outbox\OutboxEvent;
use App\Support\Outbox\QueueOutboxPublisher;
use Illuminate\Queue\Events\JobFailed;
use Illuminate\Queue\Events\JobProcessing;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Queue;
use LogicException;
use RuntimeException;
use Tests\IntegrationTestCase;
use Tests\Support\Parallel;
use Tests\Support\ScriptedMailTransport;
use Throwable;

/**
 * What brings a delivery back, or ends it, when its worker does not: the relay's sweep of a delivery whose worker
 * died, the takeover of an email attempt that never finished, and the queue that gives up on a step. A delivery is
 * never left pending, and the customer gets one email.
 */
final class DeliveryRecoveryTest extends IntegrationTestCase
{
    public function test_a_delivery_whose_worker_died_while_drawing_the_pdf_is_resumed_by_the_sweep(): void
    {
        $this->scriptedMail([]);
        $company = $this->company();
        $invoice = $this->issue($company, $this->draftInvoice($company, header: ['contact_id' => $this->customerWithEmail($company)]));

        // A worker runs the chain and dies while it draws the PDF: its host ends its process, as an out-of-memory kill does.
        $this->app->instance(DocumentRenderer::class, new class implements DocumentRenderer
        {
            public function render(InvoiceRepresentation $representation): RenderedDocument
            {
                posix_kill(posix_getpid(), SIGKILL);

                throw new LogicException('The process outlived its SIGKILL.');
            }
        });
        Parallel::wait(Parallel::spawn(function () use ($invoice): void {
            $this->runChain($invoice);
        }));
        $this->app->forgetInstance(DocumentRenderer::class);

        $stalled = $invoice->refresh();
        $this->assertSame([ElectronicStatus::Accepted, DeliveryStatus::Pending, DeliveryStep::Pdf, 1], [$stalled->electronic_status, $stalled->delivery_status, $stalled->delivery_step, $stalled->delivery_run]);
        $this->assertNull(app(DocumentFiles::class)->find($stalled, DocumentFileKind::Pdf));
        $this->assertSame([], $this->unpublished($invoice));

        // Before the delivery has been still for STALLED_SECONDS, the sweep leaves it alone.
        $this->assertSame(0, Artisan::call('outbox:sweep'));
        $this->assertSame([], $this->unpublished($invoice));

        // Later, the relay's sweep records the event of its step again, and the delivery goes on to the email.
        Carbon::setTestNow(Carbon::now()->addSeconds(StalledDeliverySweeper::STALLED_SECONDS + 10));
        $this->assertSame(0, Artisan::call('outbox:sweep'));
        $this->assertStringContainsString('StalledDeliverySweeper restarted', Artisan::output());
        $this->assertSame([[DeliveryEvents::PDF_DUE, $this->ordered(['document_id' => $invoice->id, 'delivery_run' => 1, 'swept' => true])]], $this->unpublished($invoice));

        $delivered = $this->runChain($invoice);

        $this->assertSame([DeliveryStatus::Delivered, 1], [$delivered->delivery_status, $delivered->delivery_run]);
        $this->assertNotNull(app(DocumentFiles::class)->find($delivered, DocumentFileKind::Pdf));
        $this->assertSame(1, $this->timeline($invoice, DocumentEventType::PdfGenerated));
        $this->assertSame(0, $this->timeline($invoice, DocumentEventType::DeliveryFailed));
        $this->assertCount(1, ScriptedMailTransport::$sent);
    }

    public function test_an_email_attempt_whose_worker_died_is_taken_over_once_after_its_lease(): void
    {
        $this->scriptedMail([ScriptedMailTransport::DIES]);
        $company = $this->company();
        $invoice = $this->issue($company, $this->draftInvoice($company, header: ['contact_id' => $this->customerWithEmail($company)]));

        // A worker runs the chain and dies during the call to the mail server, after it wrote the attempt.
        Parallel::wait(Parallel::spawn(function () use ($invoice): void {
            $this->runChain($invoice);
        }));
        // The script of this process still holds the death of the worker.
        ScriptedMailTransport::$script = [];

        $stalled = $invoice->refresh();
        $this->assertSame([DeliveryStatus::Pending, DeliveryStep::Email, 1], [$stalled->delivery_status, $stalled->delivery_step, $stalled->delivery_attempt]);
        $this->assertSame([[1, null, null]], $this->attempts($invoice));
        $this->assertSame([], $this->unpublished($invoice));

        // The queue delivers the email's event again while that call may still be running: nothing happens.
        $this->toQueue($this->event($invoice, DeliveryEvents::EMAIL_DUE));
        $this->assertSame([[1, null, null]], $this->attempts($invoice));
        $this->assertCount(0, ScriptedMailTransport::$sent);

        // Once the delivery has been still for STALLED_SECONDS, the sweep asks for the same attempt again, and its job
        // takes the attempt over: abandoned, then sent once.
        Carbon::setTestNow(Carbon::now()->addSeconds(StalledDeliverySweeper::STALLED_SECONDS + 10));
        $this->assertSame(0, Artisan::call('outbox:sweep'));
        $this->assertStringContainsString('StalledDeliverySweeper restarted', Artisan::output());
        $this->assertSame([[DeliveryEvents::EMAIL_DUE, $this->ordered(['document_id' => $invoice->id, 'delivery_run' => 1, 'swept' => true, 'attempt' => 1])]], $this->unpublished($invoice));

        $delivered = $this->runChain($invoice);

        $this->assertSame(DeliveryStatus::Delivered, $delivered->delivery_status);
        $this->assertSame([
            [1, EmailOutcome::Abandoned, 'No outcome was recorded: the worker stopped during the call.'],
            [1, EmailOutcome::Sent, null],
        ], $this->attempts($invoice));
        $this->assertSame(2, $this->timeline($invoice, DocumentEventType::EmailAttempt));
        $this->assertCount(1, ScriptedMailTransport::$sent);

        // The swept event, delivered again, takes nothing over: the email went once.
        $this->toQueue($this->event($invoice, DeliveryEvents::EMAIL_DUE, swept: true));
        $this->assertCount(2, $this->attempts($invoice));
        $this->assertCount(1, ScriptedMailTransport::$sent);
    }

    public function test_when_the_queue_gives_up_on_a_step_the_delivery_fails_at_that_step_with_its_reason(): void
    {
        $this->scriptedMail([]);
        $company = $this->company();
        /** @var array<string, array<array-key, mixed>> $payloads */
        $payloads = [];
        /** @var list<array{0: string, 1: string}> $failures */
        $failures = [];
        Queue::before(function (JobProcessing $event) use (&$payloads): void {
            $payloads[$event->job->resolveName()] = $event->job->payload();
        });
        Queue::failing(function (JobFailed $event) use (&$failures): void {
            $failures[] = [class_basename($event->job->resolveName()), $event->exception->getMessage()];
        });
        // The PDF step cannot start: every attempt of its job ends in the same unexpected error.
        $this->app->bind(InvoicePdfs::class, fn (): InvoicePdfs => throw new RuntimeException('Synthetic failure: the PDF service could not start.'));

        $invoice = $this->issue($company, $this->draftInvoice($company, header: ['contact_id' => $this->customerWithEmail($company)]));
        $failure = $this->throughTheQueue($invoice);

        $this->assertInstanceOf(RuntimeException::class, $failure);
        $this->assertSame('Synthetic failure: the PDF service could not start.', $failure->getMessage());
        // The queue tries the job up to 10 times before it gives up, with these waits between tries, the last one repeated.
        $this->assertSame([10, '1,2,5,10,30'], [$payloads[GeneratePdf::class]['maxTries'] ?? null, $payloads[GeneratePdf::class]['backoff'] ?? null]);
        $this->assertSame([['GeneratePdf', 'Synthetic failure: the PDF service could not start.']], $failures);

        $reason = 'Unexpected error: Synthetic failure: the PDF service could not start.';
        $failed = $invoice->refresh();
        $this->assertSame([ElectronicStatus::Accepted, DeliveryStatus::Failed, DeliveryStep::Pdf, 1], [$failed->electronic_status, $failed->delivery_status, $failed->delivery_step, $failed->delivery_run]);
        $this->assertSame($reason, $failed->delivery_error);
        $this->assertSame($this->ordered(['run' => 1, 'step' => 'pdf', 'reason' => $reason, 'attempts' => 0]), $this->ordered(DocumentEvent::query()->where('document_id', $invoice->id)->where('type', DocumentEventType::DeliveryFailed)->sole()->payload));
        $this->assertSame($this->ordered(['document_id' => $invoice->id, 'delivery_run' => 1, 'full_number' => $failed->full_number, 'step' => 'pdf', 'reason' => $reason]), $this->ordered($this->event($invoice, DeliveryEvents::FAILED)->payload));
        $this->signedIn($company->user, $company)->getJson("/api/v1/invoices/{$invoice->id}")
            ->assertOk()
            ->assertJsonPath('data.delivery.status', 'failed')
            ->assertJsonPath('data.delivery.step', 'pdf')
            ->assertJsonPath('data.delivery.error', $reason)
            ->assertJsonPath('data.delivery.can_regenerate_pdf', true);
        $this->assertCount(0, ScriptedMailTransport::$sent);
    }

    public function test_a_step_that_ends_the_delivery_itself_sends_its_message_to_the_dead_letter_queue(): void
    {
        // The mail server refuses the email for good.
        $this->scriptedMail([550]);
        $company = $this->company();
        /** @var list<array{0: string, 1: string}> $failures */
        $failures = [];
        Queue::failing(function (JobFailed $event) use (&$failures): void {
            $failures[] = [class_basename($event->job->resolveName()), $event->exception->getMessage()];
        });

        $invoice = $this->issue($company, $this->draftInvoice($company, header: ['contact_id' => $this->customerWithEmail($company)]));

        $this->assertNull($this->throughTheQueue($invoice));
        $failed = $invoice->refresh();
        $this->assertSame([DeliveryStatus::Failed, DeliveryStep::Email], [$failed->delivery_status, $failed->delivery_step]);
        $this->assertStringStartsWith('Attempt 1 of 6: The mail server returned 550: ', (string) $failed->delivery_error);
        // The job ended the delivery and gave its message up: the queue moves it to the dead letters.
        $this->assertSame([['SendDeliveryEmail', "The email of {$failed->full_number} could not be delivered. {$failed->delivery_error}"]], $failures);
        $this->assertSame(1, $this->timeline($invoice, DocumentEventType::DeliveryFailed));
    }

    /**
     * Hands the document's events to the queue one by one, oldest first, as the relay does, until none is left or a
     * job throws. The tests' queue connection (sync) runs a job at once and gives up on it at its first failure, as a
     * worker does after the job's last attempt. A retry scheduled for later moves the clock there.
     */
    private function throughTheQueue(Document $document): ?Throwable
    {
        for ($handled = 0; $handled < 90; $handled++) {
            $event = OutboxEvent::query()->where('aggregate_id', $document->id)->whereNull('published_at')->orderBy('id')->first();

            if ($event === null) {
                return null;
            }

            if ($event->available_at !== null && $event->available_at->isFuture()) {
                Carbon::setTestNow($event->available_at);
            }

            $event->forceFill(['published_at' => Carbon::now()])->save();

            try {
                $this->toQueue($event);
            } catch (Throwable $failure) {
                return $failure;
            }
        }

        throw new LogicException("The events of document {$document->id} did not end.");
    }

    /** The jobs of an event, handed to the queue as the relay hands them. */
    private function toQueue(OutboxEvent $event): void
    {
        app(QueueOutboxPublisher::class)->publish([$event]);
    }

    /** The one event of a type that the document recorded, or the one the sweep recorded. */
    private function event(Document $document, string $type, bool $swept = false): OutboxEvent
    {
        return OutboxEvent::query()
            ->where('aggregate_id', $document->id)
            ->where('type', $type)
            ->get()
            ->filter(fn (OutboxEvent $event): bool => ($event->payload['swept'] ?? false) === $swept)
            ->sole();
    }

    /**
     * Type and payload of each event of the document that is not published yet, the payload's keys in order.
     *
     * @phpstan-impure
     *
     * @return list<array{0: string, 1: array<string, mixed>}>
     */
    private function unpublished(Document $document): array
    {
        return array_values(OutboxEvent::query()
            ->where('aggregate_id', $document->id)
            ->whereNull('published_at')
            ->orderBy('id')
            ->get()
            ->map(fn (OutboxEvent $event): array => [$event->type, $this->ordered($event->payload)])
            ->all());
    }

    /**
     * A payload with its keys in order: the database keeps a JSON object's keys in an order of its own.
     *
     * @return array<string, mixed>
     */
    private function ordered(mixed $payload): array
    {
        $this->assertIsArray($payload);
        ksort($payload);

        /** @var array<string, mixed> $payload */
        return $payload;
    }

    /**
     * Attempt number, outcome and error of each email attempt of the document, oldest first.
     *
     * @phpstan-impure
     *
     * @return list<array{0: int, 1: EmailOutcome|null, 2: string|null}>
     */
    private function attempts(Document $document): array
    {
        return array_values(DeliveryAttempt::query()
            ->where('document_id', $document->id)
            ->orderBy('started_at')
            ->orderBy('id')
            ->get()
            ->map(fn (DeliveryAttempt $attempt): array => [$attempt->attempt, $attempt->outcome, $attempt->error])
            ->all());
    }

    private function timeline(Document $document, DocumentEventType $type): int
    {
        return DocumentEvent::query()->where('document_id', $document->id)->where('type', $type)->count();
    }

    /**
     * Laravel's mailer sends through the scripted transport, with this script.
     *
     * @param  list<int>  $script
     */
    private function scriptedMail(array $script): void
    {
        Mail::extend('scripted', fn (): ScriptedMailTransport => new ScriptedMailTransport);
        config(['mail.mailers.scripted' => ['transport' => 'scripted'], 'mail.default' => 'scripted']);
        ScriptedMailTransport::$script = $script;
        ScriptedMailTransport::$sent = [];
    }

    /** A customer of the company with an email, through the API. */
    private function customerWithEmail(TemporaryCompany $company): string
    {
        return $this->text($this->signedIn($company->user, $company)->postJson('/api/v1/contacts', [
            'organization_type' => '1',
            'identification_type' => '31',
            'identification_number' => '900123456',
            'legal_name' => 'Synthetic Customer SAS',
            'tax_scheme' => '01',
            'fiscal_responsibilities' => ['O-48'],
            'email' => 'synthetic-customer@example.com',
            'municipality_code' => '05001',
        ])->assertCreated()->json('data.id'));
    }
}
