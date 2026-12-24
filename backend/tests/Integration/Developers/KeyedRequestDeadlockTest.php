<?php

namespace Tests\Integration\Developers;

use App\Http\ApiMiddleware;
use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Models\DocumentEvent;
use App\Modules\Billing\Models\NumberTemplate;
use App\Modules\Billing\Tools\TemporaryCompany;
use App\Modules\Developers\Models\ApiKey;
use App\Modules\Dian\Models\SigningCertificate;
use App\Modules\Payments\Models\Payment;
use App\Support\Keys\KeyStore;
use App\Support\Outbox\OutboxEvent;
use Illuminate\Http\UploadedFile;
use Illuminate\Log\Events\MessageLogged;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Route;
use Illuminate\Testing\TestResponse;
use RuntimeException;
use Symfony\Component\HttpFoundation\Response;
use Tests\IntegrationTestCase;
use Tests\Support\DocumentRequests;
use Tests\Support\Parallel;
use Tests\Support\SpoilsItsRequest;

/**
 * A request with an Idempotency-Key that the database ends for a deadlock runs again whole, up to five attempts in all, and
 * does its work once. A deadlock here is MySQL's message, thrown in place of a query, which is nearly always the one that
 * keeps the response with the key: the last of the transaction, when the attempt had done all its work. Every value enters
 * through the API.
 */
final class KeyedRequestDeadlockTest extends IntegrationTestCase
{
    use DocumentRequests;

    private const string DEADLOCK = SpoilsItsRequest::DEADLOCK;

    /** How the query that keeps the response with the key starts. */
    private const string LAST_QUERY = 'update `idempotency_keys` set `status`';

    private const array LINES = [['description' => 'Synthetic consulting service', 'quantity' => '1', 'unit_price' => '100', 'tax_id' => null]];

    /** How the query that fails starts. */
    private string $query = self::LAST_QUERY;

    /** @var list<string> What the next attempts end in, when they get to that query. */
    private array $failures = [];

    /** The attempts that got to it. */
    private int $attempts = 0;

    /** @var list<string> The events in the log, in order. */
    private array $logged = [];

    protected function setUp(): void
    {
        parent::setUp();

        // The channel of the tests leaves out what is below a warning. This one takes every line, and writes none.
        config(['logging.default' => 'null']);
        Log::listen(function (MessageLogged $line): void {
            $event = $line->context['event'] ?? null;
            $this->logged[] = is_string($event) ? $event : $line->message;
        });

        DB::connection()->beforeExecuting(function (string $query): void {
            if (! str_starts_with($query, $this->query)) {
                return;
            }

            $this->attempts++;
            $failure = array_shift($this->failures);

            if ($failure !== null) {
                throw new RuntimeException($failure);
            }
        });
    }

    /**
     * An invoice drafted, issued and paid leaves the same when each request runs five times as when it runs once. So does the
     * log, where a metric counts the documents issued: an attempt that the database ended issued none.
     */
    public function test_a_request_does_its_work_once_however_many_times_it_runs(): void
    {
        $once = $this->sale(0);

        $this->assertSame($once, $this->sale(4));
        $this->assertSame(['TST1'], $once['invoices']);
        $this->assertSame(['RC1'], $once['receipts']);
        $this->assertSame('90.00', $once['balance']);
        $this->assertCount(1, array_keys($once['log'], 'document.issued', true));
    }

