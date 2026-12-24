<?php

namespace Tests\Integration\Billing;

use App\Modules\Billing\Enums\DocumentStatus;
use App\Modules\Billing\Enums\ElectronicStatus;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Models\NumberTemplate;
use App\Modules\Billing\Tools\TemporaryCompany;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\IntegrationTestCase;
use Tests\Support\DocumentRequests;
use Tests\Support\NumberingRequests;
use Tests\Support\Parallel;

/**
 * The full number of a document is a prefix and a number together, so two numberings can make the same one: A and 123, A1
 * and 23. Two documents of a company with the same type never have it. The second one gets 409, stays a draft and takes no
 * number, and nothing of the first one changes, its signed XML included. A numbering is not left pointing at such a number
 * either: 422 on next_number. Both messages come in the request's language, and no prefix is refused for being the start of
 * another. Every value enters through the API.
 */
final class RepeatedFullNumberTest extends IntegrationTestCase
{
    use DocumentRequests, NumberingRequests;

    /** Pairs of numberings that issue at the same time, each pair at one full number, and how many times over. */
    private const int PAIRS = 6;

    private const int ROUNDS = 4;

    /** The two documents have different values, so only the number can stop the second one. */
    #[DataProvider('documents')]
    public function test_a_document_does_not_take_the_full_number_of_another(string $path, string $type): void
    {
        $company = $this->company();
        [$long, $short] = $this->pair($company, $type);
        $first = $this->draft($company, $path, $this->body($long, '100'));
        $second = $this->draft($company, $path, $this->body($short, '200'));
        $this->assertSame([200, '100.00'], $this->issueAnswer($company, $path, $first));
        $this->assertSame(['A123', ElectronicStatus::Accepted], $this->chained($first));
        $before = $this->served($company, $path, $first);

        // If it were issued, its chain would leave its XML in the place of the first one's.
        $answer = $this->issueAnswer($company, $path, $second);
        $this->chained($second);
        $this->assertSame([$this->taken('A123')['en'], $before], [$answer, $this->served($company, $path, $first)]);
        $this->assertNotIssued($company, $path, $second, $this->taken('A123'));

        // As the message says: the next number corrected, the document is issued.
        $this->assertSame([200, 24], $this->change($company, $short, ['next_number' => 24]));
        $this->assertSame([200, '200.00'], $this->issueAnswer($company, $path, $second));
        $this->assertSame(['A124', ElectronicStatus::Accepted], $this->chained($second));
        $this->assertSame($before['xml'], $this->served($company, $path, $first)['xml']);
    }

    /**
     * With the same values, customer and second, two notes with one full number have one CUDE too, and so do two invoices
     * with one CUFE when their numberings share a technical key. The message still speaks of the number: another second
     * changes only the code.
     */
    #[DataProvider('documents')]
    public function test_the_message_speaks_of_the_number_in_the_same_second_too(string $path, string $type): void
    {
        $company = $this->company();
        $numberings = $this->pair($company, $type);
        $drafts = array_map(fn (string $numbering): string => $this->draft($company, $path, $this->body($numbering, '100')), $numberings);
        Carbon::setTestNow(Carbon::now());

        $this->assertSame([200, '100.00'], $this->issueAnswer($company, $path, $drafts[0]));
        $this->assertNotIssued($company, $path, $drafts[1], $this->taken('A123'));
    }

    /** @return array<string, array{string, string}> */
    public static function documents(): array
    {
        return ['an invoice' => ['invoices', 'invoice'], 'a credit note' => ['credit-notes', 'credit_note'], 'a debit note' => ['debit-notes', 'debit_note']];
    }

