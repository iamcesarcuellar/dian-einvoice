<?php

namespace Tests\Integration\Payments;

use App\Modules\Billing\Models\NumberTemplate;
use App\Modules\Billing\Tools\TemporaryCompany;
use App\Support\Outbox\OutboxEvent;
use Illuminate\Database\Connection;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Tests\IntegrationTestCase;
use Tests\Support\DocumentRequests;
use Tests\Support\NumberingRequests;
use Tests\Support\Parallel;
use Tests\Support\PaymentRequests;

/**
 * Two receipts of a company never have the same full number, the prefix and the number together, and a numbering never
 * gives a number twice. So the receipt numbering is not left pointing at a used number: 422 on next_number, with the first
 * unused number after it when the range has one, as for a document's numbering. A numbering can still come to a used
 * number as it advances. A payment then gets 409: it is not recorded, no invoice changes and the numbering does not move.
 * A numbering with payments is not deleted, and one the company gets on a payment starts after the used numbers. Each
 * message comes in the request's language. Every value enters through the API.
 */
final class ReceiptNumberTest extends IntegrationTestCase
{
    use DocumentRequests, NumberingRequests, PaymentRequests;

    /** How many times a payment and the deletion of its numbering start together. */
    private const int ROUNDS = 6;

    private const array DELETION_REFUSED = [
        'en' => [409, 'This numbering is used by payments. Deactivate it instead.'],
        'es' => [409, 'Hay pagos que usan esta numeración. Mejor desactívala.'],
    ];

    public function test_the_receipt_numbering_goes_back_only_to_an_unused_number(): void
    {
        [$company, $invoice] = $this->payable();
        $numbering = $this->receiptNumbering($company);
        $this->assertSame([201, 'RC1'], $this->pay($company, $invoice));

        // Taken, the change would leave every payment after it with the number of the first one.
        $this->assertSame(
            [[422, ['next_number' => ['The number RC1 is already used. The first unused number after it is 2.']]], [201, 'RC2']],
            [$this->change($company, $numbering, ['next_number' => 1]), $this->pay($company, $invoice)],
        );

        $this->assertRefused($company, $numbering, ['next_number' => 1], 'RC1', 3);
        $this->assertRefused($company, $numbering, ['next_number' => 1, 'to_number' => 2], 'RC1', null);

        // Past the used numbers, or back to one between them.
        $this->assertSame([200, 5], $this->change($company, $numbering, ['next_number' => 5]));
        $this->assertSame([201, 'RC5'], $this->pay($company, $invoice));
        $this->assertSame([200, 3], $this->change($company, $numbering, ['next_number' => 3]));
        $this->assertSame([201, 'RC3'], $this->pay($company, $invoice));

        // The numbers of another company's receipts are not used, nor those of the receipts by a document's numbering.
        $other = $this->company();
        $this->assertSame([200, 3], $this->change($other, $this->receiptNumbering($other), ['next_number' => 3]));
        $this->assertSame([201, 3], $this->change($company, null, [...$this->range('RC', 1, 99), 'next_number' => 3]));
    }

    /** RC and 11 make RC11, and so do RC1 and 1. */
    public function test_a_receipt_numbering_is_not_left_at_a_full_number_of_another(): void
    {
        [$company, $invoice] = $this->payable();
        $this->assertSame([200, 11], $this->change($company, $this->receiptNumbering($company), ['next_number' => 11]));
        $this->assertSame([[201, 'RC11'], [201, 'RC12']], [$this->pay($company, $invoice), $this->pay($company, $invoice)]);

        $this->assertRefused($company, null, $this->range('RC1', 1, 9, 'payment'), 'RC11', 3);
        $this->assertRefused($company, null, $this->range('RC1', 1, 2, 'payment'), 'RC11', null);
        $credit = $this->create($company, $this->range('RC1', 1, 9, 'credit_note'));
        $this->assertRefused($company, $credit, ['document_type' => 'payment'], 'RC11', 3);

        // A prefix can be the start of another: the numbers that are not used are given.
        $this->create($company, [...$this->range('RC1', 1, 9, 'payment'), 'next_number' => 3, 'is_default' => true]);
        $this->assertSame([201, 'RC13'], $this->pay($company, $invoice));
    }

