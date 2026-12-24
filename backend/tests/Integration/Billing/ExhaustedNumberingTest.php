<?php

namespace Tests\Integration\Billing;

use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Models\NumberTemplate;
use App\Modules\Billing\Tools\TemporaryCompany;
use Illuminate\Support\Carbon;
use Tests\IntegrationTestCase;
use Tests\Support\DocumentRequests;
use Tests\Support\NumberingRequests;

/**
 * A numbering that gave its last number has a next number past its range, and it gives no other. It takes the changes that
 * leave that next number as it is, such as deactivating it or new dates, and one that widens the range, so the next number
 * is inside it again. That one is checked as any next number is: a used one gets 422, with the first unused number after
 * it. A next number that moves to a place outside the range is still refused. Every value enters through the API.
 */
final class ExhaustedNumberingTest extends IntegrationTestCase
{
    use DocumentRequests, NumberingRequests;

    private const array OUTSIDE = [422, ['next_number' => ['The next number must be within the range.']]];

    public function test_an_exhausted_numbering_takes_the_changes_that_leave_its_next_number(): void
    {
        $company = $this->company();
        $range = $this->range('XH', 1, 2);
        $numbering = $this->create($company, $range);
        $this->assertSame(['XH1', 'XH2'], [$this->issued($company, $numbering), $this->issued($company, $numbering)]);
        $this->assertSame(['exhausted', 3], $this->read($company, $numbering, 'status', 'next_number'));
        $changes = $this->taxpayerChanges($company);
        $validTo = Carbon::now(NumberTemplate::TIMEZONE)->addYears(2)->toDateString();

        $this->assertSame([200, 3], $this->change($company, $numbering, ['is_active' => false]));
        $this->assertSame([200, 3], $this->change($company, $numbering, ['valid_to' => $validTo]));
        // The web app sends every field but the technical key, changed or not.
        unset($range['technical_key']);
        $this->assertSame([200, 3], $this->change($company, $numbering, [...$range, 'next_number' => 3, 'resolution_number' => '18760000009', 'valid_to' => $validTo, 'is_default' => false, 'is_active' => false]));
        $this->assertSame(
            ['exhausted', 3, false, $validTo, '18760000009', ['used' => 2, 'total' => 2]],
            $this->read($company, $numbering, 'status', 'next_number', 'is_active', 'valid_to', 'resolution_number', 'usage'),
        );
        $this->assertSame($changes + 3, $this->taxpayerChanges($company));

        // It still gives no number, and its next one does not move to another place outside the range.
        $this->assertSame([200, 3], $this->change($company, $numbering, ['is_active' => true]));
        $draft = $this->draft($company, 'invoices', $this->body($numbering));
        $refused = [422, ['number_template_id' => ['The numbering XH 1 to 2 has no numbers left. Add the next range in Settings.']]];
        $this->assertSame($refused, $this->issueAnswer($company, 'invoices', $draft));
        $this->assertSame(self::OUTSIDE, $this->change($company, $numbering, ['next_number' => 4]));
        $this->assertSame(self::OUTSIDE, $this->change($company, $numbering, ['to_number' => 4, 'next_number' => 5]));
        // Another prefix or a shorter range leaves it exhausted too.
        $this->assertSame([200, 3], $this->change($company, $numbering, ['prefix' => 'XJ', 'to_number' => 1]));

        // Only a range that gave its last number has its next one outside: not a new one, nor one cut before its next number.
        $this->assertSame(self::OUTSIDE, $this->change($company, null, [...$this->range('XN', 1, 2), 'next_number' => 3]));
        $wide = $this->create($company, [...$this->range('XW', 1, 9), 'next_number' => 5]);
        $this->assertSame(self::OUTSIDE, $this->change($company, $wide, ['to_number' => 4]));
    }

    /** The next number of a range that gave the largest number is one past it: only that range has it, and it can send it. */
    public function test_a_numbering_that_gave_the_largest_number_takes_those_changes_too(): void
    {
        $company = $this->company();
        $range = $this->range('XL', 9_999_999_999, 9_999_999_999);
        $numbering = $this->create($company, $range);
        $this->assertSame('XL9999999999', $this->issued($company, $numbering));
        unset($range['technical_key']);

        $this->assertSame([200, 10_000_000_000], $this->change($company, $numbering, [...$range, 'next_number' => 10_000_000_000, 'is_active' => false]));
        $this->assertSame(['exhausted', false], $this->read($company, $numbering, 'status', 'is_active'));

        $tooLarge = fn (int $largest): array => [422, ['next_number' => ["The next number field must not be greater than {$largest}."]]];
        $this->assertSame($tooLarge(10_000_000_000), $this->change($company, $numbering, ['next_number' => 10_000_000_001]));
        $this->assertSame($tooLarge(9_999_999_999), $this->change($company, null, [...$this->range('XM', 1, 9_999_999_999), 'next_number' => 10_000_000_000]));
    }

    public function test_an_exhausted_numbering_is_widened_up_to_an_unused_number(): void
    {
        $company = $this->company();
        $numbering = $this->create($company, [...$this->range('A', 1, 9), 'next_number' => 9]);
        $other = $this->create($company, $this->range('A1', 0, 9));
        $this->assertSame(['A9', 'A10'], [$this->issued($company, $numbering), $this->issued($company, $other)]);

        // Its next number is the 10 that makes A10, the first number of the other range.
        $this->assertRefused($company, $numbering, ['to_number' => 99], 'A10', 11);
        $this->assertRefused($company, $numbering, ['to_number' => 10], 'A10', null);
        $this->assertSame([200, 11], $this->change($company, $numbering, ['to_number' => 99, 'next_number' => 11]));
        $this->assertSame(['active', 11], $this->read($company, $numbering, 'status', 'next_number'));
        $this->assertSame('A11', $this->issued($company, $numbering));

        // Widened up to a number that nothing has, it goes on from there.
        $plain = $this->create($company, $this->range('XH', 1, 1));
        $this->assertSame('XH1', $this->issued($company, $plain));
        $this->assertSame([200, 2], $this->change($company, $plain, ['to_number' => 5]));
        $this->assertSame('XH2', $this->issued($company, $plain));
    }

    /**
     * The fields of the numbering as the API shows it.
     *
     * @return list<mixed>
     */
    private function read(TemporaryCompany $company, string $numbering, string ...$fields): array
    {
        $response = $this->signedIn($company->user, $company)->getJson("/api/v1/number-templates/{$numbering}")->assertOk();

        return array_map(fn (string $field): mixed => $response->json("data.{$field}"), array_values($fields));
    }

    /** Issues a new invoice with the numbering and gives its full number. */
    private function issued(TemporaryCompany $company, string $numbering): string
    {
        $id = $this->draft($company, 'invoices', $this->body($numbering));
        $this->assertSame([200, '100.00'], $this->issueAnswer($company, 'invoices', $id));

        return $this->text(Document::query()->findOrFail($id)->full_number);
    }

    /**
     * One line of 100 pesos, with the numbering given.
     *
     * @return array<string, mixed>
     */
    private function body(string $numbering): array
    {
        return ['number_template_id' => $numbering, 'lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '100', 'tax_id' => null]]];
    }
}
