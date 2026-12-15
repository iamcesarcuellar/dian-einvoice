# Decision records

**English** · [Español](../es/adr/README.md)

Why the code is the way it is, one design decision at a time. Each record says what the problem was, which options competed, which one the code took and how, what it gains and what it costs, and which tests and make targets confirm it. [architecture.md](../architecture.md#design-decisions) sums up eleven of the decisions and links their records from their paragraphs. The other four records are linked from where their decisions are told: [the API guide](../api-guide.md) and [a document's life cycle](../architecture.md#a-documents-life-cycle).

There are fifteen records. They were written after release 1.1.1, from the code as it is, so each says since which release its decision is in the code.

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
9. [Ports and adapters](0009-ports-and-adapters.md): four ports with a local and an AWS adapter each, so the business code is the same in the local stack and in the cloud.
10. [A web app separate from the API](0010-web-app-separate-from-the-api.md): a Vue app built on its own that calls the backend under `/api/v1`; the backend renders no page except for the API reference.
11. [Sessions and API keys](0011-sessions-and-api-keys.md): a session cookie with a CSRF token for the web app, and one company's key, kept as a hash, for integrations.
12. [Retries with growing waits](0012-retries-with-growing-waits.md): up to six attempts, with growing waits plus a random share.
13. [Standard Webhooks](0013-standard-webhooks.md): each webhook signed by the standard, and only public destinations outside local development.
14. [One format for errors](0014-one-format-for-errors.md): every error is `application/problem+json`, with the ids that lead to its logs.
15. [Two languages, checked](0015-two-languages-checked.md): English and Colombian Spanish in the product and the documents, with checks that hold each translation to its original.
