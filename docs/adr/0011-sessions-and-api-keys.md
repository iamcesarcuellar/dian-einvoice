# 11. Sessions and API keys

**English** · [Español](../es/adr/0011-sessions-and-api-keys.md)

- Status: accepted
- Date: 2026-12-14
- In the code since: 1.0.0

## Context

People in a browser and integrations on servers call the same routes. A person may belong to several companies; an integration works for one. Each credential must stop working once revoked, and must not leak through the browser or the database.

## Considered options

1. A session with a CSRF token for the web app, and company API keys for integrations.
2. JWTs, kept by the browser and by integrations alike.

## Decision

Option 1. The web app uses a Sanctum session: an HttpOnly, `SameSite=Lax` cookie ([`session.php`](../../backend/config/session.php)) and a CSRF token on every write, from its own origins only. Sanctum reads no bearer token ([`DevelopersServiceProvider.php`](../../backend/app/Modules/Developers/DevelopersServiceProvider.php)). An integration sends a key of one company, `dei_…`, as a bearer token ([`ApiKeys.php`](../../backend/app/Modules/Developers/Auth/ApiKeys.php)). It is shown once; the database keeps its SHA-256, compared in constant time. Each key is `read_only` or `read_write`, with an optional expiry and rate limit of its own.

## Consequences

The gain: signing out or a new password ends a session at once, and a revoked key fails on its next request. A key needs no `X-Company-Id`, and its prefix makes leaks easy to spot. A JWT lives until it expires unless the server lists revoked ones, and any script on the page can read the browser's storage. The cost: two credentials on the same routes, a session store, and one origin for the web app and the API. A lost key can only be replaced.

## Confirmation

[`AccountsTest`](../../backend/tests/Integration/Identity/AccountsTest.php): `test_sign_in_regenerates_the_session_sign_out_invalidates_it_and_the_cookie_is_http_only` and `test_changing_the_password_ends_the_other_sessions`. [`PublicApiTest`](../../backend/tests/Integration/Developers/PublicApiTest.php): `test_only_an_active_key_signs_in`, `test_a_read_only_key_reads_and_cannot_write` and `test_above_its_limit_a_key_gets_429_with_retry_after`. [`PublicApiTest::test_a_new_key_is_stored_only_as_its_sha_256`](../../backend/tests/Integration/Developers/PublicApiTest.php) creates a key with an `Idempotency-Key` header. It finds the key's SHA-256 in its row, and its secret in no text or binary column of the database, not even in the responses kept for idempotency. `make test-backend` runs them. `make cloud-check` uses a session through the edge. No test sends a Sanctum token as a bearer token to show that Sanctum reads none.
