<?php

namespace Tests\Integration\Identity;

use App\Modules\Billing\Enums\DeliveryStatus;
use App\Modules\Identity\Models\Company;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\IntegrationTestCase;
use Tests\Support\DocumentRequests;
use Tests\Support\WebBrowser;

/**
 * How many digits a NIT can have. A company's goes in the names of the files it sends to the DIAN, which give it ten (annex
 * 1.9, sections 6.5.7 and 6.5.8), and the local simulator rejects a longer name. So the registration, a new company and a
 * company's settings take 5 to 10 digits. A customer's goes in no name: the API takes up to 15, and its documents are
 * accepted and delivered.
 */
final class NitLengthTest extends IntegrationTestCase
{
    use DocumentRequests;

    private const string PASSWORD = 'synthetic-Password-2026';

    /**
     * @return array<string, array{int}>
     */
    public static function taken(): array
    {
        return ['5 digits' => [5], '10 digits' => [10]];
    }

    #[DataProvider('taken')]
    public function test_a_company_takes_a_nit_of_5_to_10_digits(int $digits): void
    {
        $company = $this->company();
        $api = $this->signedIn($company->user, $company);

        $created = $api->postJson('/api/v1/companies', ['name' => 'Synthetic New Company SAS', 'identification_number' => $this->nit($digits, 1)])
            ->assertCreated()
            ->assertJsonPath('data.identification_number', $this->nit($digits, 1));
        $id = $this->text($created->json('data.id'));
        $api->patchJson("/api/v1/companies/{$id}", ['identification_number' => $this->nit($digits, 2)], ['X-Company-Id' => $id])
            ->assertOk()
            ->assertJsonPath('data.identification_number', $this->nit($digits, 2));

        // Last: the browser that registers starts its own session, and the user above is signed out.
        WebBrowser::at($this)->json('POST', '/api/v1/auth/register', $this->registration($this->nit($digits, 3)))->assertCreated();
        $this->assertTrue(Company::query()->where('identification_number', $this->nit($digits, 3))->exists());
    }

    /**
     * @return array<string, array{int}>
     */
    public static function refused(): array
    {
        return ['4 digits' => [4], '11 digits' => [11], '15 digits' => [15]];
    }

    #[DataProvider('refused')]
    public function test_a_company_takes_no_shorter_or_longer_nit(int $digits): void
    {
        $nit = $this->nit($digits, 1);
        $refused = fn (string $field): array => [
            'en' => [422, [$field => ['The NIT must have between 5 and 10 digits, without the check digit.']]],
            'es' => [422, [$field => ['El NIT debe tener entre 5 y 10 dígitos, sin el dígito de verificación.']]],
        ];
        $languages = ['en' => 'en', 'es' => 'es'];

        $this->assertSame($refused('company.identification_number'), array_map(
            fn (string $language): array => $this->answer(WebBrowser::at($this)->json('POST', '/api/v1/auth/register', $this->registration($nit), $language)),
            $languages,
        ));

        $company = $this->company();
        $api = $this->signedIn($company->user, $company);

        foreach (['POST' => '/api/v1/companies', 'PATCH' => "/api/v1/companies/{$company->company->id}"] as $method => $uri) {
            $this->assertSame($refused('identification_number'), array_map(
                fn (string $language): array => $this->answer($api->json($method, $uri, ['name' => 'Synthetic New Company SAS', 'identification_number' => $nit], ['Accept-Language' => $language])),
                $languages,
            ));
        }

        $this->assertFalse(Company::query()->where('identification_number', $nit)->exists());
    }

    public function test_a_customer_with_a_nit_of_15_digits_gets_its_documents(): void
    {
        $company = $this->company();
        $this->noteNumbering($company, 'credit-notes', 'NC');
        $this->noteNumbering($company, 'debit-notes', 'ND');
        $customer = $this->text($this->signedIn($company->user, $company)->postJson('/api/v1/contacts', [
            'organization_type' => '1',
            'identification_type' => '31',
            'identification_number' => $this->nit(15, 1),
            'legal_name' => 'Synthetic Customer SAS',
            'tax_scheme' => '01',
            'fiscal_responsibilities' => ['O-48'],
            'email' => 'billing@synthetic-customer.example',
            'municipality_code' => '05001',
        ])->assertCreated()->json('data.id'));
        $lines = ['lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '1000', 'tax_id' => null]]];

        foreach (['invoices' => ['contact_id' => $customer, ...$lines], 'credit-notes' => $lines, 'debit-notes' => $lines] as $path => $body) {
            $document = $this->accepted($company, $path, $body);
            $this->assertSame([$this->nit(15, 1), DeliveryStatus::Delivered], [$document->customerSnapshot()['identification_number'], $document->delivery_status]);
        }
    }

    /** A synthetic NIT of the digits given that no other test has; the last digit tells apart those of one length. */
    private function nit(int $digits, int $last): string
    {
        return substr('876543210987654', 0, $digits - 1).$last;
    }

    /**
     * A registration by a user no other test has.
     *
     * @return array<string, mixed>
     */
    private function registration(string $nit): array
    {
        return [
            'name' => 'Synthetic Registrant',
            'email' => "synthetic-registrant-{$nit}@example.com",
            'password' => self::PASSWORD,
            'company' => ['name' => 'Synthetic Registered Company', 'identification_number' => $nit],
        ];
    }
}
