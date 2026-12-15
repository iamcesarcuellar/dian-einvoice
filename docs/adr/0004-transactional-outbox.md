# 4. A transactional outbox

**English** · [Español](../es/adr/0004-transactional-outbox.md)

- Status: accepted
- Date: 2026-12-14
- In the code since: 1.0.0

## Context

An issue, a payment or a chain step changes the database and must start work elsewhere: the next step, an email, a webhook. A message sent inside the transaction can announce a change that then rolls back, and one sent after the commit is lost if the process dies in between.

## Considered options

1. A transactional outbox: the event is a row of the change's transaction, published after the commit.
2. Dispatching the job from the transaction, or right after its commit.
3. A service that reads the database's change log and publishes from it.

## Decision

Option 1. A writer records each event in `outbox_events` through [`Outbox.php`](../../backend/app/Support/Outbox/Outbox.php), in its change's transaction, so the event exists if and only if the change committed. [`OutboxRelay.php`](../../backend/app/Support/Outbox/OutboxRelay.php) publishes what is pending, claiming rows with `FOR UPDATE SKIP LOCKED`. In the emulated cloud's functions, [`OutboxFastPath.php`](../../backend/app/Support/Outbox/OutboxFastPath.php) publishes a writer's events right after its commit, and the relay function publishes those left behind ([infrastructure.md](../infrastructure.md#the-outbox-without-a-relay-that-runs-all-the-time)).

## Consequences

The gain: no event for a change that rolled back, and none lost when a process dies after its commit. Option 2 has one of those problems, and option 3 adds a service to run. The cost: delivery is at least once, so an event may arrive twice, and every consumer must be idempotent ([record 5](0005-idempotent-consumers.md)).

## Confirmation

[`OutboxFastPathTest`](../../backend/tests/Integration/Operations/OutboxFastPathTest.php) publishes a transaction's events after its commit, nothing for a rollback, everything after a failed publish, and never a claimed row twice. `make test-backend` runs it. `make chaos` kills the workers and the relay mid-chain, and every invoice still ends accepted once. `make cloud-check` leaves an event behind on the emulator, and the relay function publishes it.
