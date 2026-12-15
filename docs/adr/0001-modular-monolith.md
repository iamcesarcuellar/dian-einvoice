# 1. A modular monolith

**English** · [Español](../es/adr/0001-modular-monolith.md)

- Status: accepted
- Date: 2026-12-14
- In the code since: 1.0.0

## Context

The backend covers invoicing, the DIAN chain, delivery, payments, the public API and webhooks. Many changes cross these parts. An issue writes the document, its numbering, its timeline and its outbox event, and each such change must commit whole or not at all.

## Considered options

1. A modular monolith: one application and one database, with a folder for each module.
2. Microservices: a service and a database for each module, with network calls and eventual consistency between them.

## Decision

Option 1. One Laravel application on one MySQL database, with nine modules in [`app/Modules`](../../backend/app/Modules). Each module's routes go under `/api/v1` ([`routes/api.php`](../../backend/routes/api.php)). Eight modules own tables, and Workspace only reads. A change that crosses modules is one transaction, as an issue is in [`IssueDocument.php`](../../backend/app/Modules/Billing/Services/IssueDocument.php). Payments records payments against Billing's invoices only through two ports that Billing implements, [`InvoiceLedger.php`](../../backend/app/Modules/Payments/Ports/InvoiceLedger.php) and [`ReceiptNumbering.php`](../../backend/app/Modules/Payments/Ports/ReceiptNumbering.php), with no foreign key between their tables. [Modules](../architecture.md#modules) gives the detail.

## Consequences

The gain: one deployable, one transaction for each change, and one place to read a whole flow. The cost: the boundaries hold by convention only. No tool enforces them, and some modules import each other both ways, such as Billing and Dian.

## Confirmation

[`IdempotencyTest::test_a_failure_between_the_effect_and_the_key_commits_neither`](../../backend/tests/Integration/Developers/IdempotencyTest.php) fails a request between its draft and its idempotency key, and keeps neither. [`PaymentsTest::test_simultaneous_payments_never_collect_more_than_the_balance`](../../backend/tests/Integration/Payments/PaymentsTest.php) sends eight payments at once through the ports: exactly four fit, and the invoice ends paid. `make test-backend` runs both. On the local stack, `make payments-check` sends twenty, and exactly ten fit. Nothing tests the boundaries: there is no architecture test, and PHPStan has no custom rules.
