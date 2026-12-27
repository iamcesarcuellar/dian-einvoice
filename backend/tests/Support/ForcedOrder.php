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
     * second one goes on. Each tells the other through a socket. When one of them never gets there, both fail: they did not
     * meet, and what they give says nothing.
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
        [$ahead, $behind] = $sockets;

        return $this->atOnce([
            function () use ($first, $until, $ahead): mixed {
                $this->hear($ahead);

                if ($until !== null) {
                    return $this->stopping($first, $until, $ahead, fn () => fwrite($ahead, '.'));
                }

                $given = $first();
                fwrite($ahead, '.');

                return $given;
            },
            fn (): mixed => $this->stopping($second, $before, $behind, function () use ($behind): void {
                fwrite($behind, '.');
                $this->hear($behind);
            }),
        ]);
    }

    /**
     * Waits until the other task says that it got where it had to. The 30 seconds are only for one that fails before it says
     * anything.
     *
     * @param  resource  $socket
     */
    private function hear($socket): void
    {
        stream_set_timeout($socket, 30);
        $this->assertSame('.', fread($socket, 1), 'The two tasks did not meet.');
    }

    /**
     * Runs a task, and does something once, right before its first query of the kind given. If it never runs one, it tells
     * the other task, which waits for it, and fails.
     *
     * @param  Closure(): mixed  $task
     * @param  Closure(string, array<mixed>): bool  $kind
     * @param  resource  $socket
     * @param  Closure(): mixed  $action
     */
    private function stopping(Closure $task, Closure $kind, $socket, Closure $action): mixed
    {
        $times = 0;

        DB::connection()->beforeExecuting(function (string $query, array $bindings) use ($kind, $action, &$times): void {
            if ($times === 0 && $kind($query, $bindings)) {
                $times++;
                $action();
            }
        });

        $given = $task();

        if ($times === 0) {
            fwrite($socket, '!');
            $this->fail('The two tasks did not meet.');
        }

        return $given;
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
     * What a request or a step gives, and what the queries of its transactions do, in order: the name of the row each one
     * locks to change it, or 'other' for all those in between, which lock none of the rows given.
     *
     * @template T
     *
     * @param  callable(): T  $task
     * @param  array<string, string>  $rows  The id of each row, by the name it has here.
     * @return array{T, list<string>}
     */
    private function watched(callable $task, array $rows): array
    {
        $done = [];

        DB::connection()->beforeExecuting(function (string $query, array $bindings, Connection $connection) use (&$done, $rows): void {
            $row = array_find_key($rows, fn (string $id): bool => $this->locking($id)($query, $bindings)) ?? 'other';

            if ($connection->transactionLevel() > 0 && ($row !== 'other' || array_last($done) !== 'other')) {
                $done[] = $row;
            }
        });

        $given = $task();

        return [$given, $done];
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
