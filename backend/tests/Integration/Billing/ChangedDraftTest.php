<?php

namespace Tests\Integration\Billing;

use App\Modules\Billing\Models\NumberTemplate;
use App\Modules\Billing\Tools\TemporaryCompany;
use App\Modules\Reference\Enums\WithholdingType;
use Closure;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\HttpFoundation\Response;
use Tests\IntegrationTestCase;
use Tests\Support\DocumentRequests;
use Tests\Support\ForcedOrder;

/**
 * A request issues a draft while another one changes it. The change ends first, with a 200, while the issue waits for a row
 * it is about to lock, and the document is issued with that change. With an Idempotency-Key, an issue has already read from
 * the database by then, and a plain read keeps giving its transaction the draft as it was. So the whole request runs again,
 * and reads everything anew. Every value enters through the API.
 */
final class ChangedDraftTest extends IntegrationTestCase
{
    use DocumentRequests, ForcedOrder;

    /**
     * The change replaces the line, and with it the draft's tax, withholding and totals. The response of the issue has what
     * the change left and nothing from before it, and so does the one its key keeps.
     */
    #[DataProvider('waits')]
    public function test_a_document_is_issued_with_the_change_that_ended_while_its_issue_waited(string $path, string $row, bool $keyed): void
    {
        $company = $this->company();

        if ($path === 'credit-notes') {
            $this->noteNumbering($company, $path, 'NC');
        }

        $header = $this->header($company, $path);
        $id = $this->draft($company, $path, [
            'lines' => [$this->line('Synthetic service, as first agreed', '100', $company->iva())],
            'withholding_ids' => [$this->newWithholding($company, WithholdingType::ReteFuente, '4')],
        ]);
        $locked = match ($row) {
            'numbering' => NumberTemplate::query()->where('prefix', 'NC')->firstOrFail()->id,
            'invoice' => $header['related_document_id'],
            default => $id,
        };

        $issue = fn (): array => $this->outcome($this->signedIn($company->user, $company)->postJson("/api/v1/{$path}/{$id}/issue", [], $keyed ? ['Idempotency-Key' => 'synthetic-issue'] : []));

        $answers = $this->inOrder(
            $this->changing($company, $path, $id, ['lines' => [$this->line('Synthetic service, as finally agreed', '250', $company->iva())]]),
            null,
            $issue,
            $this->locking($locked),
        );

        $changed = ['lines' => [['Synthetic service, as finally agreed', '250.00']], 'taxes' => ['47.50'], 'withholdings' => ['10.00'], 'total' => '297.50', 'due' => '287.50'];
        $this->assertSame(
            ['change' => [[200, $changed], 1], 'issue' => [[200, $changed], $keyed ? 2 : 1], 'stored' => $changed],
            ['change' => $answers[0], 'issue' => $answers[1], 'stored' => $this->stored($company, $path, $id)],
        );

        if ($keyed) {
            $this->assertSame([200, $changed], $issue());
        }
    }

    /** @return array<string, array{string, string, bool}> */
    public static function waits(): array
    {
        return [
            'an invoice that waits for its row, with a key' => ['invoices', 'document', true],
            'an invoice that waits for its row, without a key' => ['invoices', 'document', false],
            'a note that waits for its numbering, with a key' => ['credit-notes', 'numbering', true],
            'a note that waits for its numbering, without a key' => ['credit-notes', 'numbering', false],
            'a note that waits for its invoice, with a key' => ['credit-notes', 'invoice', true],
            'a note that waits for its invoice, without a key' => ['credit-notes', 'invoice', false],
            'a note that waits for its row, with a key' => ['credit-notes', 'document', true],
            'a note that waits for its row, without a key' => ['credit-notes', 'document', false],
        ];
    }