    /**
     * Whichever of the two comes first, the other one is refused, and its numbering stays where it was. Its next number
     * corrected, both numberings of the pair point at one full number again, for the next round.
     */
    public function test_of_two_invoices_issued_at_the_same_time_with_one_full_number_only_one_is_issued(): void
    {
        $company = $this->company();
        // P0 and 123 make the full number of P01 and 23, P1 and 123 that of P11 and 23, and so on.
        $numberings = array_merge(...array_map(fn (int $pair): array => $this->pair($company, 'invoice', "P{$pair}"), range(0, self::PAIRS - 1)));
        $price = fn (int $index): string => $index % 2 === 0 ? '100.00' : '101.00';
        $draft = fn (int $index): string => $this->draft($company, 'invoices', $this->body($numberings[$index], $price($index)));
        $drafts = array_map($draft, array_keys($numberings));
        $numbers = [];

        for ($round = 0; $round < self::ROUNDS; $round++) {
            $answers = array_column(Parallel::run(count($drafts), fn (int $index): array => $this->issueAnswer($company, 'invoices', $drafts[$index])), 'value');

            for ($pair = 0; $pair < self::PAIRS; $pair++) {
                $numbers[] = $number = "P{$pair}".(123 + $round);
                $two = [2 * $pair, 2 * $pair + 1];
                [$issued, $refused] = $answers[$two[0]] === [200, $price($two[0])] ? $two : array_reverse($two);
                $this->assertSame([[200, $price($issued)], $this->taken($number)['en']], [$answers[$issued], $answers[$refused]], "{$number}, round {$round}");

                $next = ($refused % 2 === 0 ? 123 : 23) + $round;
                $this->assertSame($next, NumberTemplate::query()->findOrFail($numberings[$refused])->next_number);
                $this->assertSame([200, $next + 1], $this->change($company, $numberings[$refused], ['next_number' => $next + 1]));
                $drafts[$issued] = $draft($issued);
            }
        }

        // Each full number once, in one document of each pair for each round.
        $this->assertEqualsCanonicalizing($numbers, Document::query()->where('status', DocumentStatus::Issued)->pluck('full_number')->all());
    }

    /** Two groups of three numberings, each group at one full number, three times over, with an Idempotency-Key. */
    public function test_of_three_invoices_issued_at_the_same_time_with_one_full_number_only_one_is_issued(): void
    {
        $company = $this->company();
        $numberings = [...$this->three($company, 'invoice', 'P0'), ...$this->three($company, 'invoice', 'P1')];
        $draft = fn (int $index): string => $this->draft($company, 'invoices', $this->body($numberings[$index], '100'));
        $drafts = array_map($draft, array_keys($numberings));
        $numbers = [];

        for ($round = 0; $round < 3; $round++) {
            $answers = array_column(Parallel::run(count($drafts), fn (int $index): array => $this->issueAnswer($company, 'invoices', $drafts[$index], key: "synthetic-{$round}-{$index}")), 'value');

            foreach (['P0', 'P1'] as $group => $prefix) {
                $numbers[] = $number = $prefix.(1234 + $round);
                $three = array_slice($answers, 3 * $group, 3);
                $issued = (int) array_search([200, '100.00'], $three, true);
                $this->assertSame(array_replace(array_fill(0, 3, $this->taken($number)['en']), [$issued => [200, '100.00']]), $three, "{$number}, round {$round}");

                foreach ([1234, 234, 34] as $place => $next) {
                    $index = 3 * $group + $place;

                    if ($place === $issued) {
                        $drafts[$index] = $draft($index);

                        continue;
                    }

                    $this->assertSame($next + $round, NumberTemplate::query()->findOrFail($numberings[$index])->next_number);
                    $this->assertSame([200, $next + $round + 1], $this->change($company, $numberings[$index], ['next_number' => $next + $round + 1]));
                }
            }
        }

        $this->assertEqualsCanonicalizing($numbers, Document::query()->where('status', DocumentStatus::Issued)->pluck('full_number')->all());
    }

