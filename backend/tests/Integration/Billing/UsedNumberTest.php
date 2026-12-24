<?php

namespace Tests\Integration\Billing;

use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Models\NumberTemplate;
use App\Modules\Billing\Tools\TemporaryCompany;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\IntegrationTestCase;
use Tests\Support\DocumentRequests;

/**
 * Two documents of a company never have the same type, prefix and number, so a numbering cannot be left pointing at a
 * number a document already has. A new one, or a change of the type, the prefix or the next number of one, gets 422 on
 * next_number then, with the first unused number after it when the range has one. The rule checks only the next number a
 * request sets, so a numbering can still point at a used one: it was saved so before the rule, or it came to it as it
 * issued. Issuing with it gets 409, the document stays a draft and nothing moves. Both messages come in the request's
 * language. Every value enters through the API, except for the next number of a numbering saved before the rule, which
 * the API no longer takes.
 */
final class UsedNumberTest extends IntegrationTestCase
{
    use DocumentRequests;

    public function test_a_numbering_goes_back_only_to_an_unused_number(): void
    {
        $company = $this->company();
        $numbering = $company->numbering()->id;
        $this->assertSame(['TST1', 'TST2', 'TST3'], [$this->issued($company), $this->issued($company), $this->issued($company)]);
        $this->assertSame([200, 10], $this->change($company, $numbering, ['next_number' => 10]));
        $this->assertSame('TST10', $this->issued($company));

        $this->assertRefused($company, $numbering, ['next_number' => 1], 'TST1', 4);
        $this->assertRefused($company, $numbering, ['next_number' => 3], 'TST3', 4);
        $this->assertRefused($company, $numbering, ['next_number' => 10], 'TST10', 11);
        // The range ends at the used number.
        $this->assertRefused($company, $numbering, ['to_number' => 10, 'next_number' => 10], 'TST10', null);

        // TST9 is unused, and after it the numbering comes to TST10, which is not.
        $this->assertSame([200, 9], $this->change($company, $numbering, ['next_number' => 9]));
        $this->assertSame('TST9', $this->issued($company));
        $draft = $this->draft($company, 'invoices', $this->body());
        $this->assertNotIssued($company, 'invoices', $draft, $this->alreadyUsed('TST10'));

        $this->assertSame([200, 11], $this->change($company, $numbering, ['next_number' => 11]));
        $this->assertSame('TST11', $this->issued($company, draft: $draft));
    }

    public function test_a_new_numbering_starts_only_at_an_unused_number(): void
    {
        $company = $this->company();
        $this->assertSame(['TST1', 'TST2'], [$this->issued($company), $this->issued($company)]);
        // The range that gave those numbers takes another prefix, so a new one can have theirs.
        $this->assertSame([200, 3], $this->change($company, $company->numbering()->id, ['prefix' => 'MDE']));

        // Without a next number, a new range starts at its first one.
        $this->assertRefused($company, null, $this->range('TST', 1, 100), 'TST1', 3);
        $this->assertRefused($company, null, [...$this->range('TST', 1, 100), 'next_number' => 2], 'TST2', 3);
        $this->assertRefused($company, null, $this->range('TST', 1, 2), 'TST1', null);

        $new = $this->create($company, [...$this->range('TST', 1, 100), 'next_number' => 3]);
        $this->assertSame('TST3', $this->issued($company, ['number_template_id' => $new]));
    }

    public function test_a_change_of_type_or_prefix_does_not_leave_a_numbering_at_a_used_number(): void
    {
        $company = $this->company();
        $credit = $this->noteNumbering($company, 'credit-notes', 'NC');
        $debit = $this->noteNumbering($company, 'debit-notes', 'NC');
        $this->assertSame('NC1', $this->issued($company, path: 'credit-notes'));

        // No debit note has a number yet: the credit note's is not one of theirs.
        $this->assertSame([200, 2], $this->change($company, $debit, ['next_number' => 2]));
        $this->assertSame([200, 1], $this->change($company, $debit, ['next_number' => 1]));

        // The credit notes take another prefix, so another range can have NC.
        $this->assertSame([200, 2], $this->change($company, $credit, ['prefix' => 'NCA']));
        $this->assertRefused($company, $debit, ['document_type' => 'credit_note'], 'NC1', 2);
        $this->assertSame([200, 1], $this->change($company, $debit, ['prefix' => 'ND']));
        $this->assertSame([200, 1], $this->change($company, $debit, ['document_type' => 'credit_note']));
        $this->assertRefused($company, $debit, ['prefix' => 'NC'], 'NC1', 2);
        $this->assertSame([200, 2], $this->change($company, $debit, ['prefix' => 'NC', 'next_number' => 2]));
    }