    /**
     * An issue with a key runs again and checks what the change left: a withholding sent without lines, the first line of a
     * draft that had none, or no line at all.
     *
     * @param  array{int, mixed}  $answer
     * @param  array<string, mixed>  $stored
     */
    #[DataProvider('changes')]
    public function test_an_invoice_is_checked_as_the_change_left_it(string $what, array $answer, array $stored, int $next): void
    {
        $company = $this->company();
        $line = $this->line('Synthetic service', '100');
        [$lines, $change] = match ($what) {
            'withholding' => [[$line], ['withholding_ids' => [$this->newWithholding($company, WithholdingType::ReteFuente, '4')]]],
            'first line' => [[], ['lines' => [$line]]],
            default => [[$line], ['lines' => []]],
        };
        $id = $this->draft($company, 'invoices', ['lines' => $lines]);

        $answers = $this->inOrder($this->changing($company, 'invoices', $id, $change), null, fn (): array => $this->issueAnswer($company, 'invoices', $id, key: 'synthetic-issue'), $this->locking($id));

        $this->assertSame([[[200, $stored], 1], [$answer, 2]], $answers);
        $this->assertSame([$stored, $next], [$this->stored($company, 'invoices', $id), $company->numbering()->next_number]);
    }

    /** @return array<string, array{string, array{int, mixed}, array<string, mixed>, int}> */
    public static function changes(): array
    {
        $line = [['Synthetic service', '100.00']];

        return [
            'a withholding, and no lines sent' => ['withholding', [200, '100.00'], ['lines' => $line, 'taxes' => [], 'withholdings' => ['4.00'], 'total' => '100.00', 'due' => '96.00'], 2],
            'the first line' => ['first line', [200, '100.00'], ['lines' => $line, 'taxes' => [], 'withholdings' => [], 'total' => '100.00', 'due' => '100.00'], 2],
            'no line left' => ['no line', [422, ['lines' => ['Add at least one line.']]], ['lines' => [], 'taxes' => [], 'withholdings' => [], 'total' => '0.00', 'due' => '0.00'], 1],
        ];
    }

    /**
     * The request that creates a draft holds its numbering when it writes its lines, whose place is right after those of the
     * newest document. The issue of that document locks its lines and then the same numbering. It leaves the place next to
     * them free, so the new draft does not wait for it, and each runs once.
     */
    public function test_an_invoice_is_issued_while_the_next_draft_of_its_numbering_is_created(): void
    {
        $company = $this->company();
        $numbering = $company->numbering()->id;
        $body = [...$this->header($company, 'invoices'), 'number_template_id' => $numbering, 'lines' => [$this->line('Synthetic service', '100')]];
        $id = $this->draft($company, 'invoices', $body);

        $answers = $this->inOrder(
            fn (): array => $this->answer($this->signedIn($company->user, $company)->postJson('/api/v1/invoices', $body)),
            fn (string $query): bool => str_starts_with($query, 'insert into `document_lines`'),
            fn (): array => $this->issueAnswer($company, 'invoices', $id, key: 'synthetic-issue'),
            $this->locking($numbering),
        );

        $this->assertSame([[[201, '100.00'], 1], [[200, '100.00'], 1]], $answers);
    }

    /** @return array<string, string|null> */
    private function line(string $description, string $price, ?string $tax = null): array
    {
        return ['description' => $description, 'quantity' => '1', 'unit_price' => $price, 'tax_id' => $tax];
    }

    /**
     * The request that changes a draft.
     *
     * @param  array<string, mixed>  $body
     * @return Closure(): array{int, mixed}
     */
    private function changing(TemporaryCompany $company, string $path, string $id, array $body): Closure
    {
        return fn (): array => $this->outcome($this->signedIn($company->user, $company)->patchJson("/api/v1/{$path}/{$id}", $body));
    }

    /**
     * What the API gives of a document once both requests have ended.
     *
     * @return array<string, mixed>
     */
    private function stored(TemporaryCompany $company, string $path, string $id): array
    {
        return $this->outcome($this->signedIn($company->user, $company)->getJson("/api/v1/{$path}/{$id}")->assertOk())[1];
    }

    /**
     * The status of a response, and what its document says of its lines, taxes and withholdings, with the totals they make.
     *
     * @param  TestResponse<Response>  $response
     * @return array{int, array<string, mixed>}
     */
    private function outcome(TestResponse $response): array
    {
        $document = $response->json('data');

        return [$response->getStatusCode(), [
            'lines' => array_map(null, (array) data_get($document, 'lines.*.description'), (array) data_get($document, 'lines.*.line_extension_amount')),
            'taxes' => data_get($document, 'taxes.*.tax_amount'),
            'withholdings' => data_get($document, 'withholdings.*.amount'),
            'total' => data_get($document, 'totals.payable_amount'),
            'due' => data_get($document, 'totals.amount_due'),
        ]];
    }
}
