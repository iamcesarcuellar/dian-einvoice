<?php

namespace Tests\Integration\Delivery;

use App\Modules\Billing\Enums\DeliveryStatus;
use App\Modules\Billing\Enums\ElectronicStatus;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Tools\TemporaryCompany;
use App\Modules\Delivery\Enums\DocumentFileKind;
use App\Modules\Delivery\Pdf\InvoiceRepresentationBuilder;
use App\Modules\Delivery\Services\DocumentFiles;
use App\Modules\Delivery\Tools\LargestInvoice;
use App\Modules\Delivery\Tools\LongestValues;
use App\Modules\Reference\Enums\CreditNoteConcept;
use App\Modules\Reference\Enums\DebitNoteConcept;
use App\Modules\Reference\Enums\FiscalResponsibility;
use App\Modules\Reference\Enums\IdentificationType;
use App\Modules\Reference\Enums\PaymentForm;
use App\Modules\Reference\Enums\PaymentMeans;
use App\Modules\Reference\Enums\TaxScheme;
use App\Modules\Reference\Enums\TaxType;
use App\Modules\Reference\Enums\UnitOfMeasure;
use App\Modules\Reference\Enums\WithholdingType;
use App\Support\Language;
use Illuminate\Support\Carbon;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use Tests\IntegrationTestCase;
use Tests\Support\PdfMeasure;

/**
 * Where the text of the PDF falls, for an invoice, a credit note and a debit note, in both languages: with ordinary values,
 * with the longest ones the API accepts (LongestValues), in invented words and in the widest letter, with as many lines as a
 * document takes and with a summary taller than a page. Every long value of the company, its customer, its taxes, its
 * withholdings, its numbering and the document enters through the API, in the request a client of it sends, so the rules of
 * the API check it. The document is issued, the local simulator accepts it, the delivery draws and stores its PDF, and that
 * stored PDF is the one measured (PdfMeasure). The largest invoice is drawn with the memory a worker has.
 *
 * The largest documents are drawn in a process of their own: what drawing them leaves in the process would make the test
 * runner heavier for every test after it, the concurrency tests that fork it included.
 */
final class PdfLayoutTest extends IntegrationTestCase
{
    /** @var list<string> What the measure found in each document of a test. */
    private array $found = [];

    protected function setUp(): void
    {
        parent::setUp();

        // The dates and times the backend writes have one width whatever the day of the run, the widest one: the last 28 May, at
        // 23:59:59. The validation's, in the footer, are those of the run: they come from the simulator's clock.
        $now = Carbon::now('America/Bogota');
        $may = $now->copy()->setDate($now->year, 5, 28)->setTime(23, 59, 59);
        Carbon::setTestNow($may->isAfter($now) ? $may->subYear() : $may);
    }