    /**
     * The first of three credit notes takes the number and gives it back, because a debit note of the same second has its
     * CUDE: each process tells the others through a socket. The other two waited for the number, and now both go for it. One
     * is issued. The other gets 409, and never 500: when the database ends it for a deadlock, its request runs again.
     */
    public function test_a_full_number_given_back_goes_to_only_one_of_the_two_that_wait_for_it(): void
    {
        $company = $this->company();
        [$long, $middle, $short] = $this->three($company, 'credit_note', 'A');
        $debits = $this->create($company, [...$this->range('A', 1, 9999, 'debit_note'), 'next_number' => 1234]);
        // Each note has an invoice of its own, so only the number can make one wait for another.
        $note = fn (string $path, string $numbering, string $price): string => $this->draft($company, $path, [
            ...$this->body($numbering, $price),
            'related_document_id' => $this->accepted($company, 'invoices', ['lines' => $this->body($numbering, '1000')['lines']])->id,
        ]);
        $notes = [$note('credit-notes', $long, '100'), $note('credit-notes', $middle, '101'), $note('credit-notes', $short, '102')];
        $debit = $note('debit-notes', $debits, '100');
        Carbon::setTestNow(Carbon::now());
        $this->assertSame([200, '100.00'], $this->issueAnswer($company, 'debit-notes', $debit));

        $sockets = array_map(function (): array {
            $pair = stream_socket_pair(STREAM_PF_UNIX, STREAM_SOCK_STREAM, 0);
            $this->assertIsArray($pair);
            // Only if another process fails before it says anything.
            array_map(fn ($socket): bool => stream_set_timeout($socket, 30), $pair);

            return $pair;
        }, [1, 2]);

        $answers = array_column(Parallel::run(3, function (int $index) use ($company, $notes, $sockets): array {
            $reached = false;

            DB::connection()->beforeExecuting(function (string $query) use ($index, $sockets, &$reached): void {
                // The first one has the number and is about to save its CUDE; each of the others is about to save the number.
                if ($reached || ! str_starts_with($query, 'update `documents`') || ! str_contains($query, $index === 0 ? '`cufe` = ?' : '`full_number` = ?')) {
                    return;
                }

                $reached = true;

                if ($index > 0) {
                    fwrite($sockets[$index - 1][1], '.');

                    return;
                }

                foreach ($sockets as [$first]) {
                    fwrite($first, '.');
                }

                foreach ($sockets as [$first]) {
                    fread($first, 1);
                }
            });

            if ($index > 0) {
                fread($sockets[$index - 1][1], 1);
            }

            return $this->issueAnswer($company, 'credit-notes', $notes[$index], key: "synthetic-{$index}");
        }), 'value');

        $first = array_shift($answers);
        $this->assertSame([409, 'Another document was just issued with the same number, A1234, in the same second and with the same values. Issue this one again.'], $first);
        $this->assertContains($answers, [[[200, '101.00'], $this->taken('A1234')['en']], [$this->taken('A1234')['en'], [200, '102.00']]]);
        $this->assertSame(['A1234'], Document::query()->whereKey($notes)->where('status', DocumentStatus::Issued)->pluck('full_number')->all());
    }

    /** As the refusal of a repeated CUDE: the key keeps it as its answer, so the document is issued with a new one. */
    public function test_the_refusal_is_kept_with_its_idempotency_key(): void
    {
        $company = $this->company();
        [$long, $short] = $this->pair($company, 'invoice');
        $this->assertSame([200, '100.00'], $this->issueAnswer($company, 'invoices', $this->draft($company, 'invoices', $this->body($long, '100'))));
        $draft = $this->draft($company, 'invoices', $this->body($short, '200'));
        $issue = function (string $key) use ($company, $draft): array {
            $response = $this->signedIn($company->user, $company)->postJson("/api/v1/invoices/{$draft}/issue", [], ['Idempotency-Key' => $key]);

            return [$this->answer($response), $response->headers->get('Idempotent-Replayed')];
        };

        $this->assertSame([$this->taken('A123')['en'], null], $issue('synthetic-first'));
        $this->assertSame([200, 24], $this->change($company, $short, ['next_number' => 24]));
        $this->assertSame([$this->taken('A123')['en'], 'true'], $issue('synthetic-first'));
        $this->assertSame([[200, '200.00'], null], $issue('synthetic-second'));
    }

    /** FE1 and 1 make FE11, the other prefix, and FE11 and 2 make FE112: no number is repeated. */
    public function test_a_prefix_can_be_the_start_of_another(): void
    {
        $company = $this->company();
        $numberings = [
            'FE11' => $this->create($company, $this->range('FE1', 1, 9)),
            'FE112' => $this->create($company, [...$this->range('FE11', 1, 9), 'next_number' => 2]),
        ];

        foreach ($numberings as $number => $numbering) {
            $draft = $this->draft($company, 'invoices', $this->body($numbering, '100'));
            $this->assertSame([200, '100.00'], $this->issueAnswer($company, 'invoices', $draft));
            $this->assertSame([$number, ElectronicStatus::Accepted], $this->chained($draft));
        }
    }

