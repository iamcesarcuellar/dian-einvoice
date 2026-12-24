<?php

namespace Tests\Integration\Operations;

use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\IntegrationTestCase;
use Tests\Support\DocumentRequests;
use Tests\Support\NumberingRequests;
use Tests\Support\PaymentRequests;

/**
 * The indexes that keep a full number from repeating, of a document and of a receipt, come each in a migration that only
 * adds it. On a database where one is already repeated, as an earlier release could leave it, the migration fails and
 * changes nothing, and the query that the changelog gives finds the number first. The repeated numbers enter through the
 * API, while the index is away.
 */
final class FullNumberIndexesTest extends IntegrationTestCase
{
    use DocumentRequests, NumberingRequests, PaymentRequests;

    public function test_the_index_of_the_documents_is_not_added_over_a_repeated_full_number(): void
    {
        $company = $this->company();
        $numberings = [
            $this->create($company, [...$this->range('A', 1, 999), 'next_number' => 123]),
            $this->create($company, [...$this->range('A1', 1, 99), 'next_number' => 23]),
        ];

        $this->assertNotAdded(
            'app/Modules/Billing/Database/Migrations/2026_12_24_000001_add_full_number_index_to_documents_table.php',
            'documents',
            function () use ($company, $numberings): void {
                foreach ($numberings as $numbering) {
                    $draft = $this->draft($company, 'invoices', ['number_template_id' => $numbering, 'lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '100', 'tax_id' => null]]]);
                    $this->assertSame([200, '100.00'], $this->issueAnswer($company, 'invoices', $draft));
                }
            },
            'select company_id, type, full_number from documents where full_number is not null group by company_id, type, full_number having count(*) > 1',
            ['company_id' => $company->company->id, 'type' => 'invoice', 'full_number' => 'A123'],
        );
    }

    public function test_the_index_of_the_receipts_is_not_added_over_a_repeated_full_number(): void
    {
        [$company, $invoice] = $this->payable();
        $short = $this->create($company, $this->range('RC1', 1, 9, 'payment'));
        $this->assertSame([200, 11], $this->change($company, $this->receiptNumbering($company), ['next_number' => 11]));

        $this->assertNotAdded(
            'app/Modules/Payments/Database/Migrations/2026_12_24_000002_add_full_number_index_to_payments_table.php',
            'payments',
            function () use ($company, $invoice, $short): void {
                $this->assertSame([201, 'RC11'], $this->pay($company, $invoice));
                $this->assertSame([200, 1], $this->change($company, $short, ['is_default' => true]));
                $this->assertSame([201, 'RC11'], $this->pay($company, $invoice));
            },
            'select company_id, full_number from payments group by company_id, full_number having count(*) > 1',
            ['company_id' => $company->company->id, 'full_number' => 'RC11'],
        );
    }

    /**
     * Takes the index away as the migration's own down() does, and repeats a full number. The query finds it, and it alone.
     * Then the migration fails and leaves the rows as they are. At the end, the rows go and the index comes back, for the
     * other tests.
     *
     * @param  callable(): void  $repeat
     * @param  array<string, string>  $repeated
     */
    private function assertNotAdded(string $migration, string $table, callable $repeat, string $query, array $repeated): void
    {
        $index = "{$table}_full_number_unique";
        $migrate = fn (string $command, int $steps = 0): int => Artisan::call($command, ['--path' => $migration, '--force' => true, ...($steps === 0 ? [] : ['--step' => $steps])]);
        $rows = fn (): string => (string) json_encode(DB::table($table)->orderBy('id')->get());
        $this->assertTrue(Schema::hasIndex($table, $index, 'unique'));

        try {
            $migrate('migrate:rollback', 1000);
            $this->assertFalse(Schema::hasIndex($table, $index));
            $repeat();
            $this->assertEquals([(object) $repeated], DB::select($query));
            $before = $rows();

            try {
                $migrate('migrate');
                $this->fail('The index was added over a repeated full number.');
            } catch (QueryException $exception) {
                // MySQL's error of a repeated value in a unique index.
                $this->assertSame(1062, $exception->errorInfo[1] ?? null);
            }

            $this->assertFalse(Schema::hasIndex($table, $index));
            $this->assertSame($before, $rows());
        } finally {
            DB::table($table)->where('company_id', $repeated['company_id'])->delete();
            $migrate('migrate');
        }

        $this->assertTrue(Schema::hasIndex($table, $index, 'unique'));
    }
}
