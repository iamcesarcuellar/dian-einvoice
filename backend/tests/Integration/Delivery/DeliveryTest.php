<?php

namespace Tests\Integration\Delivery;

use App\Modules\Billing\Enums\DeliveryStatus;
use App\Modules\Billing\Enums\DocumentType;
use App\Modules\Billing\Enums\ElectronicStatus;
use App\Modules\Delivery\Enums\DocumentFileKind;
use App\Modules\Delivery\Enums\EmailOutcome;
use App\Modules\Delivery\Mail\DeliverySubject;
use App\Modules\Delivery\Models\DeliveryAttempt;
use App\Modules\Delivery\Pdf\DocumentRenderer;
use App\Modules\Delivery\Pdf\InvoiceRepresentation;
use App\Modules\Delivery\Pdf\InvoiceRepresentationBuilder;
use App\Modules\Delivery\Pipeline\SendDeliveryEmail;
use App\Modules\Delivery\Services\DocumentFiles;
use App\Modules\Dian\Ubl\XsdValidator;
use App\Modules\Reference\Enums\PaymentForm;
use App\Modules\Reference\Enums\PaymentMeans;
use App\Support\Language;
use Illuminate\Mail\Transport\ArrayTransport;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Process;
use Symfony\Component\Mailer\SentMessage;
use Symfony\Component\Mime\Email;
use Tests\IntegrationTestCase;
use Tests\Support\ScriptedMailTransport;
use ZipArchive;

/**
 * The customer delivery that follows an acceptance: AttachedDocument, PDF and the email with both
 * in a zip (annex 1.9, section 9). Here the email reaches Laravel's array mailer; make
 * delivery-check covers the SMTP leg to the local mailbox.
 */
final class DeliveryTest extends IntegrationTestCase
{
    public function test_an_accepted_invoice_is_delivered_with_its_attached_document_pdf_and_email(): void
    {
        $company = $this->company();
        $customer = $this->text($this->signedIn($company->user, $company)->postJson('/api/v1/contacts', [
            'organization_type' => '1',
            'identification_type' => '31',
            'identification_number' => '900123456',
            'legal_name' => 'Synthetic Customer SAS',
            'tax_scheme' => '01',
            'fiscal_responsibilities' => ['O-48'],
            'email' => 'synthetic-customer@example.com',
            'address' => 'Calle 10 # 43-20',
            'municipality_code' => '05001',
        ])->assertCreated()->json('data.id'));

        $invoice = $this->acceptedInvoice($company, header: ['contact_id' => $customer]);

        $this->assertSame(DeliveryStatus::Delivered, $invoice->delivery_status);
        $this->assertSame('synthetic-customer@example.com', $invoice->delivery_recipient);
        $files = app(DocumentFiles::class);

        $attached = $files->find($invoice, DocumentFileKind::AttachedDocument);
        $this->assertNotNull($attached);
        $xml = $files->contents($attached);
        $schema = app(XsdValidator::class)->validateAttachedDocument($xml);
        $this->assertTrue($schema->valid(), 'The AttachedDocument is not valid against its XSD: '.implode(' ', $schema->errors));
        $this->assertStringContainsString((string) $invoice->cufe, $xml);
        $this->assertStringContainsString('ApplicationResponse', $xml);

        $pdf = $files->find($invoice, DocumentFileKind::Pdf);
        $this->assertNotNull($pdf);
        $text = $this->pdfText($files->contents($pdf));
        $this->assertStringContainsString((string) $invoice->full_number, $text);
        $this->assertStringContainsString(substr((string) $invoice->cufe, 0, 24), str_replace([' ', "\n"], '', $text));
        // The invoice has no discount: a zero is written with no minus sign.
        $this->assertMatchesRegularExpression('/Discounts\s+\$ 0,00/', $text);
        $this->assertStringNotContainsString('− $ 0,00', $text);

        $email = $this->onlyEmail();
        $this->assertSame(['synthetic-customer@example.com'], array_map(fn ($address): string => $address->getAddress(), $email->getTo()));
        $this->assertSame(DeliverySubject::for($invoice), $email->getSubject());
        $this->assertStringStartsWith($company->company->identification_number.';', (string) $email->getSubject());
        $attachments = $email->getAttachments();
        $this->assertCount(1, $attachments);
        $this->assertSame([$attached->file_name, $pdf->file_name], $this->zipEntries($attachments[0]->getBody()));
    }

