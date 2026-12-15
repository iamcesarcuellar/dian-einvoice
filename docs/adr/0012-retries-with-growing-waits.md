# 12. Retries with growing waits

**English** · [Español](../es/adr/0012-retries-with-growing-waits.md)

- Status: accepted
- Date: 2026-12-14
- In the code since: 1.0.0

## Context

The chain calls the DIAN, the delivery a mail server, and the webhooks their endpoints. Most failures pass within minutes; a refused request fails the same way every time. Documents retrying together load a recovering service.

## Considered options

1. Growing waits with a random share.
2. Fixed waits.
3. No automatic retry: a person retries.

## Decision

Option 1. The retries wait, by default, 2, 5, 15, 45, then 120 seconds: six attempts ([`dian.php`](../../backend/config/dian.php)), each wait plus up to 20 % ([`ElectronicDocumentPipeline.php`](../../backend/app/Modules/Dian/Pipeline/ElectronicDocumentPipeline.php)). A transmission retries a timeout, a lost or unreadable response, a refused connection or a 5xx, and fails at once on a 4xx ([`TransmissionOutcome.php`](../../backend/app/Modules/Dian/Transmission/TransmissionOutcome.php)). An email fails at once on an SMTP 5xx or an invalid address. A webhook retries every failure, a 4xx included. Then the document, the email or the webhook ends failed. In the cloud, a chain or delivery step that gives up copies its message to a dead-letter queue, whose alarm goes off.

## Consequences

The gain: a short outage costs seconds, not a failed document, and joint failures retry apart. Fixed waits load a failing service or slow a recovery, and without retries people redo the code's work. The cost: a document whose service stays down fails after 187 to 224 seconds of waits, and an endpoint that always refuses gets six attempts.

## Confirmation

[`ChainTest::test_transient_failures_are_retried_until_failed_and_retry_now_finishes_the_chain`](../../backend/tests/Integration/Dian/ChainTest.php) fails a document after six attempts against a simulator returning 500. [`DeliveryTest::test_a_temporary_smtp_failure_is_retried_and_a_permanent_reply_is_not`](../../backend/tests/Integration/Delivery/DeliveryTest.php) and [`WebhooksTest::test_a_delivery_is_signed_and_retried_after_server_errors`](../../backend/tests/Integration/Developers/WebhooksTest.php) cover the email and the webhooks. `make test-backend` runs them. `make cloud-drill` keeps the DIAN down until the dead-letter alarm goes off. No test checks the waits, their random share, a DIAN or webhook 4xx, or an invalid address.
