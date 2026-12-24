<?php

namespace Tests\Integration\Billing;

use App\Modules\Billing\Models\NumberTemplate;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\IntegrationTestCase;
use Tests\Support\DocumentRequests;
use Tests\Support\NumberingRequests;

/**
 * Numbering ranges through the API, as Settings → Numbering uses them. A range keeps its numbers,
 * dates and technical key as they were saved, only the key's last four characters come back, and
 * each change leaves the event that registers the company again with the local DIAN simulator:
 * without it, the simulator would judge the next invoice against a range it does not know.
 */
final class NumberingTest extends IntegrationTestCase
{
    use DocumentRequests, NumberingRequests;

    public function test_a_range_is_created_changed_shown_listed_and_deleted_and_each_change_registers_the_company_again(): void
    {
        $company = $this->company();
        $first = $company->numbering();
        $this->issue($company, $this->draftInvoice($company));
        $api = $this->signedIn($company->user, $company);
        $changes = $this->taxpayerChanges($company);

        // A range that numbered an invoice stays, and the simulator has nothing to hear.
        $api->deleteJson("/api/v1/number-templates/{$first->id}")
            ->assertStatus(409)
            ->assertJsonPath('detail', 'This numbering is used by documents. Deactivate it instead.');
        $this->assertTrue($first->refresh()->is_default);
        $this->assertSame($changes, $this->taxpayerChanges($company));

        $key = Str::random(40);
        $created = $api->postJson('/api/v1/number-templates', [...$this->invoiceRange(), 'prefix' => ' mde ', 'technical_key' => $key, 'is_default' => true])
            ->assertCreated()
            ->assertJsonPath('data.prefix', 'MDE')
            ->assertJsonPath('data.next_number', 1000)
            ->assertJsonPath('data.technical_key_set', true)
            ->assertJsonPath('data.technical_key_last4', substr($key, -4))
            ->assertJsonPath('data.status', 'active')
            ->assertJsonPath('data.usage', ['used' => 0, 'total' => 1000])
            ->assertJsonPath('data.is_default', true)
            ->assertJsonMissingPath('data.technical_key');
        $this->assertStringNotContainsString($key, (string) $created->getContent());
        $id = $this->text($created->json('data.id'));

        // Stored as sent, with the key encrypted; the earlier default for invoices is no longer one.
        $range = NumberTemplate::query()->findOrFail($id);
        $this->assertSame(['MDE', 1000, 1999, 1000, '18760000001', $key, true], [$range->prefix, $range->from_number, $range->to_number, $range->next_number, $range->resolution_number, $range->technical_key, $range->is_default]);
        $this->assertNotSame($key, DB::table('number_templates')->where('id', $id)->value('technical_key'));
        $this->assertFalse($first->refresh()->is_default);
        $this->assertSame($changes + 1, $this->taxpayerChanges($company));

        // A change that leaves the key out keeps it.
        $api->patchJson("/api/v1/number-templates/{$id}", ['next_number' => 1500, 'resolution_number' => '18760000002'])
            ->assertOk()
            ->assertJsonPath('data.usage', ['used' => 500, 'total' => 1000])
            ->assertJsonPath('data.technical_key_last4', substr($key, -4));
        $range->refresh();
        $this->assertSame([1500, '18760000002', $key], [$range->next_number, $range->resolution_number, $range->technical_key]);
        $this->assertSame($changes + 2, $this->taxpayerChanges($company));

        // A new key replaces it, and only its last four characters come back.
        $newKey = Str::random(40);
        $api->patchJson("/api/v1/number-templates/{$id}", ['technical_key' => $newKey])
            ->assertOk()
            ->assertJsonPath('data.technical_key_last4', substr($newKey, -4))
            ->assertJsonMissingPath('data.technical_key');
        $this->assertSame($newKey, $range->refresh()->technical_key);
        $this->assertSame($changes + 3, $this->taxpayerChanges($company));

        $api->getJson("/api/v1/number-templates/{$id}")
            ->assertOk()
            ->assertJsonPath('data.resolution_number', '18760000002')
            ->assertJsonPath('data.valid_to', $this->today()->addYear()->toDateString())
            ->assertJsonMissingPath('data.technical_key');

        // The invoice ranges come default first; the search finds a range by its prefix or its resolution.
        $this->assertSame([$id, $first->id], $this->ids($api->getJson('/api/v1/number-templates')->assertOk()->json('data'), type: 'invoice'));
        $this->assertSame([$id], $this->ids($api->getJson('/api/v1/number-templates?search=mde')->assertOk()->json('data')));
        $this->assertSame([$id], $this->ids($api->getJson('/api/v1/number-templates?search=18760000002')->assertOk()->json('data')));

        // A range no document used is deleted, and the simulator hears of that too.
        $api->deleteJson("/api/v1/number-templates/{$id}")->assertNoContent();
        $this->assertNull(NumberTemplate::query()->find($id));
        $this->assertSame($changes + 4, $this->taxpayerChanges($company));
    }

