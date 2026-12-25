<?php

namespace Tests\Unit\Developers;

use App\Modules\Developers\Idempotency\IdempotencyFingerprint;
use PHPUnit\Framework\TestCase;

/**
 * The fingerprint decides whether a repeated Idempotency-Key is the same request (its answer is
 * replayed) or another one (422). Too loose, and a different invoice gets the first one's response;
 * too strict, and a client that re-serializes its JSON gets a 422.
 */
final class IdempotencyFingerprintTest extends TestCase
{
    public function test_the_same_json_written_another_way_is_the_same_request(): void
    {
        $compact = IdempotencyFingerprint::of('POST', '/api/v1/invoices', '{"contact_id":"c1","lines":[{"quantity":"1","unit_price":"100"}]}');
        $reordered = IdempotencyFingerprint::of('POST', '/api/v1/invoices', "{\n  \"lines\": [ { \"unit_price\": \"100\", \"quantity\": \"1\" } ],\n  \"contact_id\": \"c1\"\n}");

        $this->assertSame($compact, $reordered);
        $this->assertMatchesRegularExpression('/^[0-9a-f]{64}$/', $compact);
    }

    /** The digests were worked out with sha256sum: a key kept before a change of this class is still the key of its request. */
    public function test_a_json_request_has_the_fingerprint_it_always_had(): void
    {
        $this->assertSame(
            '8dde6e21bfdf1f698e5c61e4480efe3a3fd6834306d26c975141b413b14c1c94',
            IdempotencyFingerprint::of('POST', '/api/v1/invoices', '{"notes": "Medellín 1/2", "lines": [{"unit_price": "100", "quantity": "1"}], "contact_id": "c1"}'),
        );
        $this->assertSame('6e54dc3dd82f043c4a0dee8f7a70b937a1ca351ea74279e108ec672fbf19e17f', IdempotencyFingerprint::of('POST', '/api/v1/invoices/i1/issue', ''));
    }

    public function test_any_change_of_method_path_body_or_list_order_is_another_request(): void
    {
        $base = IdempotencyFingerprint::of('POST', '/api/v1/invoices', '{"lines":[{"id":1},{"id":2}]}');

        $this->assertNotSame($base, IdempotencyFingerprint::of('POST', '/api/v1/credit-notes', '{"lines":[{"id":1},{"id":2}]}'));
        $this->assertNotSame($base, IdempotencyFingerprint::of('PUT', '/api/v1/invoices', '{"lines":[{"id":1},{"id":2}]}'));
        $this->assertNotSame($base, IdempotencyFingerprint::of('POST', '/api/v1/invoices', '{"lines":[{"id":2},{"id":1}]}'));
        $this->assertNotSame($base, IdempotencyFingerprint::of('POST', '/api/v1/invoices', '{"lines":[{"id":1},{"id":"2"}]}'));
    }

    public function test_an_upload_is_compared_by_each_field_and_each_file(): void
    {
        $upload = fn (array $fields, array $files): string => IdempotencyFingerprint::ofUpload('POST', '/p', $fields, $files);
        $base = $upload(['alias' => 'a', 'password' => 'b'], ['file' => 'c1', 'chain' => ['d1', 'd2']]);

        $this->assertSame($base, $upload(['password' => 'b', 'alias' => 'a'], ['chain' => ['d1', 'd2'], 'file' => 'c1']));
        $this->assertMatchesRegularExpression('/^[0-9a-f]{64}$/', $base);

        $others = [
            $upload(['alias' => 'a', 'password' => 'c'], ['file' => 'c1', 'chain' => ['d1', 'd2']]),
            $upload(['alias' => 'a'], ['file' => 'c1', 'chain' => ['d1', 'd2']]),
            $upload(['alias' => 'a', 'secret' => 'b'], ['file' => 'c1', 'chain' => ['d1', 'd2']]),
            $upload(['alias' => 'a', 'password' => 'b'], ['file' => 'c2', 'chain' => ['d1', 'd2']]),
            $upload(['alias' => 'a', 'password' => 'b'], ['bundle' => 'c1', 'chain' => ['d1', 'd2']]),
            $upload(['alias' => 'a', 'password' => 'b'], ['file' => 'c1', 'chain' => ['d2', 'd1']]),
            $upload(['alias' => 'a', 'password' => 'b', 'file' => 'c1'], ['chain' => ['d1', 'd2']]),
            // Two values that are not UTF-8.
            $upload(['alias' => 'a', 'password' => "\xE1"], ['file' => 'c1', 'chain' => ['d1', 'd2']]),
            $upload(['alias' => 'a', 'password' => "\xE9"], ['file' => 'c1', 'chain' => ['d1', 'd2']]),
            IdempotencyFingerprint::ofUpload('POST', '/q', ['alias' => 'a', 'password' => 'b'], ['file' => 'c1', 'chain' => ['d1', 'd2']]),
        ];
        $this->assertCount(count($others) + 1, array_unique([$base, ...$others]));
    }

    public function test_a_body_that_is_not_json_is_compared_byte_for_byte(): void
    {
        $this->assertSame(IdempotencyFingerprint::of('POST', '/p', 'a=1&b=2'), IdempotencyFingerprint::of('POST', '/p', 'a=1&b=2'));
        $this->assertNotSame(IdempotencyFingerprint::of('POST', '/p', 'a=1&b=2'), IdempotencyFingerprint::of('POST', '/p', 'b=2&a=1'));
        $this->assertNotSame(IdempotencyFingerprint::of('POST', '/p', ''), IdempotencyFingerprint::of('POST', '/p', '{}'));
    }
}
