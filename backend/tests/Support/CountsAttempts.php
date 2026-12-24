<?php

namespace Tests\Support;

use Illuminate\Support\Facades\DB;

/**
 * How many times a request with an Idempotency-Key runs. After a deadlock the API runs it again, and its response does not
 * show it: a test of requests that must not meet in one counts their attempts.
 */
trait CountsAttempts
{
    /**
     * What a request with an Idempotency-Key gives, and its attempts: each one starts when it locks the row of its key. A
     * response that the key kept takes none.
     *
     * @template T
     *
     * @param  callable(): T  $request
     * @return array{T, int}
     */
    private function counted(callable $request): array
    {
        $attempts = 0;

        DB::connection()->beforeExecuting(function (string $query) use (&$attempts): void {
            if (str_contains($query, 'from idempotency_keys') && str_ends_with($query, 'for update nowait')) {
                $attempts++;
            }
        });

        $answer = $request();

        return [$answer, $attempts];
    }
}