    /** The numbering gave the number with the prefix it had then, and it does not give it again with another one. */
    public function test_a_numbering_with_another_prefix_does_not_give_a_number_again(): void
    {
        [$company, $invoice] = $this->payable();
        $numbering = $this->receiptNumbering($company);
        $this->assertSame([201, 'RC1'], $this->pay($company, $invoice));
        $this->assertSame([200, 4], $this->change($company, $numbering, ['next_number' => 4]));
        $this->assertSame([201, 'RC4'], $this->pay($company, $invoice));

        $this->assertRefused($company, $numbering, ['prefix' => 'RD', 'next_number' => 1], '1', 2);
        $this->assertSame([200, 2], $this->change($company, $numbering, ['prefix' => 'RD', 'next_number' => 2]));
        $this->assertSame([[201, 'RD2'], [201, 'RD3']], [$this->pay($company, $invoice), $this->pay($company, $invoice)]);
        $this->assertNotRecorded($company, $invoice, '4');
    }

    public function test_a_payment_is_not_recorded_with_a_used_number(): void
    {
        [$company, $invoice] = $this->payable();
        $numbering = $this->receiptNumbering($company);
        $this->assertSame([[201, 'RC1'], [201, 'RC2']], [$this->pay($company, $invoice), $this->pay($company, $invoice)]);
        $this->assertSame([200, 4], $this->change($company, $numbering, ['next_number' => 4]));
        $this->assertSame([201, 'RC4'], $this->pay($company, $invoice));
        $this->assertSame([200, 3], $this->change($company, $numbering, ['next_number' => 3]));
        $this->assertSame([201, 'RC3'], $this->pay($company, $invoice));

        // As it advanced, the numbering came to a number it had already given.
        $this->assertNotRecorded($company, $invoice, 'RC4');

        // The key keeps the refusal as its answer. As the message says, the next number corrected, the payment is recorded.
        $this->assertSame([$this->taken('RC4')['en'], null], $this->payWithKey($company, $invoice, 'synthetic-first'));
        $this->assertSame([200, 5], $this->change($company, $numbering, ['next_number' => 5]));
        $this->assertSame([$this->taken('RC4')['en'], 'true'], $this->payWithKey($company, $invoice, 'synthetic-first'));
        $this->assertSame([[201, 'RC5'], null], $this->payWithKey($company, $invoice, 'synthetic-second'));
    }

    /** RC1 pointed at 1 before the other numbering gave RC11, and it still does when it becomes the default. */
    public function test_a_payment_is_not_recorded_with_the_full_number_of_another_numbering(): void
    {
        [$company, $invoice] = $this->payable();
        $short = $this->create($company, $this->range('RC1', 1, 9, 'payment'));
        $this->assertSame([200, 11], $this->change($company, $this->receiptNumbering($company), ['next_number' => 11]));
        $this->assertSame([201, 'RC11'], $this->pay($company, $invoice));
        $this->assertSame([200, 1], $this->change($company, $short, ['is_default' => true]));

        $this->assertNotRecorded($company, $invoice, 'RC11');

        $this->assertSame([200, 2], $this->change($company, $short, ['next_number' => 2]));
        $this->assertSame([201, 'RC12'], $this->pay($company, $invoice));
    }

