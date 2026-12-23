<?php

namespace Tests\Integration\Delivery;

use App\Modules\Billing\Enums\DeliveryStatus;
use App\Modules\Billing\Enums\DeliveryStep;
use App\Modules\Billing\Enums\DocumentEventType;
use App\Modules\Billing\Enums\DocumentType;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Models\DocumentEvent;
use App\Modules\Billing\Tools\TemporaryCompany;
use App\Modules\Delivery\Enums\DocumentFileKind;
use App\Modules\Delivery\Models\DocumentFile;
use App\Modules\Delivery\Pdf\DocumentRenderer;
use App\Modules\Delivery\Pdf\DompdfDocumentRenderer;
use App\Modules\Delivery\Pdf\InvoiceRepresentation;
use App\Modules\Delivery\Pdf\RenderedDocument;
use App\Modules\Delivery\Pipeline\DeliveryEvents;
use App\Modules\Delivery\Services\DocumentFiles;
use App\Support\Outbox\OutboxEvent;
use Illuminate\Support\Facades\Mail;
use Illuminate\Testing\TestResponse;
use RuntimeException;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Mailer\SentMessage;
use Symfony\Component\Mime\Address;
use Tests\IntegrationTestCase;
use Tests\Support\ScriptedMailTransport;

/**
 * The delivery's files as the API serves them, and Regenerate PDF: what the company and its customer download,
 * byte for byte as stored, and how a PDF that failed is drawn again and sent.
 */
final class DeliveryFilesTest extends IntegrationTestCase
{
    public function test_the_pdf_the_attached_document_and_the_zip_download_as_they_are_stored(): void
    {
        $company = $this->company();
        $invoice = $this->acceptedInvoice($company);
        $api = $this->signedIn($company->user, $company);
        $pdf = $this->stored($invoice, DocumentFileKind::Pdf);
        $attached = $this->stored($invoice, DocumentFileKind::AttachedDocument);
        $package = $this->stored($invoice, DocumentFileKind::Package);

        // The PDF opens in the browser's viewer, or downloads with ?download=1.
        $shown = $api->get("/api/v1/invoices/{$invoice->id}/pdf");
        $this->assertServed($shown, 'application/pdf', "inline; filename=\"{$invoice->full_number}.pdf\"", $pdf);
        $this->assertStringStartsWith('%PDF-', $this->body($shown));
        $this->assertServed($api->get("/api/v1/invoices/{$invoice->id}/pdf?download=1"), 'application/pdf', "attachment; filename=\"{$invoice->full_number}.pdf\"", $pdf);

        // The AttachedDocument and the zip always download, under the names they have in the zip.
        $xml = $api->get("/api/v1/invoices/{$invoice->id}/attached-document");
        $this->assertServed($xml, 'application/xml; charset=UTF-8', "attachment; filename=\"{$attached->file_name}\"", $attached);
        $this->assertStringContainsString((string) $invoice->cufe, $this->body($xml));
        $zip = $api->get("/api/v1/invoices/{$invoice->id}/package");
        $this->assertServed($zip, 'application/zip', "attachment; filename=\"{$package->file_name}\"", $package);
        $this->assertStringStartsWith("PK\x03\x04", $this->body($zip));

        // A note serves its files through the routes of its own type.
        $note = $this->runChain($this->issue($company, $this->draftNote($company, DocumentType::CreditNote, $invoice, '50000')));
        $this->assertServed($api->get("/api/v1/credit-notes/{$note->id}/pdf"), 'application/pdf', "inline; filename=\"{$note->full_number}.pdf\"", $this->stored($note, DocumentFileKind::Pdf));
    }

    public function test_a_draft_has_no_files_and_an_issued_document_has_none_until_its_delivery_stores_them(): void
    {
        $company = $this->company();
        $draft = $this->draftInvoice($company);
        // Issued, and its chain has not run: no file exists yet.
        $issued = $this->issue($company, $this->draftInvoice($company));
        $api = $this->signedIn($company->user, $company);
        $missing = [
            'pdf' => 'The PDF of this document is not available yet.',
            'attached-document' => 'The AttachedDocument of this document is not available yet.',
            'package' => 'The zip of this document is not available yet.',
        ];

        foreach ($missing as $file => $detail) {
            $api->get("/api/v1/invoices/{$draft->id}/{$file}")
                ->assertConflict()
                ->assertHeader('Content-Type', 'application/problem+json')
                ->assertJsonPath('detail', 'Drafts are not delivered. Issue the document first.');
            $api->get("/api/v1/invoices/{$issued->id}/{$file}")
                ->assertConflict()
                ->assertHeader('Content-Type', 'application/problem+json')
                ->assertJsonPath('detail', $detail);
        }

        $this->assertSame(0, DocumentFile::query()->whereIn('document_id', [$draft->id, $issued->id])->count());
    }

