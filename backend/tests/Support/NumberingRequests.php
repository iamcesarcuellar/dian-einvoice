<?php

namespace Tests\Support;

use App\Modules\Billing\Models\NumberTemplate;
use App\Modules\Billing\Tools\TemporaryCompany;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;
use Tests\IntegrationTestCase;

/**
 * Numberings made and changed as a client of the API does it, one request for each step, so the rules of the API check
 * every value.
 *
 * @phpstan-require-extends IntegrationTestCase
 */
trait NumberingRequests
{
    /**
     * A range, of invoices unless another type is given, without its next number. One of invoices comes with what its type
     * asks for: a resolution valid from yesterday for a year, and a technical key. Each has its own, since the local
     * simulator knows a range by its resolution.
     *
     * @return array<string, mixed>
     */
    private function range(?string $prefix, int $from, int $to, string $type = 'invoice'): array
    {
        $today = Carbon::now(NumberTemplate::TIMEZONE)->startOfDay();

        return [
            'document_type' => $type,
            'prefix' => $prefix,
            'from_number' => $from,
            'to_number' => $to,
            ...($type !== 'invoice' ? [] : [
                'resolution_number' => '1876'.random_int(1_000_000, 9_999_999),
                'resolution_date' => $today->copy()->subDays(2)->toDateString(),
                'valid_from' => $today->copy()->subDay()->toDateString(),
                'valid_to' => $today->copy()->addYear()->toDateString(),
                'technical_key' => Str::random(40),
            ]),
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
}