    public function test_a_numbering_with_payments_is_not_deleted(): void
    {
        [$company, $invoice] = $this->payable();
        $numbering = $this->receiptNumbering($company);
        $this->assertSame([201, 'RC1'], $this->pay($company, $invoice));

        // Deleted, it would leave the next payment to a new numbering that gives the first number again.
        $this->assertSame([self::DELETION_REFUSED['en'], [201, 'RC2']], [$this->remove($company, $numbering), $this->pay($company, $invoice)]);

        // A voided payment keeps its number, and the numbering its payments, whatever it numbers next.
        $api = $this->signedIn($company->user, $company);
        $payments = $api->getJson('/api/v1/payments')->assertOk()->assertJsonCount(2, 'data');

        foreach ([$payments->json('data.0.id'), $payments->json('data.1.id')] as $payment) {
            $api->postJson("/api/v1/payments/{$this->text($payment)}/void", ['reason' => 'Synthetic payment recorded twice by mistake'])->assertOk();
        }

        $this->assertRefused($company, $numbering, ['next_number' => 1], 'RC1', 3);
        $this->assertSame([200, 3], $this->change($company, $numbering, ['document_type' => 'credit_note']));
        $state = fn (): array => [$api->getJson('/api/v1/number-templates')->assertOk()->json('data'), $this->taxpayerChanges($company)];
        $before = $state();
        $this->assertSame(self::DELETION_REFUSED, ['en' => $this->remove($company, $numbering), 'es' => $this->remove($company, $numbering, 'es')]);
        $this->assertSame($before, $state());
    }

    /**
     * Without a default numbering, a payment gets the company a new one of the prefix RC. It starts after the last number
     * that a receipt has with that prefix, so it does not come to a used one as it advances.
     */
    public function test_the_numbering_a_payment_creates_starts_after_the_used_numbers(): void
    {
        [$company, $invoice] = $this->payable();
        $first = $this->receiptNumbering($company);
        $this->assertSame([201, 'RC1'], $this->pay($company, $invoice));
        $this->assertSame([200, 3], $this->change($company, $first, ['next_number' => 3]));
        $this->assertSame([201, 'RC3'], $this->pay($company, $invoice));
        $this->assertSame([200, 4], $this->change($company, $first, ['is_default' => false]));

        $this->assertSame([[201, 'RC4'], [201, 'RC5']], [$this->pay($company, $invoice), $this->pay($company, $invoice)]);
        $this->assertNotSame($first, $this->receiptNumbering($company));

        // A numbering without payments is deleted, the default one too.
        $unused = $this->create($company, [...$this->range('RX', 1, 99, 'payment'), 'is_default' => true]);
        $this->assertSame([204, null], $this->remove($company, $unused));
        $this->assertSame([201, 'RC6'], $this->pay($company, $invoice));

        // RC1 and 9 make RC19, a number of its range. RC9 and 99999999 make one that is not.
        foreach ([['RC1', 9, 'RC19'], ['RC9', 99_999_999, 'RC999999999']] as [$prefix, $number, $receipt]) {
            $other = $this->create($company, [...$this->range($prefix, $number, $number + 1, 'payment'), 'is_default' => true]);
            $this->assertSame([201, $receipt], $this->pay($company, $invoice));
            $this->assertSame([200, $number + 1], $this->change($company, $other, ['is_default' => false]));
        }

        $this->assertSame([201, 'RC20'], $this->pay($company, $invoice));
    }

    /**
     * Whichever comes first, the other one waits for it: the numbering stays with the payment that took its number, or it is
     * gone and the payment gets a new one.
     */
    public function test_a_numbering_is_not_deleted_under_the_payment_that_takes_its_number(): void
    {
        [$company, $invoice] = $this->payable();
        $deleted = 0;

        for ($round = 0; $round < self::ROUNDS; $round++) {
            $numbering = $this->create($company, [...$this->range("R{$round}", 1, 9, 'payment'), 'is_default' => true]);
            $answers = array_column(Parallel::run(2, fn (int $index): array => $index === 0 ? $this->pay($company, $invoice) : $this->remove($company, $numbering)), 'value');
            $kept = NumberTemplate::query()->whereKey($numbering)->exists();

            $this->assertSame($kept
                ? [[201, "R{$round}1"], self::DELETION_REFUSED['en']]
                : [[201, 'RC'.++$deleted], [204, null]], $answers, "Round {$round}");
        }
    }

