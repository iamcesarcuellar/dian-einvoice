<?php

namespace Tests\Integration\Billing;

use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Tools\TemporaryCompany;
use App\Modules\Delivery\Tools\LongestValues;
use App\Modules\Reference\Enums\WithholdingType;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\IntegrationTestCase;
use Tests\Support\DocumentRequests;

/**
 * The largest amount a document can hold, 9,999,999,999,999,999.99, for an invoice, a credit note and a debit note. A
 * quantity and a unit price that keep to their own limits can come to more, and so can the totals of lines that fit. The
 * preview, a new draft and a change of a draft are then refused with 422, on the line or on lines, with a message in the
 * request's language that says what does not fit and the limit, and nothing is stored. Every value enters through the
 * API, in the request a client of it sends, so the rules of the API check it.
 */
final class AmountLimitsTest extends IntegrationTestCase
{
    use DocumentRequests;

    /** A line of 1,000 with no tax. */
    private const array ORDINARY = ['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '1000', 'tax_id' => null];

    /** A line of the largest amount, 9,999,999,999,999,999.99, with no tax. */
    private const array LARGEST = ['description' => 'Synthetic bulk order', 'quantity' => '10000', 'unit_price' => LongestValues::DECIMAL, 'tax_id' => null];

    /**
     * Each type of document, by its path in the API.
     *
     * @return iterable<string, array{string}>
     */
    public static function types(): iterable
    {
        yield 'an invoice' => ['invoices'];
        yield 'a credit note' => ['credit-notes'];
        yield 'a debit note' => ['debit-notes'];
    }

    #[DataProvider('types')]
    public function test_a_line_that_comes_to_more_than_a_document_can_hold_is_refused(string $path): void
    {
        // The second line and the third have their quantity and their unit price at their limits: each gets its message.
        $tooLarge = [...self::LARGEST, 'quantity' => LongestValues::DECIMAL];
        $this->assertRefused($this->company(), $path, ['lines' => [self::ORDINARY, $tooLarge, $tooLarge]], ['lines.1.quantity', 'lines.2.quantity'], [
            'en' => 'The quantity times the unit price is $ 999.999.999.999.999.998.000.000,00, more than the $ 9.999.999.999.999.999,99 a document can hold.',
            'es' => 'La cantidad por el precio unitario da $ 999.999.999.999.999.998.000.000,00, más de los $ 9.999.999.999.999.999,99 que caben en un documento.',
        ]);
    }

    #[DataProvider('types')]
    public function test_a_document_may_total_the_largest_amount_and_not_a_cent_more(string $path): void
    {
        $company = $this->company();
        $line = [...self::LARGEST, 'tax_id' => $this->text($company->iva())];

        // 8,403,361,344,537,815.12 and its IVA of 19 %, 1,596,638,655,462,184.87.
        $this->assertTaken($company, $path, ['lines' => [[...$line, 'unit_price' => '840336134453.781512']]], LongestValues::AMOUNT);

        // The line has one cent more, and the same IVA.
        $this->assertRefused($company, $path, ['lines' => [[...$line, 'unit_price' => '840336134453.781513']]], ['lines'], [
            'en' => 'The total is $ 10.000.000.000.000.000,00, more than the $ 9.999.999.999.999.999,99 a document can hold.',
            'es' => 'El total es de $ 10.000.000.000.000.000,00, más de los $ 9.999.999.999.999.999,99 que caben en un documento.',
        ]);
    }

    #[DataProvider('types')]
    public function test_the_subtotal_of_lines_that_fit_is_held_to_the_limit(string $path): void
    {
        $cent = ['description' => 'Synthetic rounding', 'quantity' => '1', 'unit_price' => '0.01', 'tax_id' => null];

        $this->assertRefused($this->company(), $path, ['lines' => [self::LARGEST, $cent]], ['lines'], [
            'en' => 'The subtotal is $ 10.000.000.000.000.000,00, more than the $ 9.999.999.999.999.999,99 a document can hold.',
            'es' => 'El subtotal es de $ 10.000.000.000.000.000,00, más de los $ 9.999.999.999.999.999,99 que caben en un documento.',
        ]);
    }

    #[DataProvider('types')]
    public function test_the_withholdings_of_a_total_that_fits_are_held_to_the_limit(string $path): void
    {
        $company = $this->company();
        $withholdings = array_map(fn (string $name): string => $this->newWithholding($company, WithholdingType::ReteFuente, '100', $name), ['First', 'Second', 'Third']);

        // One takes the whole total. Two take it twice: the net to receive, below zero, still fits. With three, it does not.
        $this->assertTaken($company, $path, ['lines' => [self::LARGEST], 'withholding_ids' => [$withholdings[0]]], LongestValues::AMOUNT);
        $this->assertRefused($company, $path, ['lines' => [self::LARGEST], 'withholding_ids' => [$withholdings[0], $withholdings[1]]], ['lines'], [
            'en' => 'The withholdings add up to $ 19.999.999.999.999.999,98, more than the $ 9.999.999.999.999.999,99 a document can hold.',
            'es' => 'Las retenciones suman $ 19.999.999.999.999.999,98, más de los $ 9.999.999.999.999.999,99 que caben en un documento.',
        ]);
        $this->assertRefused($company, $path, ['lines' => [self::LARGEST], 'withholding_ids' => $withholdings], ['lines'], [
            'en' => 'The withholdings add up to $ 29.999.999.999.999.999,97, more than the $ 9.999.999.999.999.999,99 a document can hold.',
            'es' => 'Las retenciones suman $ 29.999.999.999.999.999,97, más de los $ 9.999.999.999.999.999,99 que caben en un documento.',
        ]);
    }

    public function test_an_invoice_of_the_largest_amount_is_issued_and_accepted(): void
    {
        $invoice = $this->accepted($this->company(), 'invoices', ['lines' => [self::LARGEST]]);

        $this->assertSame([LongestValues::AMOUNT, LongestValues::AMOUNT], [(string) $invoice->payable_amount, (string) $invoice->receivable_amount]);
    }

    /**
     * The document is taken with the total given, whether it is previewed, created or sent as a change of a draft, in both
     * languages.
     *
     * @param  array<string, mixed>  $body
     */
    private function assertTaken(TemporaryCompany $company, string $path, array $body, string $total): void
    {
        $taken = ['preview' => [200, $total], 'create' => [201, $total], 'change' => [200, $total]];

        $this->assertSame(['en' => $taken, 'es' => $taken], $this->answers($company, $path, $body, $this->draft($company, $path, ['lines' => [self::ORDINARY]])));
    }

    /**
     * The document is refused with 422 and the message on each key given, in the request's language, whether it is
     * previewed, created or sent as a change of a draft; no document is created, and the draft stays as it was.
     *
     * @param  array<string, mixed>  $body
     * @param  list<string>  $keys
     * @param  array{en: string, es: string}  $messages
     */
    private function assertRefused(TemporaryCompany $company, string $path, array $body, array $keys, array $messages): void
    {
        $draft = $this->draft($company, $path, ['lines' => [self::ORDINARY]]);
        $stored = fn (): array => [Document::query()->count(), $this->signedIn($company->user, $company)->getJson("/api/v1/{$path}/{$draft}")->assertOk()->json('data')];
        $before = $stored();
        $refused = fn (string $message): array => array_fill_keys(['preview', 'create', 'change'], [422, array_fill_keys($keys, [$message])]);

        $this->assertSame(array_map($refused, $messages), $this->answers($company, $path, $body, $draft));
        $this->assertSame($before, $stored());
    }

    /**
     * What the API returns, by language, for a document when it is previewed, created and sent as a change of the draft
     * given.
     *
     * @param  array<string, mixed>  $body
     * @return array<string, array<string, array{int, mixed}>>
     */
    private function answers(TemporaryCompany $company, string $path, array $body, string $draft): array
    {
        $body = [...$this->header($company, $path), ...$body];
        $api = $this->signedIn($company->user, $company);
        $in = fn (string $language): array => [
            'preview' => $this->answer($api->postJson("/api/v1/{$path}/preview", $body, ['Accept-Language' => $language])),
            'create' => $this->answer($api->postJson("/api/v1/{$path}", $body, ['Accept-Language' => $language])),
            'change' => $this->answer($api->patchJson("/api/v1/{$path}/{$draft}", $body, ['Accept-Language' => $language])),
        ];

        return ['en' => $in('en'), 'es' => $in('es')];
    }
}
