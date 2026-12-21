<?php

namespace Tests\Integration\Delivery;

use App\Modules\Billing\Enums\DeliveryStatus;
use App\Modules\Billing\Models\Document;
use App\Modules\Delivery\Mail\InvoiceDeliveryMail;
use App\Modules\Delivery\Pipeline\DeliveryPipeline;
use Illuminate\Mail\Mailables\Address;
use Illuminate\Mail\Transport\ArrayTransport;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Mailer\SentMessage;
use Symfony\Component\Mime\Email;
use Tests\IntegrationTestCase;
use Tests\Support\WebBrowser;

/**
 * The API and the delivery agree on an email address. The contacts API, a company's settings, a new
 * company, the registration and Send again take an address only when the delivery sends to it: the
 * customer's address, the reply-to address of the company and the address of a send again. An
 * address the delivery would drop gets 422, with the email field's message.
 */
final class DeliverableEmailTest extends IntegrationTestCase
{
    private const array SPANISH = ['Accept-Language' => 'es-CO,es;q=0.9,en;q=0.8'];

    private const string PASSWORD = 'synthetic-Password-2026';

    /**
     * Each address, and whether the delivery sends to it. The RFC 5322 check the API applied alone
     * before took every address the delivery drops here, except for the last one.
     *
     * @return array<string, array{string, bool}>
     */
    public static function addresses(): array
    {
        return [
            'a usual address' => ['billing@synthetic-customer.example', true],
            'a tag after a plus sign' => ['accounts+invoices@example.com', true],
            'a comment' => ['synthetic.customer(billing)@example.com', false],
            'a domain without a dot' => ['billing@localhost', false],
            'a space in a quoted local part' => ['"synthetic customer"@example.com', false],
            'an accented letter' => ['facturación@example.com', false],
            'an ñ in the domain' => ['billing@diseño.example', false],
            'no @ at all' => ['synthetic-customer.example', false],
        ];
    }

    #[DataProvider('addresses')]
    public function test_the_api_takes_an_address_only_when_the_delivery_sends_to_it(string $address, bool $sent): void
    {
        // The delivery: the customer it emails, and the company the email replies to.
        $document = (new Document)->forceFill([
            'customer_snapshot' => ['email' => $address],
            'company_snapshot' => ['legal_name' => 'Synthetic Test Company', 'email' => $address],
        ]);
        $this->assertSame($sent ? $address : null, DeliveryPipeline::defaultRecipient($document));
        $envelope = (new InvoiceDeliveryMail($document, 'Synthetic subject', 'synthetic package', 'synthetic.zip'))->envelope();
        $this->assertEquals($sent ? [new Address($address, 'Synthetic Test Company')] : [], $envelope->replyTo);

        // The API: a contact, the company's settings, a new company, the registration and Send again.
        $company = $this->company();
        $api = $this->signedIn($company->user, $company);
        $draft = $this->draftInvoice($company);

        $contact = $api->postJson('/api/v1/contacts', $this->contact($address));
        $settings = $api->patchJson("/api/v1/companies/{$company->company->id}", ['email' => $address]);
        $newCompany = $api->postJson('/api/v1/companies', $this->newCompany($address));
        // Send again checks the address before the document: a draft gets 409 once the address passes.
        $sendAgain = $api->postJson("/api/v1/invoices/{$draft->id}/deliver", ['email' => $address]);
        // Last: the browser that registers starts its own session, and the user above is signed out.
        $registration = WebBrowser::at($this)->json('POST', '/api/v1/auth/register', $this->registration($address));

        if ($sent) {
            $contact->assertCreated();
            $settings->assertOk()->assertJsonPath('data.email', $address);
            $newCompany->assertCreated()->assertJsonPath('data.email', $address);
            $registration->assertCreated();
            $sendAgain->assertConflict();

            return;
        }

        foreach ([$contact, $settings, $newCompany, $sendAgain] as $response) {
            $response->assertUnprocessable()->assertJsonPath('errors.email', ['The email field must be a valid email address.']);
        }
        $this->assertSame(['The company.email field must be a valid email address.'], $this->errors($registration->assertUnprocessable())['company.email'] ?? null);
    }