    public function test_every_word_of_an_ordinary_document_is_in_its_place(): void
    {
        foreach (Language::cases() as $language) {
            $company = $this->issuer($language, [
                'legal_name' => 'Synthetic Trading SAS',
                'phone' => '(604) 555 0101',
                'address' => 'Carrera 48 # 10-45',
                'email' => 'billing@synthetic-trading.example',
            ]);
            $customer = $this->created('contacts', [
                'organization_type' => '1',
                'identification_type' => IdentificationType::Nit->value,
                'identification_number' => '900123456',
                'legal_name' => 'Synthetic Customer SAS',
                'tax_scheme' => TaxScheme::Iva->value,
                'fiscal_responsibilities' => [FiscalResponsibility::SalesTax->value],
                'email' => 'purchases@synthetic-customer.example',
                'phone' => '(604) 555 0202',
                'address' => 'Calle 10 # 43-20',
                'municipality_code' => '05001',
            ]);
            $this->numbering('invoices', 'SETP', 990_000_000, 995_000_000, '18760000001');
            $this->numbering('credit-notes', 'NC', 1, 99_999_999);
            $this->numbering('debit-notes', 'ND', 1, 99_999_999);
            $terms = [
                'contact_id' => $customer,
                'payment_form' => PaymentForm::Credit->value,
                'payment_means_code' => PaymentMeans::BankTransfer->value,
                'due_date' => Carbon::now('America/Bogota')->addDays(30)->toDateString(),
                'withholding_ids' => [$this->withholding($company, WithholdingType::ReteFuente, '2.5'), $this->withholding($company, WithholdingType::ReteIva, '15')],
            ];
            $items = [
                ['code' => 'P-001', 'description' => 'Ergonomic office chair', 'unit_code' => UnitOfMeasure::Unit->value, 'quantity' => '12', 'unit_price' => '450000', 'discount_rate' => '5', 'tax_id' => $company->iva()],
                ['code' => 'P-002', 'description' => 'Letter paper, 500 sheets', 'unit_code' => UnitOfMeasure::Pack->value, 'quantity' => '40', 'unit_price' => '21500', 'tax_id' => $company->iva()],
                ['code' => 'P-004', 'description' => 'White rice, 1 kg', 'unit_code' => UnitOfMeasure::Kilogram->value, 'quantity' => '7.5', 'unit_price' => '4200.50', 'tax_id' => null],
                ['code' => 'P-005', 'description' => 'Bottled water, 600 ml, case of 24', 'unit_code' => UnitOfMeasure::Box->value, 'quantity' => '10', 'unit_price' => '26000', 'tax_id' => $company->iva()],
                ['code' => 'S-106', 'description' => 'Legal advice', 'unit_code' => UnitOfMeasure::Hour->value, 'quantity' => '2', 'unit_price' => '250000.50', 'discount_rate' => '7.5', 'tax_id' => $company->iva()],
            ];
            $values = ['Synthetic Trading SAS', 'Synthetic Customer SAS', 'billing@synthetic-trading.example', 'purchases@synthetic-customer.example'];

            $invoice = $this->delivered($company, 'invoices', [...$terms, 'lines' => array_slice($items, 0, 3)]);
            $this->measure("ordinary invoice in {$language->value}", $language, $invoice, [...$values, 'Ergonomic office chair', '$ 450.000,00', '7,5', '$ 4.200,50']);

            // Thirty lines, so the PDF has more than one page of them.
            $many = $this->delivered($company, 'invoices', [...$terms, 'lines' => array_map(fn (int $index): array => $items[$index % count($items)], range(0, 29))]);
            $this->measure("ordinary invoice of 30 lines in {$language->value}", $language, $many, [...$values, 'Bottled water, 600 ml, case of 24', '$ 250.000,50', '7,5 %']);

            foreach (['credit-notes' => CreditNoteConcept::PartialReturn->value, 'debit-notes' => DebitNoteConcept::Interest->value] as $path => $concept) {
                $note = $this->delivered($company, $path, [
                    'related_document_id' => $invoice->id,
                    'reason_code' => $concept,
                    'reason_text' => 'Synthetic correction of one line of the invoice.',
                    'lines' => [$items[1]],
                ]);
                $this->measure("ordinary {$note->type->value} in {$language->value}", $language, $note, [...$values, 'Letter paper, 500 sheets', '$ 21.500,00', 'Synthetic correction of one line of the invoice.']);
            }
        }

        $this->assertNothingFound();
    }

