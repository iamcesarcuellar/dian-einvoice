# Decision records

**English** · [Español](../es/adr/README.md)

Why the code is the way it is, one design decision at a time. Each record says what the problem was, which options competed, which one the code took and how, what it gains and what it costs, and which tests and make targets confirm it. [architecture.md](../architecture.md#design-decisions) sums up the design decisions, a paragraph each, and links each record from its decision's paragraph.

There are eight records. They were written after release 1.1.1, from the code as it is, so each says since which release its decision is in the code.

A decision that changes gets a new record. The old record stays, and only its status changes, to "superseded by" the new one.

`make docs-check` holds the records to their form, in English and in Spanish: the number in the file name and in the title, the status and the date, the five sections in order (Context, Considered options, Decision, Consequences and Confirmation), numbers without gaps, and this index, which names each record once and in order.

1. [A modular monolith](0001-modular-monolith.md): one application, one database and nine modules, with one transaction for a change that crosses them.
2. [One schema for every company](0002-one-schema-for-every-company.md): `company_id` on every business table, and a global scope that fails closed.
3. [Consecutive numbers without gaps](0003-consecutive-numbers-without-gaps.md): a number only at issue, under the lock of its range's row.
4. [A transactional outbox](0004-transactional-outbox.md): each event recorded in its change's transaction and published after the commit.
5. [Idempotent consumers](0005-idempotent-consumers.md): each step checks under a lock that its work is still due, so a repeated message does nothing.
6. [API idempotency](0006-api-idempotency.md): an `Idempotency-Key` on a company route's `POST`, whose response commits with its effect.
7. [Money without floating point](0007-money-without-floating-point.md): decimal strings and `BigDecimal`, rounded half to even in one class.
8. [Frozen copies](0008-frozen-copies.md): an issued document reads the copies of the data it was issued with.
