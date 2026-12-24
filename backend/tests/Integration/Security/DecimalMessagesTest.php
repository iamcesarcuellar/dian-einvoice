<?php

namespace Tests\Integration\Security;

use App\Modules\Billing\Tools\TemporaryCompany;
use App\Modules\Reference\Enums\WithholdingType;
use Illuminate\Support\Arr;
use Illuminate\Support\Carbon;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\IntegrationTestCase;
use Tests\Support\DocumentRequests;

/**
 * What the API says of a number it does not take (App\Rules\DecimalString), in the request's language. An amount, a
 * quantity or a rate has room for so many digits before its decimals, and for so many decimals. One with too many digits
 * before its decimals gets 422 with a message that says how many fit, in each request that takes such a number. Every other
 * number the rule refuses keeps its message.
 */
final class DecimalMessagesTest extends IntegrationTestCase
{
    use DocumentRequests;

    /**
     * Each request that takes such numbers: its path, and its fields as the errors name them, with their names in English
     * and in Spanish and the digits that fit before the decimals.
     *
     * @return array<string, array{string, array<string, array{string, string, int}>}>
     */
    public static function requests(): array
    {
        return [
            'an item' => ['items', ['unit_price' => ['unit price', 'precio unitario', 12]]],
            'a tax' => ['taxes', ['rate' => ['rate', 'tarifa', 3]]],
            'a withholding' => ['withholdings', ['rate' => ['rate', 'tarifa', 3]]],
            'the line of a document' => ['invoices', [
                'lines.0.quantity' => ['quantity', 'cantidad', 12],
                'lines.0.unit_price' => ['unit price', 'precio unitario', 12],
                'lines.0.discount_rate' => ['discount', 'descuento', 3],
            ]],
            'a payment' => ['payments', [
                'amount' => ['amount', 'valor', 16],
                'allocations.0.amount' => ['amount to apply', 'valor por aplicar', 16],
            ]],
        ];
    }

    /**
     * @param  array<string, array{string, string, int}>  $fields
     */
    #[DataProvider('requests')]
    public function test_a_number_with_too_many_digits_is_told_how_many_fit(string $path, array $fields): void
    {
        $company = $this->company();
        $errors = ['en' => [], 'es' => []];

        foreach ($fields as $field => [$english, $spanish, $digits]) {
            $errors['en'][$field] = ["The {$english} may not have more than {$digits} digits before the decimals."];
            $errors['es'][$field] = ["El campo {$spanish} no puede tener más de {$digits} dígitos antes de los decimales."];
        }

        // As text, whole and with decimals, and as a number, which a whole one may be.
        foreach (['', '.5', null] as $decimals) {
            $body = $this->body($company, $path);

            foreach ($fields as $field => [, , $digits]) {
                $number = str_repeat('1', $digits + 1);
                Arr::set($body, $field, $decimals === null ? (int) $number : $number.$decimals);
            }

            $this->assertSame(['en' => [422, $errors['en']], 'es' => [422, $errors['es']]], $this->answers($company, $path, $body));
        }
    }

    public function test_the_other_numbers_the_rule_refuses_keep_their_messages(): void
    {
        $company = $this->company();
        $price = fn (mixed $value): array => $this->answers($company, 'items', [...$this->body($company, 'items'), 'unit_price' => $value]);
        $refused = fn (string $field, string $english, string $spanish): array => ['en' => [422, [$field => [$english]]], 'es' => [422, [$field => [$spanish]]]];

        // Not a number of zero or more, or with too many decimals, whatever its digits before them.
        foreach (['-1', 'abc', '1.', '.5', '1,5', '1e5', '1.1234567', '1234567890123.1234567'] as $value) {
            $this->assertSame($refused(
                'unit_price',
                'The unit price must be a number of zero or more, with up to 6 decimals.',
                'El campo precio unitario debe ser un número de cero o más, con hasta 6 decimales.',
            ), $price($value), $value);
        }

        // A number with decimals that does not come as text.
        $this->assertSame($refused(
            'unit_price',
            'The unit price must be sent as a string, such as "1234.50".',
            'El campo precio unitario debe enviarse como texto, por ejemplo "1234.50".',
        ), $price(1234.5));

        // A rate whose digits fit, above 100 %.
        $this->assertSame(
            $refused('rate', 'The rate may not be greater than 100.', 'El campo tarifa no puede ser mayor que 100.'),
            $this->answers($company, 'taxes', [...$this->body($company, 'taxes'), 'rate' => '100.0001']),
        );

        // The longest price is taken.
        $this->signedIn($company->user, $company)
            ->postJson('/api/v1/items', [...$this->body($company, 'items'), 'unit_price' => '999999999999.999999'])
            ->assertCreated()
            ->assertJsonPath('data.unit_price', '999999999999.999999');
    }

    /**
     * What the API returns to the request, in each language.
     *
     * @param  array<mixed>  $body
     * @return array{en: array{int, mixed}, es: array{int, mixed}}
     */
    private function answers(TemporaryCompany $company, string $path, array $body): array
    {
        $answer = fn (string $language): array => $this->answer($this->signedIn($company->user, $company)->postJson("/api/v1/{$path}", $body, ['Accept-Language' => $language]));

        return ['en' => $answer('en'), 'es' => $answer('es')];
    }

    /**
     * A request the API takes, or for a payment, one whose only problem is that its invoice does not exist.
     *
     * @return array<string, mixed>
     */
    private function body(TemporaryCompany $company, string $path): array
    {
        return match ($path) {
            'items' => ['code' => 'SYN-1', 'name' => 'Synthetic item', 'type' => 'service', 'unit_code' => '94', 'unit_price' => '1000'],
            'taxes' => ['dian_code' => '01', 'name' => 'Synthetic tax', 'rate' => '19'],
            'withholdings' => ['dian_code' => WithholdingType::ReteFuente->value, 'name' => 'Synthetic withholding', 'rate' => '4'],
            'invoices' => [
                'contact_id' => $company->customer()->id,
                'lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '1000', 'discount_rate' => '5', 'tax_id' => null]],
            ],
            default => [
                'contact_id' => $company->customer()->id,
                'payment_date' => Carbon::now('America/Bogota')->toDateString(),
                'payment_means_code' => '47',
                'amount' => '1000',
                'allocations' => [['document_id' => 'synthetic-invoice', 'amount' => '1000']],
            ],
        };
    }
}
