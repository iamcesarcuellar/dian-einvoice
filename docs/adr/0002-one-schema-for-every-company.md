# 2. One schema for every company

**English** · [Español](../es/adr/0002-one-schema-for-every-company.md)

- Status: accepted
- Date: 2026-12-14
- In the code since: 1.0.0

## Context

Every company's invoices, customers and keys live on the same platform. No company may read or change another's, on any route, and a query that forgets its company must not return every company's rows.

## Considered options

1. One schema: `company_id` on each business table, added to every query by a global scope.
2. One schema, with each query filtering by company by hand.
3. A database for each company.

## Decision

Option 1. Every business table carries `company_id`. A company's models use [`BelongsToCompany.php`](../../backend/app/Modules/Identity/Tenancy/BelongsToCompany.php), whose [`CompanyScope.php`](../../backend/app/Modules/Identity/Tenancy/CompanyScope.php) adds the current company to every query and fails closed: with no current company, the query throws. [`ResolveCurrentCompany.php`](../../backend/app/Modules/Identity/Http/Middleware/ResolveCurrentCompany.php) sets that company from the API key, or from `X-Company-Id` and the user's membership, before route binding. [Design decisions](../architecture.md#design-decisions) gives the detail.

## Consequences

The gain: one database and the same migrations for every company, and a new route isolated from the start. A filter written by hand leaks data the day one is forgotten, and a database for each company multiplies the migrations, the connections and the cost. The cost: every query depends on the scope. 27 places turn it off on purpose with `withoutGlobalScope`, in the sweepers, the status and check commands, the API keys and the invitations, which work across companies or before one is known.

## Confirmation

[`TenantIsolationTest::test_every_record_of_another_company_answers_404`](../../backend/tests/Integration/Identity/TenantIsolationTest.php) walks every API route that names a record. Another company's record answers 404 to a read or a deletion, and a change answers as it does for a record that does not exist. [`test_another_company_cannot_be_acted_on_by_header_or_by_api_key`](../../backend/tests/Integration/Identity/TenantIsolationTest.php) gets 403 for another company's `X-Company-Id`, with a session and with an API key. `make test-backend` runs both.
