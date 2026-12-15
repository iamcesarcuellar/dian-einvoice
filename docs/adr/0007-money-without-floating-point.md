# 7. Money without floating point

**English** · [Español](../es/adr/0007-money-without-floating-point.md)

- Status: accepted
- Date: 2026-12-14
- In the code since: 1.0.0

## Context

An invoice's amounts go to the DIAN, whose rules check each total against its lines, and to the customer. Binary floating point cannot hold most decimal amounts exactly: sums drift, and a value on a half can round either way. The annex asks for amounts rounded half to even, to two decimals.

## Considered options

1. Decimal columns, decimal strings in the API, and `BigDecimal` arithmetic.
2. Floating-point numbers, rounded at the end.
3. Whole cents in integer columns.

## Decision

Option 1. Amounts are `decimal(18,2)` columns, and quantities and unit prices `decimal(18,6)`. They travel through the API as decimal strings. [`DocumentCalculator.php`](../../backend/app/Modules/Billing/Domain/DocumentCalculator.php) calculates a document's lines, taxes, withholdings and totals with brick/math's `BigDecimal`. It rounds half to even to two decimals, as section 5.2.1 of the annex asks: each line's base, its discount and its tax. Each total is the exact sum of its lines. The XML, the CUFE and the QR add stored amounts with `BigDecimal` too. The invoice editor shows the API's figures, and the payment editor adds typed amounts in integer cents ([`money.ts`](../../frontend/src/lib/money.ts)). [dian-conformance.md](../dian-conformance.md#rounding) gives the annex's rules.

## Consequences

The gain: the totals always add up, and the DIAN's rules on them hold exactly. Floating point drifts, and whole cents cannot hold six-decimal prices. The cost: the backend's calculations go through a library, not the language's operators, except for the dashboard, which sums in SQL. A tax subtotal may differ from its base times its rate by half a cent per line, and a document has at most 200 lines: inside the annex's tolerance of two pesos.

## Confirmation

[`DocumentCalculatorTest`](../../backend/tests/Unit/Billing/DocumentCalculatorTest.php): `test_the_line_base_rounds_half_to_even` rounds 0.125 to 0.12 and 0.135 to 0.14, and `test_the_identities_of_the_totals_always_hold` checks the totals of 300 random documents. `make test-backend` runs them.