    public function test_the_refusal_is_the_email_fields_message_in_spanish_too(): void
    {
        $address = 'facturación@example.com';
        // First, with nobody signed in.
        $registration = $this->postJson('/api/v1/auth/register', $this->registration($address), self::SPANISH);
        $this->assertSame(['El campo correo de facturación debe ser un correo válido.'], $this->errors($registration->assertUnprocessable())['company.email'] ?? null);

        $company = $this->company();
        $api = $this->signedIn($company->user, $company);
        $draft = $this->draftInvoice($company);

        $api->postJson('/api/v1/contacts', $this->contact($address), self::SPANISH)
            ->assertUnprocessable()
            ->assertJsonPath('errors.email', ['El campo correo debe ser un correo válido.']);
        $api->patchJson("/api/v1/companies/{$company->company->id}", ['email' => $address], self::SPANISH)
            ->assertUnprocessable()
            ->assertJsonPath('errors.email', ['El campo correo de facturación debe ser un correo válido.']);
        $api->postJson('/api/v1/companies', $this->newCompany($address), self::SPANISH)
            ->assertUnprocessable()
            ->assertJsonPath('errors.email', ['El campo correo de facturación debe ser un correo válido.']);
        $api->postJson("/api/v1/invoices/{$draft->id}/deliver", ['email' => $address], self::SPANISH)
            ->assertUnprocessable()
            ->assertJsonPath('errors.email', ['El campo correo debe ser un correo válido.']);
    }

    public function test_the_delivery_sends_to_the_addresses_the_api_takes(): void
    {
        $company = $this->company();
        $api = $this->signedIn($company->user, $company);
        $api->patchJson("/api/v1/companies/{$company->company->id}", ['email' => 'billing+replies@synthetic-test-company.example'])->assertOk();
        $customer = $this->text($api->postJson('/api/v1/contacts', $this->contact('accounts+invoices@example.com'))->assertCreated()->json('data.id'));

        $invoice = $this->acceptedInvoice($company, header: ['contact_id' => $customer]);

        $this->assertSame(DeliveryStatus::Delivered, $invoice->delivery_status);
        $first = $this->sent(0);
        $this->assertSame(['accounts+invoices@example.com'], array_map(fn ($to): string => $to->getAddress(), $first->getTo()));
        $this->assertSame(['billing+replies@synthetic-test-company.example'], array_map(fn ($to): string => $to->getAddress(), $first->getReplyTo()));

        $api->postJson("/api/v1/invoices/{$invoice->id}/deliver", ['email' => 'billing@synthetic-customer.example'])->assertSuccessful();
        $invoice = $this->runChain($invoice);

        $this->assertSame(DeliveryStatus::Delivered, $invoice->delivery_status);
        $this->assertSame('billing@synthetic-customer.example', $invoice->delivery_recipient);
        $this->assertSame(['billing@synthetic-customer.example'], array_map(fn ($to): string => $to->getAddress(), $this->sent(1)->getTo()));
    }

    /**
     * A contact of the API with this email address.
     *
     * @return array<string, mixed>
     */
    private function contact(string $email): array
    {
        return [
            'organization_type' => '1',
            'identification_type' => '31',
            'identification_number' => '900123456',
            'legal_name' => 'Synthetic Customer SAS',
            'tax_scheme' => '01',
            'fiscal_responsibilities' => ['O-48'],
            'email' => $email,
            'municipality_code' => '05001',
        ];
    }

    /**
     * A new company of the API with this email address. The test database lives for the whole run,
     * so its NIT is one no other test has.
     *
     * @return array<string, mixed>
     */
    private function newCompany(string $email): array
    {
        return ['name' => 'Synthetic New Company SAS', 'identification_number' => $this->nit(), 'email' => $email];
    }

    /**
     * A registration with this email address for its company, by a user and a company no other test has.
     *
     * @return array<string, mixed>
     */
    private function registration(string $email): array
    {
        $nit = $this->nit();

        return [
            'name' => 'Synthetic Registrant',
            'email' => "synthetic-registrant-{$nit}@example.com",
            'password' => self::PASSWORD,
            'company' => ['name' => 'Synthetic Registered Company', 'identification_number' => $nit, 'email' => $email],
        ];
    }

    private function nit(): string
    {
        return '8'.random_int(10_000_000, 99_999_999);
    }

    /**
     * The validation messages of a response, by field: a field of an object, such as company.email, has a dot in its name.
     *
     * @param  TestResponse<Response>  $response
     * @return array<mixed>
     */
    private function errors(TestResponse $response): array
    {
        $errors = $response->json('errors');
        $this->assertIsArray($errors);

        return $errors;
    }

    /** The email the mailer sent in this place, the first one at 0. */
    private function sent(int $index): Email
    {
        $transport = app('mail.manager')->mailer()->getSymfonyTransport();
        $this->assertInstanceOf(ArrayTransport::class, $transport);
        $message = $transport->messages()->get($index);
        $this->assertInstanceOf(SentMessage::class, $message);
        $email = $message->getOriginalMessage();
        $this->assertInstanceOf(Email::class, $email);

        return $email;
    }
}