    public function test_every_word_of_the_longest_values_is_in_its_place(): void
    {
        foreach (Language::cases() as $language) {
            [$company, $customer, $parties] = $this->longestParties($language);
            $iva = $this->rate('taxes', TaxType::Iva->value, 'Tax one', LongestValues::PERCENT);
            $reducedIva = $this->rate('taxes', TaxType::Iva->value, 'Tax two', '10.0001');
            $inc = $this->rate('taxes', TaxType::Inc->value, 'Tax three', LongestValues::PERCENT);
            $onSubtotal = $this->rate('withholdings', WithholdingType::ReteFuente->value, 'Withholding one', LongestValues::PERCENT);
            $onTax = $this->rate('withholdings', WithholdingType::ReteIva->value, 'Withholding two', LongestValues::PERCENT);
            $perThousand = $this->rate('withholdings', WithholdingType::ReteIca->value, 'Withholding three', LongestValues::PER_THOUSAND);
            // Its amount has as many digits as the others, and the three add up to an amount the document can carry.
            $smallerPerThousand = $this->rate('withholdings', WithholdingType::ReteIca->value, 'Withholding four', '18.101');

            // The invoice: every number of a line at its limit in one line at least, every row of the summary, and the last
            // line brings the total to the largest amount.
            $lines = [
                LargestInvoice::line($language, 1, ['quantity' => LongestValues::DECIMAL, 'unit_price' => '2499.999999', 'discount_rate' => '10.0001', 'tax_id' => $iva]),
                LargestInvoice::line($language, 2, ['quantity' => '1500.000001', 'unit_price' => LongestValues::DECIMAL, 'discount_rate' => LongestValues::PERCENT, 'tax_id' => $reducedIva]),
                LargestInvoice::line($language, 3, ['quantity' => LongestValues::DECIMAL, 'unit_price' => '2199.999999', 'tax_id' => $inc]),
                LargestInvoice::line($language, 4, ['quantity' => '10000', 'unit_price' => '110000780379.599499', 'tax_id' => null]),
            ];
            $notes = LongestValues::sentence('Notes of the invoice', LongestValues::NOTES);
            $invoice = $this->delivered($company, 'invoices', [
                'contact_id' => $customer,
                'payment_form' => PaymentForm::Credit->value,
                'payment_means_code' => LargestInvoice::longest($language, 'payment_means', PaymentMeans::cases()),
                'due_date' => Carbon::now('America/Bogota')->addYear()->toDateString(),
                'notes' => $notes,
                'lines' => $lines,
                'withholding_ids' => [$onSubtotal, $onTax, $smallerPerThousand],
            ]);
            $this->assertSame(LongestValues::AMOUNT, (string) $invoice->payable_amount);
            $this->measure("longest invoice in {$language->value}", $language, $invoice, [
                ...$parties,
                ...$this->texts($lines),
                $notes,
                LongestValues::PREFIX.(LongestValues::NUMBER - 9),
                LongestValues::digits('18764', LongestValues::RESOLUTION),
                LongestValues::DECIMAL_WRITTEN,
                '$ '.LongestValues::DECIMAL_WRITTEN,
                LongestValues::PERCENT_WRITTEN,
                LongestValues::AMOUNT_WRITTEN,
                LongestValues::sentence('Tax one', LongestValues::RATE_NAME),
                LongestValues::sentence('Tax two', LongestValues::RATE_NAME),
                LongestValues::sentence('Tax three', LongestValues::RATE_NAME),
                LongestValues::sentence('Withholding one', LongestValues::RATE_NAME),
                LongestValues::sentence('Withholding two', LongestValues::RATE_NAME),
                LongestValues::sentence('Withholding four', LongestValues::RATE_NAME),
            ]);

            // The credit note: the amount with the longest words, and the longest text of a correction.
            $reason = LongestValues::sentence('Correction of the credit note', LongestValues::REASON);
            $notes = LongestValues::sentence('Notes of the credit note', LongestValues::NOTES);
            $lines = [LargestInvoice::line($language, 1, ['quantity' => '10000', 'unit_price' => $language === Language::English ? '777777777777.777777' : '445445445445.445444', 'tax_id' => null])];
            $this->numbering('credit-notes', LongestValues::PREFIX, LongestValues::NUMBER - 9, LongestValues::NUMBER);
            $credit = $this->delivered($company, 'credit-notes', [
                'related_document_id' => $invoice->id,
                'reason_code' => LargestInvoice::longest($language, 'credit_note_concepts', CreditNoteConcept::cases()),
                'reason_text' => $reason,
                'notes' => $notes,
                'lines' => $lines,
            ]);
            $this->measure("longest credit note in {$language->value}", $language, $credit, [
                ...$parties,
                ...$this->texts($lines),
                $notes,
                $reason,
                $language === Language::English ? '$ 7.777.777.777.777.777,77' : '$ 4.454.454.454.454.454,44',
            ]);

            // The debit note: two withholdings that take more than its total, so its net has a minus sign. The balance of the
            // invoice, less the two notes, still fits in its column, decimal(18, 2) too.
            $reason = LongestValues::sentence('Correction of the debit note', LongestValues::REASON);
            $notes = LongestValues::sentence('Notes of the debit note', LongestValues::NOTES);
            $lines = [
                LargestInvoice::line($language, 1, ['quantity' => LongestValues::DECIMAL, 'unit_price' => '1099.999999', 'tax_id' => null]),
                LargestInvoice::line($language, 2, ['quantity' => '1100.000001', 'unit_price' => LongestValues::DECIMAL, 'tax_id' => null]),
            ];
            $this->numbering('debit-notes', LongestValues::PREFIX, LongestValues::NUMBER - 9, LongestValues::NUMBER);
            $debit = $this->delivered($company, 'debit-notes', [
                'related_document_id' => $invoice->id,
                'reason_code' => LargestInvoice::longest($language, 'debit_note_concepts', DebitNoteConcept::cases()),
                'reason_text' => $reason,
                'notes' => $notes,
                'lines' => $lines,
                'withholding_ids' => [$onSubtotal, $perThousand],
            ]);
            $this->measure("longest debit note in {$language->value}", $language, $debit, [
                ...$parties,
                ...$this->texts($lines),
                $notes,
                $reason,
                LongestValues::PER_THOUSAND_WRITTEN,
                '$ -2.199.975.800.000.000,00',
            ]);
        }

        $this->assertNothingFound();
    }