    /**
     * The database frees the row of the key when it ends an attempt. Another request with the same key arrives then, before
     * the next attempt begins: each process tells the other through a socket.
     */
    public function test_another_request_with_the_key_does_not_run_between_two_attempts(): void
    {
        $company = $this->company();
        $draft = $this->draft($company, 'invoices', ['lines' => self::LINES]);
        $issue = function () use ($company, $draft): array {
            $response = $this->signedIn($company->user, $company)->postJson("/api/v1/invoices/{$draft}/issue", [], ['Idempotency-Key' => 'synthetic-issue']);

            return [$response->getStatusCode(), $response->headers->get('Idempotent-Replayed')];
        };
        $sockets = stream_socket_pair(STREAM_PF_UNIX, STREAM_SOCK_STREAM, 0);
        $this->assertIsArray($sockets);
        [$first, $second] = $sockets;
        // Only if the other process fails before it says anything.
        stream_set_timeout($first, 30);
        stream_set_timeout($second, 30);

        $outcomes = Parallel::run(2, function (int $index) use ($issue, $first, $second): array {
            if ($index === 1) {
                fread($second, 1);
                $answer = $issue();
                fwrite($second, '.');

                return $answer;
            }

            $this->failures = [self::DEADLOCK];
            $this->attempts = 0;
            $told = false;
            DB::connection()->beforeStartingTransaction(function () use ($first, &$told): void {
                if ($this->attempts === 1 && ! $told) {
                    $told = true;
                    fwrite($first, '.');
                    fread($first, 1);
                }
            });

            return $issue();
        });

        $this->assertSame([[200, null], [409, null]], array_column($outcomes, 'value'));
        $this->assertSame([200, 'true'], $issue());
        $this->actingIn($company);
        $this->assertSame([2, 1], [$company->numbering()->next_number, OutboxEvent::query()->where('aggregate_id', $draft)->count()]);
    }

    /** What the reverted attempt changed in memory would be the contact's new name, a changed input and a used controller. */
    public function test_an_attempt_starts_from_the_request_as_it_came(): void
    {
        Route::post('api/v1/synthetic-contacts/{contact}', SpoilsItsRequest::class)->middleware(['api', ...ApiMiddleware::TENANT]);
        SpoilsItsRequest::$found = [];
        $company = $this->company();
        $contact = $company->customer();
        $found = [['note' => 'Synthetic note'], $contact->legal_name, 1];

        $this->signedIn($company->user, $company)
            ->postJson("/api/v1/synthetic-contacts/{$contact->id}", ['note' => 'Synthetic note'], ['Idempotency-Key' => 'synthetic-note'])
            ->assertOk()
            ->assertExactJson(['data' => ['attempt' => 2]]);

        $this->assertSame([$found, $found], SpoilsItsRequest::$found);
        $this->assertSame('Changed by attempt 2', $contact->refresh()->legal_name);
    }

    /** The key of the reverted attempt was already revoked in memory. */
    public function test_an_api_key_revoked_by_a_request_that_runs_again_is_revoked(): void
    {
        $company = $this->company();
        $key = $this->text($this->signedIn($company->user, $company)->postJson('/api/v1/api-keys', ['name' => 'Synthetic key', 'level' => 'read_only'])->assertCreated()->json('data.id'));

        $this->keyed($company, "api-keys/{$key}/revoke", [], 1);

        $this->assertNotNull(ApiKey::query()->findOrFail($key)->revoked_at);
    }

    /** As in an issue without a key, a wait for a lock that runs out counts as a deadlock. */
    public function test_a_request_whose_wait_for_a_lock_runs_out_runs_again(): void
    {
        $company = $this->company();
        $this->failures = ['SQLSTATE[HY000]: General error: 1205 Lock wait timeout exceeded; try restarting transaction'];

        $this->signedIn($company->user, $company)
            ->postJson('/api/v1/invoices', [...$this->header($company, 'invoices'), 'lines' => self::LINES], ['Idempotency-Key' => 'synthetic-draft'])
            ->assertCreated();

        $this->assertSame([2, 1], [$this->attempts, Document::query()->count()]);
    }

    /** The cause comes while the request does its work, or once it is done, when its response is kept. */
    public function test_a_request_that_ends_for_another_cause_runs_once(): void
    {
        $company = $this->company();
        $body = [...$this->header($company, 'invoices'), 'lines' => self::LINES];

        foreach (['insert into `documents`', self::LAST_QUERY] as $drafts => $query) {
            [$this->query, $this->failures, $this->attempts] = [$query, ['Synthetic failure'], 0];
            $send = fn (): TestResponse => $this->signedIn($company->user, $company)->postJson('/api/v1/invoices', $body, ['Idempotency-Key' => "synthetic-draft-{$drafts}"]);

            $send()->assertStatus(500);
            $this->assertSame([1, $drafts], [$this->attempts, Document::query()->count()], $query);

            $send()->assertCreated();
            $this->assertSame([2, $drafts + 1], [$this->attempts, Document::query()->count()], $query);
        }
    }