    public function test_every_label_and_value_of_the_details_box_takes_one_line_in_both_languages_and_every_document_type(): void
    {
        foreach (Language::cases() as $language) {
            $company = $this->company();
            $company->company->update(['document_language' => $language]);

            // The longest value of each row: the bank debit transfer, a credit invoice's payment form and a cash
            // invoice's due date, written in words. Notes have no due date.
            $longest = ['payment_means_code' => PaymentMeans::BankTransfer->value];
            $invoice = $this->acceptedInvoice($company, header: [...$longest, 'payment_form' => PaymentForm::Credit->value, 'due_date' => Carbon::now('America/Bogota')->addDays(30)->toDateString()]);
            $documents = [
                $invoice,
                $this->acceptedInvoice($company, header: [...$longest, 'payment_form' => PaymentForm::Cash->value]),
                $this->runChain($this->issue($company, $this->draftNote($company, DocumentType::CreditNote, $invoice, '10000'))),
                $this->runChain($this->issue($company, $this->draftNote($company, DocumentType::DebitNote, $invoice, '10000'))),
            ];

            foreach ($documents as $document) {
                $this->assertSame(ElectronicStatus::Accepted, $document->electronic_status);
                $this->assertNotNull(app(DocumentFiles::class)->find($document, DocumentFileKind::Pdf));
                $this->actingIn($company);
                // Drawn again as the delivery draws it (InvoicePdfs), with the widest date and time of issue the
                // product writes, whatever the day the tests run: "28 May 2026, 23:59:59 (UTC-05:00)" in English.
                $document->issue_date = Carbon::parse('2026-05-28');
                $document->issue_time = '23:59:59-05:00';
                $representation = $language->run(fn (): InvoiceRepresentation => app(InvoiceRepresentationBuilder::class)->build($document));
                $details = $representation->details;
                $this->assertCount($document->isNote() ? 3 : 4, $details);
                $lines = $this->firstPageLines($language->run(fn (): string => app(DocumentRenderer::class)->render($representation)->contents));

                foreach ($details as $row) {
                    foreach ([$row['label'], $row['value']] as $text) {
                        $first = $this->compact(strtok($text, ' ') ?: $text);
                        $this->assertNotSame([], array_filter($lines, fn (string $line): bool => str_contains($line, $this->compact($text))), sprintf(
                            '%s %s, in %s: "%s" takes more than one line of the details box. Lines with "%s": %s',
                            $document->type->value,
                            $document->full_number,
                            $language->value,
                            $text,
                            $first,
                            implode(' | ', array_filter($lines, fn (string $line): bool => str_contains($line, $first))),
                        ));
                    }
                }
            }
        }
    }

    public function test_a_customer_without_email_gets_the_files_but_no_email(): void
    {
        $company = $this->company();

        // The final consumer, which every company has, has no email.
        $invoice = $this->acceptedInvoice($company);

        $this->assertSame(DeliveryStatus::NotApplicable, $invoice->delivery_status);
        $this->assertNotNull(app(DocumentFiles::class)->find($invoice, DocumentFileKind::AttachedDocument));
        $this->assertNotNull(app(DocumentFiles::class)->find($invoice, DocumentFileKind::Pdf));
        $this->assertCount(0, $this->transport()->messages());
    }