    public function test_only_the_numbers_of_the_company_with_the_same_prefix_are_used(): void
    {
        $other = $this->company();
        $this->assertSame('TST1', $this->issued($other));

        $company = $this->company();
        $numbering = $company->numbering()->id;
        $this->assertSame([200, 5], $this->change($company, $numbering, ['next_number' => 5]));
        $this->assertSame([200, 1], $this->change($company, $numbering, ['next_number' => 1]));
        $this->assertSame('TST1', $this->issued($company));

        // A range without a prefix has numbers of its own.
        $plain = $this->create($company, $this->range(null, 1, 100));
        $this->assertSame('1', $this->issued($company, ['number_template_id' => $plain]));
        $this->assertRefused($company, $plain, ['next_number' => 1], '1', 2);
    }

    /** The web app sends every field of the numbering, changed or not. */
    public function test_a_change_of_another_field_is_not_refused_for_a_used_number(): void
    {
        $company = $this->company();
        $numbering = $company->numbering();
        $this->assertSame('TST1', $this->issued($company));
        $this->leaveAt($numbering->id, 1);
        $stored = [...$this->range('TST', 1, 999_999), 'next_number' => 1, 'is_default' => true, 'is_active' => true];
        unset($stored['technical_key']);

        $this->assertSame([200, 1], $this->change($company, $numbering->id, ['resolution_number' => '18760000009']));
        $this->assertSame([200, 1], $this->change($company, $numbering->id, [...$stored, 'resolution_number' => '18760000010', 'to_number' => 5000]));
        $this->assertSame([200, 1], $this->change($company, $numbering->id, ['is_active' => false]));
        $this->assertSame(['18760000010', 5000, false], [$numbering->refresh()->resolution_number, $numbering->to_number, $numbering->is_active]);
    }

    /**
     * The two documents have the same customer and values. In the same second, the second one would have the CUFE or the
     * CUDE of the first as well as its number, and the message still speaks of the number: another second changes only the
     * CUFE.
     */
    #[DataProvider('documents')]
    public function test_a_document_is_not_issued_with_a_used_number(string $path, string $prefix): void
    {
        $company = $this->company();
        $numbering = $path === 'invoices' ? $company->numbering()->id : $this->noteNumbering($company, $path, $prefix);
        $drafts = [$this->draft($company, $path, $this->body()), $this->draft($company, $path, $this->body())];
        Carbon::setTestNow(Carbon::now());
        $this->assertSame("{$prefix}1", $this->issued($company, path: $path, draft: $drafts[0]));
        $this->leaveAt($numbering, 1);

        $this->assertNotIssued($company, $path, $drafts[1], $this->alreadyUsed("{$prefix}1"));
        Carbon::setTestNow(Carbon::now()->addSecond());
        $this->assertNotIssued($company, $path, $drafts[1], $this->alreadyUsed("{$prefix}1"));
        // With an Idempotency-Key, as the web app issues, the request runs in one transaction with its key.
        $this->assertSame($this->alreadyUsed("{$prefix}1")['en'], $this->issueAnswer($company, $path, $drafts[1], key: 'synthetic-first-try'));

        // As the message says: the next number corrected, the document is issued.
        $this->assertSame([200, 2], $this->change($company, $numbering, ['next_number' => 2]));
        $this->assertSame("{$prefix}2", $this->issued($company, path: $path, draft: $drafts[1]));
    }

    /** @return array<string, array{string, string}> */
    public static function documents(): array
    {
        return ['an invoice' => ['invoices', 'TST'], 'a credit note' => ['credit-notes', 'NC'], 'a debit note' => ['debit-notes', 'ND']];
    }

    /**
     * Leaves a numbering at a number, used or not, as one saved before the rule. It goes straight to the table, because
     * the API no longer takes a used one.
     */
    private function leaveAt(string $numbering, int $next): void
    {
        NumberTemplate::query()->whereKey($numbering)->update(['next_number' => $next]);
    }