    public function test_a_range_that_breaks_a_rule_is_refused_and_nothing_changes(): void
    {
        $company = $this->company();
        $first = $company->numbering();
        $key = $first->technical_key;
        $api = $this->signedIn($company->user, $company);
        $ranges = NumberTemplate::query()->count();
        $changes = $this->taxpayerChanges($company);
        $today = $this->today()->toDateString();

        $refusals = [
            'to_number' => [['from_number' => 2000], 'The last number must be greater than or equal to the first.'],
            'next_number' => [['next_number' => 2000], 'The next number must be within the range.'],
            'valid_to' => [['valid_to' => $this->today()->subDay()->toDateString()], 'The end of the validity must be after its start.'],
            'resolution_date' => [['resolution_date' => $today], 'The resolution cannot be dated after the start of its validity.'],
            // The company's first range is TST1 to 999999.
            'from_number' => [['prefix' => 'TST', 'from_number' => 999000, 'to_number' => 1000999], 'This range overlaps the numbering TST1 to 999999.'],
            'prefix' => [['prefix' => 'MDE01'], 'The prefix has up to 4 letters or digits.'],
            'technical_key' => [['technical_key' => 'short'], 'The technical key has between 8 and 128 letters or digits.'],
        ];

        foreach ($refusals as $field => [$change, $message]) {
            $api->postJson('/api/v1/number-templates', [...$this->invoiceRange(), ...$change])
                ->assertStatus(422)
                ->assertJsonPath("errors.{$field}", [$message]);
        }

        // An invoice range needs its resolution, its dates and its technical key.
        $api->postJson('/api/v1/number-templates', ['document_type' => 'invoice', 'prefix' => 'MDE', 'from_number' => 1000, 'to_number' => 1999])
            ->assertStatus(422)
            ->assertJsonValidationErrors(['resolution_number', 'resolution_date', 'valid_from', 'valid_to', 'technical_key']);

        // A change is checked on the values the range will have: an empty key is no key, and the
        // validity cannot start after the stored end.
        $api->patchJson("/api/v1/number-templates/{$first->id}", ['technical_key' => ''])
            ->assertStatus(422)
            ->assertJsonPath('errors.technical_key', ['The technical key is required for invoices.']);
        $api->patchJson("/api/v1/number-templates/{$first->id}", ['valid_from' => $this->today()->addYears(2)->toDateString()])
            ->assertStatus(422)
            ->assertJsonPath('errors.valid_to', ['The end of the validity must be after its start.']);

        $this->assertSame($ranges, NumberTemplate::query()->count());
        $this->assertSame($key, $first->refresh()->technical_key);
        $this->assertSame($this->today()->subDay()->toDateString(), $first->valid_from?->toDateString());
        $this->assertSame($changes, $this->taxpayerChanges($company));

        // A credit note range needs no resolution and no key.
        $api->postJson('/api/v1/number-templates', ['document_type' => 'credit_note', 'prefix' => 'NC', 'from_number' => 1, 'to_number' => 5000])
            ->assertCreated()
            ->assertJsonPath('data.next_number', 1)
            ->assertJsonPath('data.technical_key_set', false)
            ->assertJsonPath('data.technical_key_last4', null);
        $this->assertSame($ranges + 1, NumberTemplate::query()->count());
    }

    /** An empty prefix is none, and 0 is one like any other: it starts the document's number, and the simulator knows it. */
    public function test_the_prefix_0_is_saved_as_it_is(): void
    {
        $company = $this->company();
        $numbering = $this->create($company, [...$this->range('0', 7, 99), 'is_default' => true]);
        $prefix = fn (): mixed => $this->signedIn($company->user, $company)->getJson("/api/v1/number-templates/{$numbering}")->assertOk()->json('data.prefix');
        $this->assertSame('0', $prefix());

        foreach ([['', null], ['00', '00'], ['  ', null], [' 0 ', '0']] as [$sent, $saved]) {
            $this->assertSame([200, 7], $this->change($company, $numbering, ['prefix' => $sent]));
            $this->assertSame($saved, $prefix());
        }

        $invoice = $this->accepted($company, 'invoices', ['lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '1000', 'tax_id' => null]]]);
        $this->assertSame('07', $invoice->full_number);
    }

    /**
     * An invoice range of a DIAN resolution, valid from yesterday for a year, in Colombian dates.
     *
     * @return array<string, mixed>
     */
    private function invoiceRange(): array
    {
        return [
            'document_type' => 'invoice',
            'prefix' => 'MDE',
            'from_number' => 1000,
            'to_number' => 1999,
            'resolution_number' => '18760000001',
            'resolution_date' => $this->today()->subDays(2)->toDateString(),
            'valid_from' => $this->today()->subDay()->toDateString(),
            'valid_to' => $this->today()->addYear()->toDateString(),
            'technical_key' => Str::random(40),
        ];
    }

    private function today(): Carbon
    {
        return Carbon::now(NumberTemplate::TIMEZONE)->startOfDay();
    }

    /**
     * The ids of the rows of a list, in their order; only the ranges of one document type when given.
     *
     * @return list<string>
     */
    private function ids(mixed $rows, ?string $type = null): array
    {
        $this->assertIsArray($rows);
        $ids = [];

        foreach ($rows as $row) {
            $this->assertIsArray($row);

            if ($type === null || ($row['document_type'] ?? null) === $type) {
                $ids[] = $this->text($row['id'] ?? null);
            }
        }

        return $ids;
    }
}