    public function test_a_numbering_is_not_left_at_the_full_number_of_a_document_with_another_prefix(): void
    {
        $company = $this->company();
        $issue = fn (string $numbering): array => $this->issueAnswer($company, 'invoices', $this->draft($company, 'invoices', $this->body($numbering, '100')));
        $long = $this->create($company, [...$this->range('A', 1, 999), 'next_number' => 123]);
        $this->assertSame([[200, '100.00'], [200, '100.00']], [$issue($long), $issue($long)]);

        // A new one. A124 is used too, and A1 and 25 make the first unused number.
        $short = $this->range('A1', 1, 99);
        $this->assertRefused($company, null, [...$short, 'next_number' => 23], 'A123', 25);
        $this->assertRefused($company, null, [...$short, 'to_number' => 24, 'next_number' => 23], 'A123', null);
        $this->assertRefused($company, null, $this->range('A12', 3, 9), 'A123', 5);

        // The numbers in a row can be of several prefixes: A125 is of A1.
        $short = $this->create($company, [...$short, 'from_number' => 25, 'next_number' => 25]);
        $this->assertSame([200, '100.00'], $issue($short));
        $this->assertRefused($company, $long, ['next_number' => 124], 'A124', 126);

        // A change of prefix, and one of type.
        $other = $this->create($company, [...$this->range('B', 1, 24), 'next_number' => 24]);
        $this->assertRefused($company, $other, ['prefix' => 'A1'], 'A124', null);
        $note = $this->create($company, [...$this->range('A12', 1, 9, 'credit_note'), 'next_number' => 4]);
        $this->assertRefused($company, $note, $this->range('A12', 1, 9), 'A124', 6);

        // Not the number of a document: another prefix makes it another number, or the document is of another company.
        $this->assertSame([201, 124], $this->change($company, null, [...$this->range('C', 1, 999), 'next_number' => 124]));
        $this->assertSame([201, 23], $this->change($this->company(), null, [...$this->range('A1', 1, 99), 'next_number' => 23]));
    }

    /**
     * Two numberings of a type whose next numbers make one full number: a prefix of its own and 123, and that prefix with a
     * 1 after it and 23. Two of invoices share their technical key.
     *
     * @return array{string, string}
     */
    private function pair(TemporaryCompany $company, string $type, string $prefix = 'A'): array
    {
        $long = $this->range($prefix, 1, 999, $type);
        $short = $this->range("{$prefix}1", 1, 99, $type);

        return [
            $this->create($company, [...$long, 'next_number' => 123]),
            $this->create($company, [...$short, 'next_number' => 23, 'technical_key' => $long['technical_key'] ?? null]),
        ];
    }

    /**
     * Three numberings of a type whose next numbers make one full number: a prefix and 1234, that prefix with a 1 after it
     * and 234, and with a 12 after it and 34.
     *
     * @return array{string, string, string}
     */
    private function three(TemporaryCompany $company, string $type, string $prefix): array
    {
        return [
            $this->create($company, [...$this->range($prefix, 1, 9999, $type), 'next_number' => 1234]),
            $this->create($company, [...$this->range("{$prefix}1", 1, 999, $type), 'next_number' => 234]),
            $this->create($company, [...$this->range("{$prefix}12", 1, 99, $type), 'next_number' => 34]),
        ];
    }

    /**
     * One line of the price given, in the numbering given.
     *
     * @return array<string, mixed>
     */
    private function body(string $numbering, string $price): array
    {
        return ['number_template_id' => $numbering, 'lines' => [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => $price, 'tax_id' => null]]];
    }

    /**
     * Runs the document's chain, when it has one; its full number and its electronic status.
     *
     * @return array{string|null, ElectronicStatus|null}
     */
    private function chained(string $id): array
    {
        $document = $this->runChain(Document::query()->findOrFail($id));

        return [$document->full_number, $document->electronic_status];
    }

    /**
     * What the API serves of an issued document: its data, and the SHA-256 of its signed XML.
     *
     * @return array{data: mixed, xml: string}
     */
    private function served(TemporaryCompany $company, string $path, string $id): array
    {
        $api = $this->signedIn($company->user, $company);

        return [
            'data' => $api->getJson("/api/v1/{$path}/{$id}")->assertOk()->json('data'),
            'xml' => hash('sha256', (string) $api->get("/api/v1/{$path}/{$id}/xml")->assertOk()->getContent()),
        ];
    }

    /**
     * What issuing gets when a document of another numbering has the number.
     *
     * @return array{en: array{int, string}, es: array{int, string}}
     */
    private function taken(string $number): array
    {
        return [
            'en' => [409, "The number {$number} already belongs to a document of another numbering. Correct this numbering's next number in Settings → Numbering, and issue this document again."],
            'es' => [409, "El número {$number} ya lo lleva un documento de otra numeración. Corrige el siguiente número de esta numeración en Configuración → Numeración y emite este documento otra vez."],
        ];
    }
}