    /**
     * One line of 100 pesos.
     *
     * @return array<string, mixed>
     */
    private function body(): array
    {
        return ['lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '100', 'tax_id' => null]]];
    }

    /**
     * Issues a document, the draft given or a new one, and gives its full number.
     *
     * @param  array<string, mixed>  $body
     */
    private function issued(TemporaryCompany $company, array $body = [], string $path = 'invoices', ?string $draft = null): string
    {
        $id = $draft ?? $this->draft($company, $path, [...$this->body(), ...$body]);
        $this->assertSame([200, '100.00'], $this->issueAnswer($company, $path, $id));

        return $this->text(Document::query()->findOrFail($id)->full_number);
    }

    /**
     * A range of invoices, valid from yesterday for a year, without its next number.
     *
     * @return array<string, mixed>
     */
    private function range(?string $prefix, int $from, int $to): array
    {
        $today = Carbon::now(NumberTemplate::TIMEZONE)->startOfDay();

        return [
            'document_type' => 'invoice',
            'prefix' => $prefix,
            'from_number' => $from,
            'to_number' => $to,
            'resolution_number' => '18760000001',
            'resolution_date' => $today->copy()->subDays(2)->toDateString(),
            'valid_from' => $today->copy()->subDay()->toDateString(),
            'valid_to' => $today->copy()->addYear()->toDateString(),
            'technical_key' => Str::random(40),
        ];
    }

    /**
     * Creates a numbering; its id.
     *
     * @param  array<string, mixed>  $body
     */
    private function create(TemporaryCompany $company, array $body): string
    {
        return $this->text($this->signedIn($company->user, $company)->postJson('/api/v1/number-templates', $body)->assertCreated()->json('data.id'));
    }

    /**
     * The status of the response to a change of a numbering, or to a new one when it names none, with the next number it is
     * left at or, when it is refused, its errors by field.
     *
     * @param  array<string, mixed>  $body
     * @return array{int, mixed}
     */
    private function change(TemporaryCompany $company, ?string $numbering, array $body, string $language = 'en'): array
    {
        $response = $this->signedIn($company->user, $company)
            ->json($numbering === null ? 'POST' : 'PATCH', '/api/v1/number-templates'.($numbering === null ? '' : "/{$numbering}"), $body, ['Accept-Language' => $language]);

        return [$response->getStatusCode(), $response->isSuccessful() ? $response->json('data.next_number') : $response->json('errors')];
    }

    /**
     * The change, or the new numbering, gets 422 on next_number in each language, with the first unused number after the
     * used one, if any. No numbering changes, and nothing waits to be sent to the simulator.
     *
     * @param  array<string, mixed>  $body
     */
    private function assertRefused(TemporaryCompany $company, ?string $numbering, array $body, string $used, ?int $free): void
    {
        $state = fn (): array => [
            $this->signedIn($company->user, $company)->getJson('/api/v1/number-templates')->assertOk()->json('data'),
            $this->taxpayerChanges($company),
        ];
        $before = $state();

        $this->assertSame([
            'en' => [422, ['next_number' => [$free === null
                ? "The number {$used} is already used, and the range has no unused number after it."
                : "The number {$used} is already used. The first unused number after it is {$free}."]]],
            'es' => [422, ['next_number' => [$free === null
                ? "El número {$used} ya está usado, y al rango no le quedan números sin usar después de ese."
                : "El número {$used} ya está usado. El primer número sin usar después de ese es {$free}."]]],
        ], ['en' => $this->change($company, $numbering, $body), 'es' => $this->change($company, $numbering, $body, 'es')]);
        $this->assertSame($before, $state());
    }

    /**
     * What issuing gets when the numbering points at a used number.
     *
     * @return array{en: array{int, string}, es: array{int, string}}
     */
    private function alreadyUsed(string $number): array
    {
        return [
            'en' => [409, "The number {$number} is already used. Correct the numbering's next number in Settings → Numbering, and issue this document again."],
            'es' => [409, "El número {$number} ya está usado. Corrige el siguiente número de la numeración en Configuración → Numeración y emite este documento otra vez."],
        ];
    }
}
