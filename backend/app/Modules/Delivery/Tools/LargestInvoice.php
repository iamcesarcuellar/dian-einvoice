<?php

namespace App\Modules\Delivery\Tools;

use App\Modules\Billing\Models\NumberTemplate;
use App\Modules\Reference\Enums\FiscalResponsibility;
use App\Modules\Reference\Enums\IdentificationType;
use App\Modules\Reference\Enums\PaymentForm;
use App\Modules\Reference\Enums\PaymentMeans;
use App\Modules\Reference\Enums\TaxScheme;
use App\Modules\Reference\Enums\TaxType;
use App\Modules\Reference\Enums\UnitOfMeasure;
use App\Modules\Reference\Models\Municipality;
use App\Support\Language;
use BackedEnum;
use Illuminate\Support\Carbon;

/**
 * Development tool of make delivery-check and of the tests of the PDF: the largest invoice, as many lines as a document
 * takes with every text at its limit (LongestValues), as the bodies of the requests a client of the API makes it with, one
 * for each step. Its texts are invented words, or the widest letter, W, with which the PDF takes almost three times the
 * pages. The check sends it to the running stack, and the tests draw it with the memory the worker has.
 */
final class LargestInvoice
{
    /**
     * The profile of its company: PATCH /companies/{company}.
     *
     * @return array<string, mixed>
     */
    public static function issuer(Language $language, bool $widest = false): array
    {
        return [
            ...self::party('Company', $widest),
            'identification_number' => LongestValues::digits((string) random_int(100_000_000, 999_999_999), LongestValues::NIT),
            'tax_scheme' => self::longest($language, 'tax_schemes', TaxScheme::cases()),
            'fiscal_responsibilities' => self::responsibilities(),
            'municipality_code' => self::municipality()->code,
            'document_language' => $language->value,
        ];
    }

    /**
     * Its numbering: POST /number-templates.
     *
     * @return array<string, mixed>
     */
    public static function numbering(bool $widest = false): array
    {
        $today = Carbon::now(NumberTemplate::TIMEZONE);

        return [
            'document_type' => 'invoice',
            'prefix' => LongestValues::PREFIX,
            'from_number' => LongestValues::NUMBER - 9,
            'to_number' => LongestValues::NUMBER,
            'resolution_number' => self::resolution($widest),
            'resolution_date' => $today->toDateString(),
            'valid_from' => $today->toDateString(),
            'valid_to' => $today->copy()->addYear()->toDateString(),
            'technical_key' => LongestValues::code('', 40),
            'is_default' => true,
        ];
    }

    /**
     * Its customer: POST /contacts.
     *
     * @return array<string, mixed>
     */
    public static function customer(bool $widest = false): array
    {
        return [
            ...self::party('Customer', $widest),
            'organization_type' => '1',
            'identification_type' => IdentificationType::ForeignNit->value,
            'identification_number' => str_repeat('W', LongestValues::IDENTIFICATION),
            'tax_scheme' => TaxScheme::Iva->value,
            'fiscal_responsibilities' => self::responsibilities(),
            'municipality_code' => self::municipality()->code,
        ];
    }

    /**
     * The tax of its lines: POST /taxes.
     *
     * @return array{dian_code: string, name: string, rate: string}
     */
    public static function tax(bool $widest = false): array
    {
        return [
            'dian_code' => TaxType::Iva->value,
            'name' => $widest ? LongestValues::widest('Tax', LongestValues::RATE_NAME) : LongestValues::sentence('Tax one', LongestValues::RATE_NAME),
            'rate' => LongestValues::PERCENT,
        ];
    }