    #[RunInSeparateProcess]
    public function test_every_word_is_in_its_place_with_as_many_lines_as_a_document_takes(): void
    {
        foreach (Language::cases() as $language) {
            [$company, $customer, $parties] = $this->longestParties($language);

            // Ordinary numbers and descriptions of one line and of several, which leave each line of the document in one row of
            // the table, so the pages end at rows of every height.
            $lines = array_map(fn (int $position): array => [
                'code' => sprintf('P-%03d', $position),
                'description' => LongestValues::sentence("Item {$position}", [20, 45, 80, 120, 260][$position % 5]),
                'unit_code' => UnitOfMeasure::Box->value,
                'quantity' => (string) ($position % 40 + 1),
                'unit_price' => (string) (1250 * $position),
                'discount_rate' => $position % 4 === 0 ? '5' : '0',
                'tax_id' => $position % 3 === 0 ? null : $company->iva(),
            ], range(1, LongestValues::LINES));
            $invoice = $this->delivered($company, 'invoices', [
                'contact_id' => $customer,
                'payment_form' => PaymentForm::Cash->value,
                'payment_means_code' => PaymentMeans::Cash->value,
                'lines' => $lines,
            ]);
            $this->measure("200 ordinary lines, invoice in {$language->value}", $language, $invoice, [...$parties, ...$this->texts($lines)]);
        }

        $this->assertNothingFound();
    }

    /**
     * @return iterable<string, array{Language, bool}>
     */
    public static function largestInvoices(): iterable
    {
        yield 'in English' => [Language::English, false];
        yield 'in Spanish' => [Language::Spanish, false];
        yield 'in the widest letter' => [Language::Spanish, true];
    }

    /**
     * The largest invoice: 200 lines, the most a document takes, with every text at its limit, in words or in the widest letter,
     * with which it takes more pages and more memory. It is drawn with the memory a worker has, the limit PHP starts with and
     * the one the drawing raises it to, and not with the limit of the tests (phpunit.xml). That limit has to be at least a
     * quarter above what it takes: a template that takes more memory fails here before a worker runs out of it.
     */
    #[DataProvider('largestInvoices')]
    #[RunInSeparateProcess]
    public function test_every_word_of_the_largest_invoice_is_in_its_place_with_the_memory_of_a_worker(Language $language, bool $widest): void
    {
        [$company, $customer, $parties] = $this->longestParties($language, $widest);
        $body = LargestInvoice::invoice($language, $customer, $this->created('taxes', LargestInvoice::tax($widest)), $widest);

        $ofTheTests = $this->text(ini_get('memory_limit'));
        $ofAWorker = $this->text(get_cfg_var('memory_limit'));
        ini_set('memory_limit', $ofAWorker);
        $this->assertSame($ofAWorker, ini_get('memory_limit'), 'PHP takes the limit it starts with.');
        memory_reset_peak_usage();
        $invoice = $this->delivered($company, 'invoices', $body);
        $peak = memory_get_peak_usage(true);
        ini_set('memory_limit', $ofTheTests);

        $this->assertLessThanOrEqual(ini_parse_quantity($this->text(config('delivery.pdf_memory_limit'))) / 1.25, $peak, sprintf('The largest invoice took %d MiB: delivery.pdf_memory_limit has to be at least a quarter above that.', intdiv($peak, 1024 ** 2)));
        $this->measure("200 longest lines, invoice in {$language->value}", $language, $invoice, [...$parties, $body['notes'], ...$this->texts($body['lines'])]);
        $this->assertNothingFound();
    }

