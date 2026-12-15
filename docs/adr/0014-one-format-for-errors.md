# 14. One format for errors

**English** · [Español](../es/adr/0014-one-format-for-errors.md)

- Status: accepted
- Date: 2026-12-14
- In the code since: 1.0.0

## Context

The web app and the integrations read the same errors. A client needs the status, a message for people and, for invalid input, the field at fault. Support needs the request's logs, and no error may reveal paths or secrets.

## Considered options

1. Problem details (RFC 9457) for every error.
2. The framework's default errors.
3. An error format of the project's own.

## Decision

Option 1. Every exception, outside `/api/v1` too, becomes `application/problem+json` ([`app.php`](../../backend/bootstrap/app.php), [`ProblemDetails.php`](../../backend/app/Http/ProblemDetails.php)): `type` (always `about:blank`), `title`, `status`, `detail`, `instance`, `request_id` and `correlation_id`. A validation error adds `errors`, by field. Title and detail come in the request's language. Errors returned without an exception use the same builder. With `APP_DEBUG` off, a 500 says only that something went wrong; with it on, `debug` adds the exception's class, file and line. The web app reads every error the same way ([`client.ts`](../../frontend/src/api/client.ts)).

## Consequences

The gain: one parser for every error, a standard media type, field errors next to their fields, and two ids that lead to the logs. The framework renders HTML unless the request asks for JSON, and shapes validation errors differently. A custom format needs clients written for it. The cost: with `type` always `about:blank`, a client tells two errors with one status apart only by `errors` or `detail`, whose text changes with the language.

## Confirmation

[`ErrorsAndHeadersTest::test_errors_are_problems_without_internal_details`](../../backend/tests/Integration/Security/ErrorsAndHeadersTest.php) gets a problem for a 404 outside `/api/v1`, a 405, a 419 and a 500, without paths or secrets. [`ErrorsAndHeadersTest::test_a_request_that_does_not_ask_for_json_gets_a_problem_too`](../../backend/tests/Integration/Security/ErrorsAndHeadersTest.php) gets a problem for a 401, a 404, a 405, a 422 and a 500 of requests that ask for HTML. [`ErrorsAndHeadersTest::test_debug_names_the_exception_only_while_app_debug_is_on`](../../backend/tests/Integration/Security/ErrorsAndHeadersTest.php) finds the exception's class, file and line in `debug` with `APP_DEBUG` on. With it off, the 500 holds none of them. [`LanguageTest::test_a_validation_error_comes_in_spanish_when_asked_and_in_english_otherwise`](../../backend/tests/Integration/Security/LanguageTest.php) reads field errors in both languages. [`ObservabilityTest`](../../backend/tests/Integration/Operations/ObservabilityTest.php) checks that the API reference documents `correlation_id` on every problem. `make test-backend` runs them. No test checks how the web app reads an error.
