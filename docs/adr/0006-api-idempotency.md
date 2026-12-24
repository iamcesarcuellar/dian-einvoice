# 6. API idempotency

**English** · [Español](../es/adr/0006-api-idempotency.md)

- Status: accepted
- Date: 2026-12-14
- In the code since: 1.0.0

## Context

A client that loses a `POST`'s response, to a timeout or a dropped connection, cannot know whether it ran. If it sends the request again, it can create a second draft or record a payment twice.

## Considered options

1. An `Idempotency-Key` on a `POST`, whose response is kept in the transaction of the request's effect.
2. A response cached after the request ends.
3. No key: the client looks up whether its request ran before it repeats it.

## Decision

Option 1. The tenant routes ([`ApiMiddleware.php`](../../backend/app/Http/ApiMiddleware.php)) run [`HandleIdempotency.php`](../../backend/app/Modules/Developers/Http/Middleware/HandleIdempotency.php). The first request reserves its key for its company. It runs in one transaction that locks the key's row with `FOR UPDATE NOWAIT` ([`IdempotencyStore.php`](../../backend/app/Modules/Developers/Idempotency/IdempotencyStore.php)) and writes the response into it, so the effect and the response commit together or not at all. When the database ends that transaction for a deadlock, the whole request runs again in a new one, up to five attempts in all, and a named lock (`GET_LOCK`) holds the key from the first to the last. The same request gets the kept response with `Idempotent-Replayed: true`. Another request with the key gets 422, and a key whose request still runs gets 409. Three routes whose response shows a secret once keep nothing.

## Consequences

The gain: a client repeats a `POST` safely, and the effect happens once. A cache written after the commit loses the response when the process dies in between, and the repeat runs again. A lookup before repeating misses a request still running. The cost: on these routes, every `POST` with a key takes a named lock and runs in a transaction with a row lock, and each key stays in a table for 24 hours.

## Confirmation

[`PublicApiTest`](../../backend/tests/Integration/Developers/PublicApiTest.php): `test_an_idempotency_key_replays_and_refuses_another_request`, and `test_simultaneous_requests_with_one_idempotency_key_create_one_document`, six processes, one key, one document. [`IdempotencyTest`](../../backend/tests/Integration/Developers/IdempotencyTest.php): `test_a_failure_between_the_effect_and_the_key_commits_neither` and the reservations of a running or dead request. [`KeyedRequestDeadlockTest`](../../backend/tests/Integration/Developers/KeyedRequestDeadlockTest.php): a request that runs again after a deadlock takes effect once, and no other request with its key runs between two attempts. `make test-backend` runs them. `make api-check` repeats an issue over HTTP and gets the same response.