    public function test_every_word_is_in_its_place_with_a_summary_taller_than_a_page(): void
    {
        foreach (Language::cases() as $language) {
            [$company, $customer, $parties] = $this->longestParties($language);
            $document = [
                'contact_id' => $customer,
                'payment_form' => PaymentForm::Cash->value,
                'payment_means_code' => PaymentMeans::Cash->value,
                'lines' => [['code' => 'P-001', 'description' => 'Ergonomic office chair', 'quantity' => '12', 'unit_price' => '450000', 'tax_id' => $company->iva()]],
            ];

            // The tallest notes: as many lines as they take with a character in each.
            $notes = LongestValues::shortLines();
            $invoice = $this->delivered($company, 'invoices', [...$document, 'notes' => $notes]);
            $this->measure("tallest notes, invoice in {$language->value}", $language, $invoice, [...$parties, $notes]);

            // Totals taller than a page: the API sets no limit to the withholdings of a document.
            $names = array_map(fn (int $number): string => "Withholding {$number}", range(1, 12));
            $withholdings = array_map(fn (string $name): string => $this->rate('withholdings', WithholdingType::ReteFuente->value, $name, '1.5'), $names);
            $invoice = $this->delivered($company, 'invoices', [...$document, 'withholding_ids' => $withholdings]);
            $this->measure("tallest totals, invoice in {$language->value}", $language, $invoice, [...$parties, ...array_map(fn (string $name): string => LongestValues::sentence($name, LongestValues::RATE_NAME), $names)]);
        }

        $this->assertNothingFound();
    }

    public function test_every_word_is_in_its_place_in_the_widest_letter(): void
    {
        foreach (Language::cases() as $language) {
            // The company alone takes more than a page, and so does its customer.
            [$company, $customer, $parties] = $this->longestParties($language, widest: true);
            $names = [LongestValues::widest('Tax', LongestValues::RATE_NAME), LongestValues::widest('Withholding', LongestValues::RATE_NAME)];
            $lines = [[
                ...LargestInvoice::line($language, 1, ['quantity' => LongestValues::DECIMAL, 'unit_price' => '2499.999999', 'discount_rate' => '10.0001', 'tax_id' => $this->created('taxes', ['dian_code' => TaxType::Iva->value, 'name' => $names[0], 'rate' => LongestValues::PERCENT])]),
                'code' => str_repeat('W', LongestValues::CODE),
                'description' => LongestValues::widest('Description', LongestValues::DESCRIPTION),
            ]];
            $notes = LongestValues::widest('Notes', LongestValues::NOTES);
            $invoice = $this->delivered($company, 'invoices', [
                'contact_id' => $customer,
                'payment_form' => PaymentForm::Cash->value,
                'payment_means_code' => PaymentMeans::Cash->value,
                'notes' => $notes,
                'lines' => $lines,
                'withholding_ids' => [$this->created('withholdings', ['dian_code' => WithholdingType::ReteFuente->value, 'name' => $names[1], 'rate' => LongestValues::PERCENT])],
            ]);
            $this->measure("widest letter, invoice in {$language->value}", $language, $invoice, [...$parties, ...$this->texts($lines), ...$names, $notes, str_repeat('W', LongestValues::RESOLUTION)]);
        }

        $this->assertNothingFound();
    }

    /**
     * A company of the language given, with the values given in its profile, through the API.
     *
     * @param  array<string, mixed>  $profile
     */
    private function issuer(Language $language, array $profile): TemporaryCompany
    {
        $company = $this->company();
        $this->signedIn($company->user, $company)
            ->patchJson("/api/v1/companies/{$company->company->id}", [...$profile, 'document_language' => $language->value])
            ->assertOk();
        // The certificate carries the NIT and the name of the company.
        $this->postJson('/api/v1/dian-settings/certificate/test')->assertCreated();
        $company->company->refresh();

        return $company;
    }