    /**
     * The invoice: POST /invoices. Each line has its quantity or its unit price at the limit, in turns: the amounts have to
     * add up to one the document can carry.
     *
     * @return array{contact_id: string, payment_form: string, payment_means_code: string, notes: string, lines: list<array<string, ?string>>}
     */
    public static function invoice(Language $language, string $customerId, string $taxId, bool $widest = false): array
    {
        return [
            'contact_id' => $customerId,
            'payment_form' => PaymentForm::Cash->value,
            'payment_means_code' => PaymentMeans::Cash->value,
            'notes' => $widest ? LongestValues::widest('Notes', LongestValues::NOTES) : LongestValues::sentence('Notes', LongestValues::NOTES),
            'lines' => array_map(fn (int $position): array => self::line($language, $position, [
                'quantity' => $position % 2 === 0 ? LongestValues::DECIMAL : '25.000001',
                'unit_price' => $position % 2 === 0 ? '25.000001' : LongestValues::DECIMAL,
                'discount_rate' => '10.0001',
                'tax_id' => $taxId,
            ], $widest), range(1, LongestValues::LINES)),
        ];
    }

    /**
     * A line whose code, description and unit are as long as they can be, with the values given.
     *
     * @param  array{quantity: string, unit_price: string, discount_rate?: string, tax_id: ?string}  $values
     * @return array<string, ?string>
     */
    public static function line(Language $language, int $position, array $values, bool $widest = false): array
    {
        return [
            'code' => $widest ? str_repeat('W', LongestValues::CODE) : LongestValues::code("L{$position}", LongestValues::CODE),
            'description' => $widest ? LongestValues::widest("D{$position}", LongestValues::DESCRIPTION) : LongestValues::sentence("Description {$position}", LongestValues::DESCRIPTION),
            'unit_code' => self::longest($language, 'units', UnitOfMeasure::cases()),
            ...$values,
        ];
    }

    /**
     * What a company and a customer have in common, each text at its limit. The names are in capital letters, as they are
     * registered: wider than small ones.
     *
     * @return array{legal_name: string, email: string, phone: string, address: string}
     */
    public static function party(string $party, bool $widest = false): array
    {
        return $widest ? [
            // In words of 34 letters, more than half a line of the footer: the ones with which the company's name takes the most.
            'legal_name' => mb_strtoupper(LongestValues::widest($party, LongestValues::LEGAL_NAME, 34)),
            'email' => LongestValues::email($party, 'W'),
            'phone' => str_repeat('W', LongestValues::PHONE),
            'address' => LongestValues::widest("{$party} address", LongestValues::ADDRESS),
        ] : [
            'legal_name' => mb_strtoupper(LongestValues::sentence("{$party} name", LongestValues::LEGAL_NAME)),
            'email' => LongestValues::email(mb_strtolower($party)),
            'phone' => LongestValues::digits($party === 'Company' ? '6045550101' : '6045550202', LongestValues::PHONE),
            'address' => LongestValues::sentence("{$party} address", LongestValues::ADDRESS),
        ];
    }

    /** The municipality whose name takes the most, with its department's. */
    public static function municipality(): Municipality
    {
        return Municipality::query()->with('department')->get()->sortByDesc(fn (Municipality $place): int => mb_strlen($place->name.$place->department?->name))->firstOrFail();
    }

    public static function resolution(bool $widest = false): string
    {
        return $widest ? str_repeat('W', LongestValues::RESOLUTION) : LongestValues::digits('18764', LongestValues::RESOLUTION);
    }

    /**
     * The code whose name in the PDF is the longest one of a table of the DIAN.
     *
     * @param  list<BackedEnum>  $codes
     */
    public static function longest(Language $language, string $table, array $codes): string
    {
        $names = [];

        foreach ($codes as $code) {
            $names[(string) $code->value] = mb_strlen((string) __("delivery::codes.{$table}.{$code->value}", [], $language->value));
        }

        arsort($names);

        return (string) array_key_first($names);
    }

    /**
     * Every responsibility at once, but "not applicable", which goes alone (ValidFiscalResponsibilities).
     *
     * @return list<string>
     */
    private static function responsibilities(): array
    {
        return array_values(array_diff(array_column(FiscalResponsibility::cases(), 'value'), [FiscalResponsibility::NotApplicable->value]));
    }
}