    public function test_a_temporary_smtp_failure_is_retried_and_a_permanent_reply_is_not(): void
    {
        Mail::extend('scripted', fn (): ScriptedMailTransport => new ScriptedMailTransport);
        config(['mail.mailers.scripted' => ['transport' => 'scripted'], 'mail.default' => 'scripted']);
        ScriptedMailTransport::$sent = [];
        $company = $this->company();
        $customer = $this->text($this->signedIn($company->user, $company)->postJson('/api/v1/contacts', [
            'organization_type' => '1',
            'identification_type' => '31',
            'identification_number' => '900123456',
            'legal_name' => 'Synthetic Customer SAS',
            'tax_scheme' => '01',
            'fiscal_responsibilities' => ['O-48'],
            'email' => 'synthetic-customer@example.com',
            'municipality_code' => '05001',
        ])->assertCreated()->json('data.id'));

        // 451 (try later) and a server that does not answer are retried; then it goes through.
        ScriptedMailTransport::$script = [451, 0];
        $delivered = $this->acceptedInvoice($company, header: ['contact_id' => $customer]);
        $this->assertSame(DeliveryStatus::Delivered, $delivered->delivery_status);
        $this->assertSame([EmailOutcome::Failed, EmailOutcome::Failed, EmailOutcome::Sent], $this->outcomes($delivered->id));
        $this->assertCount(1, ScriptedMailTransport::$sent);

        // 550 (no such mailbox) is final: one attempt, and the delivery fails.
        ScriptedMailTransport::$script = [550];
        $refused = $this->acceptedInvoice($company, header: ['contact_id' => $customer]);
        $this->assertSame(DeliveryStatus::Failed, $refused->delivery_status);
        $this->assertSame([EmailOutcome::Rejected], $this->outcomes($refused->id));
        $this->assertStringContainsString('550', $this->text(DeliveryAttempt::query()->where('document_id', $refused->id)->value('error')));

        // Its dead letter, moved back once the mailbox exists: the email step starts again, to the same customer.
        app()->call([new SendDeliveryEmail($company->company->id, $refused->id, 1, 1), 'handle']);
        $this->assertSame([DeliveryStatus::Pending, 2], [$refused->refresh()->delivery_status, $refused->delivery_run]);
        $refused = $this->runChain($refused);
        $this->assertSame(DeliveryStatus::Delivered, $refused->delivery_status);
        $this->assertSame([EmailOutcome::Rejected, EmailOutcome::Sent], $this->outcomes($refused->id));
        $this->assertCount(2, ScriptedMailTransport::$sent);
    }

    public function test_an_address_stored_before_the_api_checked_it_gets_no_email_and_fails_at_once_when_sent_again(): void
    {
        $company = $this->company();
        $api = $this->signedIn($company->user, $company);
        // RFC 5322 allows a comment in an address, and the API took one before it checked addresses as the delivery
        // does. The mailer refuses it.
        $address = 'synthetic.customer(billing)@example.com';
        $customer = $this->text($api->postJson('/api/v1/contacts', [
            'organization_type' => '1',
            'identification_type' => '31',
            'identification_number' => '900123456',
            'legal_name' => 'Synthetic Customer SAS',
            'tax_scheme' => '01',
            'fiscal_responsibilities' => ['O-48'],
            'email' => 'synthetic-customer@example.com',
            'municipality_code' => '05001',
        ])->assertCreated()->json('data.id'));
        // The customer's address as it was stored then.
        DB::table('contacts')->where('id', $customer)->update(['email' => $address]);

        // Once accepted, the document gets its files, and no email is tried: the customer's address is not one to send to.
        $invoice = $this->acceptedInvoice($company, header: ['contact_id' => $customer]);
        $this->assertSame(DeliveryStatus::NotApplicable, $invoice->delivery_status);
        $this->assertSame([], $this->outcomes($invoice->id));

        // Send again to it: the API refuses the address, and nothing is tried.
        $api->postJson("/api/v1/invoices/{$invoice->id}/deliver", ['email' => $address])
            ->assertUnprocessable()
            ->assertJsonPath('errors.email', ['The email field must be a valid email address.']);
        $this->assertSame([DeliveryStatus::NotApplicable, 1], [$invoice->refresh()->delivery_status, $invoice->delivery_run]);

        // A recipient that a send again stored then: sent again to it, one attempt, refused, and no retry.
        $invoice->forceFill(['delivery_recipient' => $address])->save();
        $api->postJson("/api/v1/invoices/{$invoice->id}/deliver")->assertSuccessful();
        $invoice = $this->runChain($invoice);

        $this->assertSame(DeliveryStatus::Failed, $invoice->delivery_status);
        $this->assertSame([EmailOutcome::Rejected], $this->outcomes($invoice->id));
        $this->assertNull($invoice->delivery_next_attempt_at);
        $this->assertCount(0, $this->transport()->messages());
    }