    /**
     * A company, its invoice numbering and its customer with every value at its limit, in invented words or in the widest
     * letter; and those of the two parties, as the PDF writes them.
     *
     * @return array{TemporaryCompany, string, list<string>}
     */
    private function longestParties(Language $language, bool $widest = false): array
    {
        $company = $this->issuer($language, LargestInvoice::issuer($language, $widest));
        $customer = $this->created('contacts', LargestInvoice::customer($widest));
        $this->created('number-templates', LargestInvoice::numbering($widest));
        $municipality = LargestInvoice::municipality();

        return [$company, $customer, [
            ...array_values(LargestInvoice::party('Company', $widest)),
            ...array_values(LargestInvoice::party('Customer', $widest)),
            str_repeat('W', LongestValues::IDENTIFICATION),
            "{$municipality->name}, {$municipality->department?->name}",
        ]];
    }

    /**
     * The codes and descriptions of some lines.
     *
     * @param  list<array<string, ?string>>  $lines
     * @return list<string>
     */
    private function texts(array $lines): array
    {
        return array_values(array_filter([...array_column($lines, 'code'), ...array_column($lines, 'description')]));
    }

    /** A tax or a withholding with a name at its limit; its id. */
    private function rate(string $path, string $code, string $name, string $rate): string
    {
        return $this->created($path, ['dian_code' => $code, 'name' => LongestValues::sentence($name, LongestValues::RATE_NAME), 'rate' => $rate]);
    }

    /** The default numbering of the documents of a path, from the first number given to the last one; an invoice's, with its resolution. */
    private function numbering(string $path, string $prefix, int $first, int $last, ?string $resolution = null): void
    {
        $today = Carbon::now('America/Bogota');

        $this->created('number-templates', [
            'document_type' => ['invoices' => 'invoice', 'credit-notes' => 'credit_note', 'debit-notes' => 'debit_note'][$path] ?? $path,
            'prefix' => $prefix,
            'from_number' => $first,
            'to_number' => $last,
            'is_default' => true,
            ...($resolution === null ? [] : [
                'resolution_number' => $resolution,
                'resolution_date' => $today->toDateString(),
                'valid_from' => $today->toDateString(),
                'valid_to' => $today->copy()->addYear()->toDateString(),
                'technical_key' => LongestValues::code('', 40),
            ]),
        ]);
    }

    /**
     * Creates something through the API, as the company signed in, and returns its id.
     *
     * @param  array<string, mixed>  $body
     */
    private function created(string $path, array $body): string
    {
        return $this->text($this->postJson("/api/v1/{$path}", $body)->assertCreated()->json('data.id'));
    }

    /**
     * A document drafted and issued through the API, accepted by the local simulator and delivered.
     *
     * @param  array<string, mixed>  $body
     */
    private function delivered(TemporaryCompany $company, string $path, array $body): Document
    {
        $id = $this->created($path, $body);
        $this->postJson("/api/v1/{$path}/{$id}/issue")->assertOk();
        $this->actingIn($company);
        $document = $this->runChain(Document::query()->findOrFail($id));
        $this->assertSame(ElectronicStatus::Accepted, $document->electronic_status, (string) json_encode($document->dian_messages));
        $this->assertSame(DeliveryStatus::Delivered, $document->delivery_status);

        return $document;
    }

    /**
     * Measures the PDF the delivery stored.
     *
     * @param  list<string>  $given  Values given to the API, as the PDF writes them.
     */
    private function measure(string $name, Language $language, Document $document, array $given): void
    {
        $files = app(DocumentFiles::class);
        $file = $files->find($document, DocumentFileKind::Pdf);
        $this->assertNotNull($file);
        $failures = $language->run(fn (): array => PdfMeasure::failures($files->contents($file), app(InvoiceRepresentationBuilder::class)->build($document), $given, $file->pages));

        if ($failures !== []) {
            $this->found[] = "{$name}, {$document->full_number}, {$file->pages} pages:\n".PdfMeasure::report($failures);
        }
    }

    private function assertNothingFound(): void
    {
        $this->assertSame('', implode("\n", $this->found));
    }
}