    /** The key store encrypts a new signing certificate with a key that it asks KMS for, in the emulated cloud and in production. */
    public function test_a_request_that_calls_another_service_before_its_commit_runs_once(): void
    {
        $company = $this->company();
        $current = fn (): SigningCertificate => SigningCertificate::current() ?? $this->fail('The company has no certificate.');
        $bundle = app(KeyStore::class)->get($current()->key_reference);
        $requests = [
            'certificate/test' => [],
            'certificate' => ['file' => UploadedFile::fake()->createWithContent('signing.p12', $bundle->pkcs12), 'password' => $bundle->password],
        ];

        foreach ($requests as $path => $body) {
            $before = $current()->id;
            $send = fn (): TestResponse => $this->signedIn($company->user, $company)->post("/api/v1/dian-settings/{$path}", $body, ['Idempotency-Key' => "synthetic-{$path}"]);

            [$this->failures, $this->attempts] = [[self::DEADLOCK], 0];
            $send()->assertStatus(500);
            $this->assertSame([1, $before], [$this->attempts, $current()->id], $path);

            $send()->assertCreated();
            $this->assertNotSame($before, $current()->id, $path);
        }
    }

    /**
     * An invoice of 100.00 drafted, issued, accepted and paid in part by a new company, whose requests meet the deadlocks
     * given each: what the company has afterwards, and what the log says of it.
     *
     * @return array{invoices: array<mixed>, receipts: array<mixed>, balance: string, next_numbers: array<mixed>, timeline: array<mixed>, outbox: array<mixed>, log: list<string>}
     */
    private function sale(int $deadlocks): array
    {
        $this->logged = [];
        $company = $this->company();
        $id = $this->text($this->keyed($company, 'invoices', [...$this->header($company, 'invoices'), 'lines' => self::LINES], $deadlocks)->json('data.id'));
        $this->keyed($company, "invoices/{$id}/issue", [], $deadlocks);
        $this->actingIn($company);
        $this->runChain(Document::query()->findOrFail($id));
        $this->keyed($company, 'payments', [
            'contact_id' => $company->customer()->id,
            'payment_date' => Carbon::now(NumberTemplate::TIMEZONE)->toDateString(),
            'payment_means_code' => '47',
            'allocations' => [['document_id' => $id, 'amount' => '10.00']],
        ], $deadlocks);
        $this->actingIn($company);

        return [
            'invoices' => Document::query()->pluck('full_number')->all(),
            'receipts' => Payment::query()->pluck('full_number')->all(),
            'balance' => (string) Document::query()->findOrFail($id)->receivable_amount,
            'next_numbers' => NumberTemplate::query()->orderBy('document_type')->pluck('next_number', 'document_type')->all(),
            'timeline' => DocumentEvent::query()->toBase()->orderBy('type')->pluck('type')->all(),
            'outbox' => OutboxEvent::query()->where('company_id', $company->company->id)->orderBy('type')->pluck('type')->all(),
            'log' => $this->logged,
        ];
    }

    /**
     * Sends a request with a key of its own that meets the deadlocks given, and sends it again: nothing runs then, and the
     * response is the first one, kept with the key.
     *
     * @param  array<string, mixed>  $body
     * @return TestResponse<Response>
     */
    private function keyed(TemporaryCompany $company, string $path, array $body, int $deadlocks): TestResponse
    {
        [$this->failures, $this->attempts] = [array_fill(0, $deadlocks, self::DEADLOCK), 0];
        $send = fn (): TestResponse => $this->signedIn($company->user, $company)->postJson("/api/v1/{$path}", $body, ['Idempotency-Key' => 'synthetic-'.str_replace('/', '-', $path)]);

        $response = $send()->assertSuccessful()->assertHeaderMissing('Idempotent-Replayed');
        $this->assertSame($deadlocks + 1, $this->attempts);

        $again = $send()->assertHeader('Idempotent-Replayed', 'true');
        $this->assertSame([$response->getStatusCode(), $response->getContent()], [$again->getStatusCode(), $again->getContent()]);
        $this->assertSame($deadlocks + 1, $this->attempts);

        return $response;
    }
}
