<?php

namespace Tests\Integration\Developers;

use App\Modules\Billing\Models\Document;
use App\Modules\Billing\Tools\TemporaryCompany;
use App\Modules\Developers\Auth\ApiKeys;
use App\Modules\Developers\Enums\ApiKeyLevel;
use App\Modules\Developers\Idempotency\IdempotencyFingerprint;
use App\Modules\Developers\Idempotency\IdempotencyStore;
use App\Modules\Dian\Models\SigningCertificate;
use App\Support\Keys\KeyStore;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use RuntimeException;
use stdClass;
use Symfony\Component\HttpFoundation\Response;
use Tests\IntegrationTestCase;

/**
 * An Idempotency-Key and the effect of its request are committed in one transaction. So a reserved
 * key whose request died has nothing committed and is taken over by the next request; a key whose
 * request is still running (it holds the lock of its row) answers 409 however old it is; and a
 * failure between the effect and the completed key leaves neither. The fingerprint kept with a key
 * tells its request from any other, uploads included.
 */
final class IdempotencyTest extends IntegrationTestCase
{
    public function test_a_reservation_left_by_a_dead_request_is_taken_over_once(): void
    {
        [$company, $key] = $this->keyedCompany();
        $body = $this->body($company);

        // What a request that died before its commit leaves: the row, processing, locked by nobody.
        $this->reserve($company, 'synthetic-abandoned', $body);

        $first = $this->postKeyed($key, 'synthetic-abandoned', $body)->assertCreated();
        $this->postKeyed($key, 'synthetic-abandoned', $body)->assertCreated()->assertHeader('Idempotent-Replayed', 'true')->assertJsonPath('data.id', $first->json('data.id'));
        $this->assertSame(1, Document::query()->count());
    }

    public function test_a_reservation_whose_request_still_runs_answers_409(): void
    {
        [$company, $key] = $this->keyedCompany();
        $body = $this->body($company);
        $row = $this->reserve($company, 'synthetic-running', $body);

        // Another connection holds the row, as the transaction of a running request does.
        config(['database.connections.holder' => config('database.connections.mysql')]);
        $holder = DB::connection('holder');
        $holder->beginTransaction();
        $holder->select('select id from idempotency_keys where id = ? for update', [$row->id]);

        try {
            $this->postKeyed($key, 'synthetic-running', $body)->assertStatus(409)->assertHeader('Content-Type', 'application/problem+json');
            $this->assertSame(0, Document::query()->count());
        } finally {
            $holder->rollBack();
            DB::purge('holder');
        }

        $this->postKeyed($key, 'synthetic-running', $body)->assertCreated();
        $this->assertSame(1, Document::query()->count());
    }

    public function test_a_failure_between_the_effect_and_the_key_commits_neither(): void
    {
        [$company, $key] = $this->keyedCompany();
        $body = $this->body($company);
        $failure = new class
        {
            public bool $on = true;
        };

        // The request has created its draft; storing its answer in the key fails.
        DB::connection()->beforeExecuting(function (string $query) use ($failure): void {
            if ($failure->on && str_starts_with($query, 'update `idempotency_keys` set `status`')) {
                throw new RuntimeException('Synthetic failure before the key is completed.');
            }
        });

        $this->postKeyed($key, 'synthetic-failing', $body)->assertStatus(500);
        $this->assertSame(0, Document::query()->count(), 'The draft of a request whose key was not completed stayed.');
        $this->assertNull(DB::table('idempotency_keys')->where('idempotency_key', 'synthetic-failing')->first(), 'The key was not freed.');

        $failure->on = false;
        $this->postKeyed($key, 'synthetic-failing', $body)->assertCreated();
        $this->postKeyed($key, 'synthetic-failing', $body)->assertCreated()->assertHeader('Idempotent-Replayed', 'true');
        $this->assertSame(1, Document::query()->count());
    }

