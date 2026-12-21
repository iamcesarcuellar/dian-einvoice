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

Option 1. The retries wait, by default, 2, 5, 15, 45, then 120 seconds: six attempts ([`dian.php`](../../backend/config/dian.php)), each wait plus up to 20 % ([`ElectronicDocumentPipeline.php`](../../backend/app/Modules/Dian/Pipeline/ElectronicDocumentPipeline.php)). A transmission retries a timeout, a lost or unreadable response, a refused connection or a 5xx, and fails at once on a 4xx ([`TransmissionOutcome.php`](../../backend/app/Modules/Dian/Transmission/TransmissionOutcome.php)). An email fails at once on an SMTP 5xx or an invalid address. The API applies the delivery's own check of an email address ([`DeliverableEmail.php`](../../backend/app/Rules/DeliverableEmail.php)) to a contact's address, a company's and the one Send again takes, so it refuses with a 422 an address the delivery would not send to. A customer whose address is not valid and was stored before that check gets no email at all, like a customer without one. A webhook retries every failure, a 4xx included. Then the document, the email or the webhook ends failed. In the cloud, a chain or delivery step that gives up copies its message to a dead-letter queue, whose alarm goes off.

## Consequences

The gain: a short outage costs seconds, not a failed document, and joint failures retry apart. Fixed waits load a failing service or slow a recovery, and without retries people redo the code's work. The cost: a document whose service stays down fails after 187 to 224 seconds of waits, and an endpoint that always refuses gets six attempts.

## Confirmation

[`ChainTest::test_transient_failures_are_retried_until_failed_and_retry_now_finishes_the_chain`](../../backend/tests/Integration/Dian/ChainTest.php) fails a document after six attempts against a simulator returning 500. [`ChainTest::test_each_wait_is_the_configured_one_plus_at_most_its_random_share`](../../backend/tests/Integration/Dian/ChainTest.php) draws 1,000 waits after each attempt. The shortest is the configured wait, and the longest is that wait plus 20 %, rounded to the second. The chain's waits against a simulator returning 500 stay within those bounds. [`ChainTest::test_a_4xx_from_the_dian_fails_at_once_without_a_retry`](../../backend/tests/Integration/Dian/ChainTest.php) fails a document after one attempt that got a 404. [`DeliveryTest::test_a_temporary_smtp_failure_is_retried_and_a_permanent_reply_is_not`](../../backend/tests/Integration/Delivery/DeliveryTest.php) and [`WebhooksTest::test_a_delivery_is_signed_and_retried_after_server_errors`](../../backend/tests/Integration/Developers/WebhooksTest.php) cover the email and the webhooks. [`DeliveryTest::test_an_address_stored_before_the_api_checked_it_gets_no_email_and_fails_at_once_when_sent_again`](../../backend/tests/Integration/Delivery/DeliveryTest.php) finds no email for a customer whose address is not valid and was stored before the check. The API refuses that address for Send again. When such an address is already stored as the recipient, the email to it fails after one attempt. [`DeliverableEmailTest`](../../backend/tests/Integration/Delivery/DeliverableEmailTest.php) sends the same addresses to the API and to the delivery, and the two agree on each one. [`WebhooksTest::test_a_4xx_from_an_endpoint_is_retried_like_any_other_failure`](../../backend/tests/Integration/Developers/WebhooksTest.php) gives a webhook six attempts against an endpoint that returns 404. `make test-backend` runs them. `make cloud-drill` keeps the DIAN down until the dead-letter alarm goes off. No test checks the webhooks' waits, which [`WebhookRetryPolicy.php`](../../backend/app/Modules/Developers/Webhooks/WebhookRetryPolicy.php) computes on its own.