    /**
     * The outcome of each email attempt of a document, oldest first.
     *
     * @return list<EmailOutcome|null>
     */
    private function outcomes(string $documentId): array
    {
        return array_values(DeliveryAttempt::query()->where('document_id', $documentId)->orderBy('attempt')->get()->map(fn (DeliveryAttempt $attempt): ?EmailOutcome => $attempt->outcome)->all());
    }

    private function transport(): ArrayTransport
    {
        $transport = app('mail.manager')->mailer()->getSymfonyTransport();
        $this->assertInstanceOf(ArrayTransport::class, $transport);

        return $transport;
    }

    private function onlyEmail(): Email
    {
        $messages = $this->transport()->messages();
        $this->assertCount(1, $messages);
        $message = $messages->first();
        $this->assertInstanceOf(SentMessage::class, $message);
        $email = $message->getOriginalMessage();
        $this->assertInstanceOf(Email::class, $email);

        return $email;
    }

    /** The text of a PDF, read by poppler, a tool independent of the one that wrote it. */
    private function pdfText(string $pdf): string
    {
        return $this->withPdfFile($pdf, function (string $file): string {
            $info = Process::run(['pdfinfo', $file]);
            $this->assertTrue($info->successful(), 'pdfinfo cannot read the PDF: '.$info->errorOutput());
            $this->assertMatchesRegularExpression('/^Pages:\s+[1-9]/m', $info->output());

            return Process::run(['pdftotext', '-layout', $file, '-'])->throw()->output();
        });
    }

    /**
     * The lines poppler reads on the first page of a PDF, each as its words run together in lower case
     * (pdftotext -tsv gives every word with the number of its line): a text that wraps is whole in none of them.
     *
     * @return list<string>
     */
    private function firstPageLines(string $pdf): array
    {
        $tsv = $this->withPdfFile($pdf, fn (string $file): string => Process::run(['pdftotext', '-f', '1', '-l', '1', '-tsv', $file, '-'])->throw()->output());
        $lines = [];

        foreach (preg_split('/\R/', $tsv) ?: [] as $row) {
            // Level, page, paragraph, block, line, word, left, top, width, height, confidence and text; level 5 is a word.
            $cells = explode("\t", $row);

            if (count($cells) === 12 && $cells[0] === '5') {
                $line = implode('.', array_slice($cells, 1, 4));
                $lines[$line] = ($lines[$line] ?? '').$this->compact($cells[11]);
            }
        }

        return array_values($lines);
    }

    /** A text without its spaces, in lower case: the PDF writes the labels in capitals. */
    private function compact(string $text): string
    {
        return mb_strtolower(preg_replace('/\s+/u', '', $text) ?? $text);
    }

    /**
     * Runs the callback on a temporary copy of the PDF, removed afterwards.
     *
     * @template T
     *
     * @param  callable(string): T  $callback
     * @return T
     */
    private function withPdfFile(string $pdf, callable $callback): mixed
    {
        $this->assertStringStartsWith('%PDF-', $pdf);
        $file = storage_path('framework/testing/'.bin2hex(random_bytes(6)).'.pdf');
        File::ensureDirectoryExists(dirname($file));
        file_put_contents($file, $pdf);

        try {
            return $callback($file);
        } finally {
            File::delete($file);
        }
    }

    /**
     * @return list<string>
     */
    private function zipEntries(string $zip): array
    {
        $file = storage_path('framework/testing/'.bin2hex(random_bytes(6)).'.zip');
        file_put_contents($file, $zip);
        $archive = new ZipArchive;

        try {
            $this->assertTrue($archive->open($file) === true, 'The attachment is not a zip.');
            $names = [];

            for ($index = 0; $index < $archive->numFiles; $index++) {
                $names[] = (string) $archive->getNameIndex($index);
            }

            $archive->close();
            sort($names);

            return $names;
        } finally {
            File::delete($file);
        }
    }
}
