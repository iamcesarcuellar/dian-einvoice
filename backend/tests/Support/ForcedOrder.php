<?php

namespace Tests\Support;

use Closure;
use Illuminate\Database\Connection;
use Illuminate\Support\Facades\DB;
use Tests\IntegrationTestCase;

/**
 * Requests and steps of the chain that run at the same time, each in a process of its own, all at once or in an order the
 * test chooses. After a deadlock the API runs a request again, and a step does the same, and nothing they give shows it: so
 * each one comes with its attempts.
 *
 * @phpstan-require-extends IntegrationTestCase
 */
trait ForcedOrder
{
    /**
     * Runs the tasks at the same time.
     *
     * @param  list<Closure(): mixed>  $tasks
     * @return list<array{mixed, int}> What each one gives, and its attempts; its error, and 0, when it fails.
     */
    private function atOnce(array $tasks): array
    {
        $outcomes = Parallel::run(count($tasks), fn (int $index): array => $this->attempted($tasks[$index]));

        return array_map(fn (array $outcome): array => $outcome['value'] ?? [$outcome['error'], 0], $outcomes);
    }

    /**
     * Runs two tasks that meet. The second one stops right before its first query of the kind given, with all it has done so
     * far. Then the first one starts, and when it is about to run a query of its own kind, or has ended if it has none, the
     * second one goes on. Each tells the other through a socket.
     *
     * @param  Closure(): mixed  $first
     * @param  (Closure(string, array<mixed>): bool)|null  $until
     * @param  Closure(): mixed  $second
     * @param  Closure(string, array<mixed>): bool  $before
     * @return list<array{mixed, int}> What each one gives, and its attempts; its error, and 0, when it fails.
     */
    private function inOrder(Closure $first, ?Closure $until, Closure $second, Closure $before): array
    {
        $sockets = stream_socket_pair(STREAM_PF_UNIX, STREAM_SOCK_STREAM, 0);
        $this->assertIsArray($sockets);
        // Only if the other process fails before it says anything.
        array_map(fn ($socket): bool => stream_set_timeout($socket, 30), $sockets);
        [$ahead, $behind] = $sockets;

        return $this->atOnce([
            function () use ($first, $until, $ahead): mixed {
                fread($ahead, 1);

                if ($until !== null) {
                    $this->before($until, fn () => fwrite($ahead, '.'));

                    return $first();
                }

                $given = $first();
                fwrite($ahead, '.');

                return $given;
            },
            function () use ($second, $before, $behind): mixed {
                $this->before($before, function () use ($behind): void {
                    fwrite($behind, '.');
                    fread($behind, 1);
                });

                return $second();
            },
        ]);
    }

    /**
     * What a request or a step gives, and its attempts. Each one opens a transaction: that of the Idempotency-Key when the
     * request has one, which wraps all the others, or that of the service.
     *
     * @template T
     *
     * @param  callable(): T  $task
     * @return array{T, int}
     */
    private function attempted(callable $task): array
    {
        $attempts = 0;

        DB::connection()->beforeStartingTransaction(function (Connection $connection) use (&$attempts): void {
            $attempts += $connection->transactionLevel() === 0 ? 1 : 0;
        });

        $given = $task();

        return [$given, $attempts];
    }

    /**
     * Does something once, right before the first query of the kind given.
     *
     * @param  Closure(string, array<mixed>): bool  $kind
     * @param  Closure(): mixed  $action
     */
    private function before(Closure $kind, Closure $action): void
    {
        $reached = false;

        DB::connection()->beforeExecuting(function (string $query, array $bindings) use ($kind, $action, &$reached): void {
            if (! $reached && $kind($query, $bindings)) {
                $reached = true;
                $action();
            }
        });
    }

    /**
     * The queries that lock a row of the documents or of the numberings, to change it.
     *
     * @return Closure(string, array<mixed>): bool
     */
    private function locking(string $id): Closure
    {
        return fn (string $query, array $bindings): bool => str_ends_with($query, 'for update') && in_array($id, $bindings, true);
    }

    /**
     * The queries that read the notes of an invoice.
     *
     * @return Closure(string, array<mixed>): bool
     */
    private function readingItsNotes(): Closure
    {
        return fn (string $query): bool => str_contains($query, '`related_document_id` = ?');
    }
}