    /**
     * A payment locks its numbering through the index of the ranges by type, and then the range. A deletion that locked the
     * range first would wait for the payment at the index, and the payment for the deletion at the range. A request with an
     * Idempotency-Key, which the web app sends with every payment, does not run again after such a deadlock.
     *
     * Here the deletion holds its numbering and is about to remove it when the payment asks for it: each process tells the
     * other through a socket. The payment first asks without waiting, so it holds all it can of the numbering before the
     * deletion goes on.
     */
    public function test_a_payment_waits_for_the_deletion_of_its_numbering(): void
    {
        [$company, $invoice] = $this->payable();
        $numbering = $this->receiptNumbering($company);
        $sockets = stream_socket_pair(STREAM_PF_UNIX, STREAM_SOCK_STREAM, 0);
        $this->assertIsArray($sockets);
        [$deletion, $payment] = $sockets;
        // Only if the other process fails before it says anything.
        stream_set_timeout($deletion, 30);
        stream_set_timeout($payment, 30);

        $outcomes = Parallel::run(2, function (int $index) use ($company, $invoice, $numbering, $deletion, $payment): array {
            $reached = false;

            DB::connection()->beforeExecuting(function (string $query, array $bindings, Connection $connection) use ($index, $deletion, $payment, &$reached): void {
                if ($reached || ! str_contains($query, 'number_templates') || ! ($index === 0 ? str_starts_with($query, 'delete') : str_ends_with($query, 'for update'))) {
                    return;
                }

                $reached = true;

                if ($index === 0) {
                    fwrite($deletion, '.');
                    fread($deletion, 1);

                    return;
                }

                fread($payment, 1);

                try {
                    $connection->select("{$query} nowait", $bindings);
                } catch (QueryException) {
                    // The deletion holds the numbering, as expected.
                }

                fwrite($payment, '.');
            });

            return $index === 0 ? $this->remove($company, $numbering) : $this->payWithKey($company, $invoice, 'synthetic-payment');
        });

        $this->assertSame([[204, null], [[201, 'RC1'], null]], array_column($outcomes, 'value'));
    }

    /**
     * Deletes the numbering; the status of the response, with its detail when it is refused.
     *
     * @return array{int, mixed}
     */
    private function remove(TemporaryCompany $company, string $numbering, string $language = 'en'): array
    {
        $response = $this->signedIn($company->user, $company)->deleteJson("/api/v1/number-templates/{$numbering}", [], ['Accept-Language' => $language]);

        return [$response->getStatusCode(), $response->isSuccessful() ? null : $response->json('detail')];
    }

    /**
     * The refusal of a payment whose number another receipt has, by the language of the request.
     *
     * @return array{en: array{int, string}, es: array{int, string}}
     */
    private function taken(string $number): array
    {
        return [
            'en' => [409, "The number {$number} already belongs to another receipt. Correct the payment receipt numbering's next number in Settings → Numbering, and record the payment again."],
            'es' => [409, "El número {$number} ya lo lleva otro recibo de caja. Corrige el siguiente número de la numeración de los recibos de caja en Configuración → Numeración y registra el pago otra vez."],
        ];
    }

    /** The payment gets 409 in each language. No payment is recorded, and the invoice, the numberings and the events stay as they were. */
    private function assertNotRecorded(TemporaryCompany $company, string $invoice, string $number): void
    {
        $api = $this->signedIn($company->user, $company);
        $state = fn (): array => [
            ...array_map(fn (string $path): mixed => $api->getJson("/api/v1/{$path}")->assertOk()->json('data'), ['payments', "invoices/{$invoice}", 'number-templates']),
            OutboxEvent::query()->where('company_id', $company->company->id)->count(),
        ];
        $before = $state();

        $this->assertSame($this->taken($number), ['en' => $this->pay($company, $invoice), 'es' => $this->pay($company, $invoice, 'es')]);
        $this->assertSame($before, $state());
    }
}