    public function test_regenerate_pdf_after_the_pdf_failed_draws_it_and_the_delivery_goes_on_to_the_email(): void
    {
        $this->scriptedMail();
        $company = $this->company();
        // The real renderer, behind one that fails the first time, as a font file that cannot be read would.
        $renderer = new class(app(DompdfDocumentRenderer::class)) implements DocumentRenderer
        {
            public int $calls = 0;

            public function __construct(private readonly DocumentRenderer $renderer) {}

            public function render(InvoiceRepresentation $representation): RenderedDocument
            {
                if ($this->calls++ === 0) {
                    throw new RuntimeException('Synthetic failure: a font file could not be read.');
                }

                return $this->renderer->render($representation);
            }
        };
        $this->app->instance(DocumentRenderer::class, $renderer);

        $failed = $this->acceptedInvoice($company, header: ['contact_id' => $this->customerWithEmail($company)]);

        $this->assertSame([DeliveryStatus::Failed, DeliveryStep::Pdf, 1], [$failed->delivery_status, $failed->delivery_step, $failed->delivery_run]);
        $this->assertSame('The PDF could not be generated: Synthetic failure: a font file could not be read.', $failed->delivery_error);
        $this->assertNull(app(DocumentFiles::class)->find($failed, DocumentFileKind::Pdf));
        $this->assertCount(0, ScriptedMailTransport::$sent);

        $api = $this->signedIn($company->user, $company);
        $api->postJson("/api/v1/invoices/{$failed->id}/pdf/regenerate")
            ->assertOk()
            ->assertJsonPath('data.delivery.status', 'pending')
            ->assertJsonPath('data.delivery.step', 'pdf')
            ->assertJsonPath('data.delivery.run', 2)
            ->assertJsonPath('data.delivery.error', null);
        $requested = DocumentEvent::query()->where('document_id', $failed->id)->where('type', DocumentEventType::PdfRegenerationRequested)->sole();
        $this->assertSame(['run' => 2, 'step' => 'pdf'], $requested->payload);
        $this->assertSame($company->user->id, $requested->actor_id);
        $this->assertSame(1, $this->events($failed, DeliveryEvents::PDF_DUE, 2));

        // While that delivery runs, a second request is refused.
        $api->postJson("/api/v1/invoices/{$failed->id}/pdf/regenerate")
            ->assertConflict()
            ->assertJsonPath('detail', "This document's delivery is running right now.");
        $this->assertSame(1, $this->events($failed, DeliveryEvents::PDF_DUE, 2));

        $delivered = $this->runChain($failed);

        $this->assertSame([DeliveryStatus::Delivered, null, 2], [$delivered->delivery_status, $delivered->delivery_step, $delivered->delivery_run]);
        $this->assertSame(2, $renderer->calls);
        $this->assertServed($api->get("/api/v1/invoices/{$delivered->id}/pdf"), 'application/pdf', "inline; filename=\"{$delivered->full_number}.pdf\"", $this->stored($delivered, DocumentFileKind::Pdf));
        $this->assertCount(1, ScriptedMailTransport::$sent);
        $email = ScriptedMailTransport::$sent[0] ?? null;
        $this->assertInstanceOf(SentMessage::class, $email);
        $this->assertSame(['synthetic-customer@example.com'], array_map(fn (Address $address): string => $address->getAddress(), $email->getEnvelope()->getRecipients()));
    }

    public function test_regenerate_pdf_is_refused_while_the_pdf_exists_and_did_not_fail(): void
    {
        $company = $this->company();
        // The final consumer: the files exist, and the delivery ended as not applicable.
        $invoice = $this->acceptedInvoice($company);
        $events = OutboxEvent::query()->where('aggregate_id', $invoice->id)->count();
        $timeline = DocumentEvent::query()->where('document_id', $invoice->id)->count();

        $this->signedIn($company->user, $company)->postJson("/api/v1/invoices/{$invoice->id}/pdf/regenerate")
            ->assertConflict()
            ->assertJsonPath('detail', 'Regenerate PDF is only available after the PDF failed or when it is missing.');

        $invoice->refresh();
        $this->assertSame([DeliveryStatus::NotApplicable, 1], [$invoice->delivery_status, $invoice->delivery_run]);
        $this->assertSame($events, OutboxEvent::query()->where('aggregate_id', $invoice->id)->count());
        $this->assertSame($timeline, DocumentEvent::query()->where('document_id', $invoice->id)->count());
    }

    /**
     * The response serves the stored file, byte for byte, as a file the browser neither caches nor sniffs.
     *
     * @param  TestResponse<Response>  $response
     */
    private function assertServed(TestResponse $response, string $type, string $disposition, DocumentFile $file): void
    {
        $response->assertOk()
            ->assertHeader('Content-Type', $type)
            ->assertHeader('Content-Disposition', $disposition)
            ->assertHeader('X-Content-Type-Options', 'nosniff');
        $cache = array_map('trim', explode(',', (string) $response->headers->get('Cache-Control')));
        sort($cache);
        $this->assertSame(['no-store', 'private'], $cache);
        $this->assertSame(app(DocumentFiles::class)->contents($file), $this->body($response));
    }

    /** @param  TestResponse<Response>  $response */
    private function body(TestResponse $response): string
    {
        return (string) $response->getContent();
    }

    private function stored(Document $document, DocumentFileKind $kind): DocumentFile
    {
        $file = app(DocumentFiles::class)->find($document, $kind);
        $this->assertNotNull($file, "The {$kind->value} of {$document->full_number} is not stored.");

        return $file;
    }

    /**
     * The outbox events of a type for the document's delivery run.
     *
     * @phpstan-impure
     */
    private function events(Document $document, string $type, int $run): int
    {
        return OutboxEvent::query()
            ->where('aggregate_id', $document->id)
            ->where('type', $type)
            ->get()
            ->filter(fn (OutboxEvent $event): bool => $event->payloadInt('delivery_run') === $run)
            ->count();
    }

    /** Laravel's mailer sends through the scripted transport, with an empty script: every email is sent. */
    private function scriptedMail(): void
    {
        Mail::extend('scripted', fn (): ScriptedMailTransport => new ScriptedMailTransport);
        config(['mail.mailers.scripted' => ['transport' => 'scripted'], 'mail.default' => 'scripted']);
        ScriptedMailTransport::$script = [];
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
