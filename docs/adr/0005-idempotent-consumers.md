# 5. Idempotent consumers

**English** · [Español](../es/adr/0005-idempotent-consumers.md)

- Status: accepted
- Date: 2026-12-14
- In the code since: 1.0.0

## Context

The outbox delivers each event at least once ([record 4](0004-transactional-outbox.md)). A message can arrive twice or late, reach two workers at once, or return from a dead-letter queue after its document was recovered. A consumer that acts twice sends a document to the DIAN, emails the customer or posts a webhook twice.

## Considered options

1. Idempotent consumers: each checks, under a lock, that its work is still due.
2. Deduplication in the queue, so each message arrives once.
3. A table of handled messages.

## Decision

Option 1. Each step of the chain ([`ChainStep.php`](../../backend/app/Modules/Dian/Pipeline/ChainStep.php)) and of the delivery ([`DeliveryJob.php`](../../backend/app/Modules/Delivery/Pipeline/DeliveryJob.php)) locks the document and checks the state, run and attempt its event names. When they no longer match, it does nothing. A send that may have arrived asks the DIAN's `GetStatus` before sending again ([`TransmitDocument.php`](../../backend/app/Modules/Dian/Pipeline/TransmitDocument.php)). A webhook event is unique for its outbox event, and a delivery for its subscription and event ([migration](../../backend/app/Modules/Developers/Database/Migrations/2026_11_18_700003_create_webhooks_tables.php)).

## Consequences

The gain: a repeated, late or returned message does no work twice. A queue's deduplication misses a worker that does its work and dies before confirming the message. A table of handled messages would skip a dead letter moved back on purpose. The cost: every consumer writes its own check, and a new one is idempotent only if it does too.

## Confirmation

[`ChainTest`](../../backend/tests/Integration/Dian/ChainTest.php) shows a late message doing nothing, and a send that may have arrived reaching the simulator once. [`RecoveryTest`](../../backend/tests/Integration/Dian/RecoveryTest.php) recovers an invoice by Retry now and by its dead letter, in either order, with one more send to the DIAN, one email and one webhook of each event. `make test-backend` runs them. `make cloud-drill` checks the same on the emulator.
