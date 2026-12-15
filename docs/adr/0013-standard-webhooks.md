# 13. Standard Webhooks

**English** · [Español](../es/adr/0013-standard-webhooks.md)

- Status: accepted
- Date: 2026-12-14
- In the code since: 1.0.0

## Context

Integrations must learn when a document is issued, accepted or paid. A receiver must tell real events from forged ones, and repeats from new ones. A company chooses the endpoint, which the platform calls from inside its network.

## Considered options

1. Standard Webhooks, with checks on every destination.
2. A signature of the project's own.
3. No webhooks: integrations poll the API.

## Decision

Option 1. Each attempt posts the event's JSON with `webhook-id`, `webhook-timestamp` and `webhook-signature`: `v1,` and the base64 HMAC-SHA256 of `{id}.{timestamp}.{body}` under the subscription's `whsec_` secret ([`WebhookSignature.php`](../../backend/app/Modules/Developers/Webhooks/WebhookSignature.php)). It times out after 5 seconds, follows no redirect and succeeds on a 2xx only, within six attempts ([record 12](0012-retries-with-growing-waits.md)). [`WebhookSender.php`](../../backend/app/Modules/Developers/Webhooks/WebhookSender.php) refuses a host that resolves to a private, loopback, link-local, shared, reserved or multicast address ([`PrivateTargets.php`](../../backend/app/Modules/Developers/Webhooks/PrivateTargets.php)), and connects to the checked address. In the prod stage, only `https` on port 443. Local development allows private ones, for the simulator's receiver.

## Consequences

The gain: a receiver can check each webhook by the standard, drop repeats by `webhook-id` and refuse old timestamps; no company can aim one at the internal network or the cloud's metadata. A custom format needs receivers written for it, and polling learns of changes late. The cost: delivery is at least once and unordered, so receivers deduplicate; a slow endpoint holds a worker 5 seconds an attempt.

## Confirmation

[`WebhookSignatureTest::test_the_reference_example`](../../backend/tests/Unit/Developers/WebhookSignatureTest.php) signs the standard's example. In [`PrivateTargetsTest`](../../backend/tests/Unit/Developers/PrivateTargetsTest.php) and [`WebhookTargetsTest`](../../backend/tests/Integration/Developers/WebhookTargetsTest.php), private destinations are refused when saved and before every attempt, other ports too when `https` is required, and no redirect is followed. `make test-backend` runs them. `make docs-examples` verifies a demo webhook in Node.js and PHP. No test changes a DNS response between check and call.