    /**
     * A signing certificate is the only file the API takes. PHP takes the body of an upload apart and leaves it empty, so
     * what tells two uploads apart is their fields and the content of their files. A file's name is not part of it.
     */
    public function test_an_upload_with_another_file_or_another_field_is_another_request(): void
    {
        $company = $this->company();
        $current = fn (): SigningCertificate => SigningCertificate::current() ?? $this->fail('The company has no certificate.');
        $first = app(KeyStore::class)->get($current()->key_reference);
        $this->signedIn($company->user, $company)->postJson('/api/v1/dian-settings/certificate/test')->assertCreated();
        $second = app(KeyStore::class)->get($current()->key_reference);
        $upload = function (UploadedFile $file, string $password, string $key = 'synthetic-upload') use ($company): array {
            $response = $this->signedIn($company->user, $company)->post('/api/v1/dian-settings/certificate', ['file' => $file, 'password' => $password], ['Idempotency-Key' => $key]);

            return [$response->getStatusCode(), $response->headers->get('Idempotent-Replayed'), $response->json('data.id')];
        };
        $file = fn (string $contents, string $name = 'signing.p12'): UploadedFile => UploadedFile::fake()->createWithContent($name, $contents);

        $this->assertSame(201, $upload($file($first->pkcs12), $first->password)[0]);
        $kept = $current()->id;

        $this->assertSame([
            'the same upload' => [201, 'true', $kept],
            'the same file with another name' => [201, 'true', $kept],
            'another file with the same password' => [422, null, null],
            'the same file with another password' => [422, null, null],
            'another file with its own password' => [422, null, null],
        ], [
            'the same upload' => $upload($file($first->pkcs12), $first->password),
            'the same file with another name' => $upload($file($first->pkcs12, 'renamed.p12'), $first->password),
            'another file with the same password' => $upload($file($second->pkcs12), $first->password),
            'the same file with another password' => $upload($file($first->pkcs12), 'synthetic-other-password'),
            'another file with its own password' => $upload($file($second->pkcs12), $second->password),
        ]);
        $this->assertSame($kept, $current()->id);

        // The key keeps a digest, and nothing of the file or its password.
        $row = DB::table('idempotency_keys')->where('idempotency_key', 'synthetic-upload')->first();
        $this->assertInstanceOf(stdClass::class, $row);
        $this->assertMatchesRegularExpression('/^[0-9a-f]{64}$/', $this->text($row->fingerprint));
        $this->assertStringNotContainsString($first->password, (string) json_encode($row));

        // With a key of its own, the other file becomes the certificate. One that did not arrive whole is refused as without a key.
        $this->assertSame([201, null], array_slice($upload($file($second->pkcs12), $second->password, 'synthetic-second-upload'), 0, 2));
        $this->assertNotSame($kept, $current()->id);
        $this->assertSame(422, $upload(new UploadedFile('', 'signing.p12', null, UPLOAD_ERR_INI_SIZE, true), $first->password, 'synthetic-broken-upload')[0]);

        // A key kept before the upgrade has the digest of an empty body, which the API no longer makes: its upload gets 422 too.
        DB::table('idempotency_keys')->where('idempotency_key', 'synthetic-upload')->update(['fingerprint' => hash('sha256', "POST\n/api/v1/dian-settings/certificate\n")]);
        $this->assertSame([422, null, null], $upload($file($first->pkcs12), $first->password));
    }

    /** A key kept before an upgrade is still the key of its request: the method, the path, and the JSON with its keys in order. */
    public function test_a_json_request_keeps_its_key_with_the_fingerprint_it_always_had(): void
    {
        [$company, $key] = $this->keyedCompany();
        $customer = $company->customer()->id;

        $this->postKeyed($key, 'synthetic-json', "{ \"notes\": \"Synthetic draft, Medellín 1/2\",\n  \"contact_id\": \"{$customer}\" }")->assertCreated();

        $this->assertSame(
            hash('sha256', "POST\n/api/v1/invoices\n{\"contact_id\":\"{$customer}\",\"notes\":\"Synthetic draft, Medellín 1/2\"}"),
            DB::table('idempotency_keys')->where('idempotency_key', 'synthetic-json')->value('fingerprint'),
        );
    }

    /**
     * @return array{0: TemporaryCompany, 1: string}
     */
    private function keyedCompany(): array
    {
        $company = $this->company();
        [, $key] = app(ApiKeys::class)->create('Synthetic idempotency key', ApiKeyLevel::ReadWrite);

        return [$company, $key];
    }

    private function body(TemporaryCompany $company): string
    {
        return json_encode(['contact_id' => $company->customer()->id, 'notes' => 'Synthetic idempotent draft'], JSON_THROW_ON_ERROR);
    }

    private function reserve(TemporaryCompany $company, string $idempotencyKey, string $body): stdClass
    {
        [$outcome, $row] = app(IdempotencyStore::class)->reserve($company->company->id, $idempotencyKey, IdempotencyFingerprint::of('POST', '/api/v1/invoices', $body), 'POST', '/api/v1/invoices');
        $this->assertSame('reserved', $outcome);
        $this->assertInstanceOf(stdClass::class, $row);

        return $row;
    }

    /**
     * @return TestResponse<Response>
     */
    private function postKeyed(string $key, string $idempotencyKey, string $body): TestResponse
    {
        Auth::forgetGuards();

        return $this->call('POST', '/api/v1/invoices', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_ACCEPT' => 'application/json',
            'HTTP_AUTHORIZATION' => "Bearer {$key}",
            'HTTP_IDEMPOTENCY_KEY' => $idempotencyKey,
        ], $body);
    }
}
