# 3. Consecutive numbers without gaps

**English** · [Español](../es/adr/0003-consecutive-numbers-without-gaps.md)

- Status: accepted
- Date: 2026-12-14
- In the code since: 1.0.0

## Context

A numbering range is a span of numbers the DIAN authorizes. Its invoices take them in order, with no number skipped or repeated, even when several issues from the range run at once, or one fails after it took its number.

## Considered options

1. The number at issue, inside the issue's transaction, under a lock on the range's row.
2. An auto-increment column or a database sequence.
3. The number when the draft is created.

## Decision

Option 1. A draft has no number. [`IssueDocument.php`](../../backend/app/Modules/Billing/Services/IssueDocument.php) locks an invoice's row and then its range's (`SELECT … FOR UPDATE`), so issues of one range queue for it. A note locks its range, then the invoice it corrects, and its own row last. A new draft of a note refers to the first two in that order. So notes of one invoice issued at the same time queue too, and one that waits holds no note that another one reads. The issue takes the range's next number and moves it on in the same transaction. A failure rolls the number back with everything else. The issue of a credit note can still meet in a deadlock with the acceptance or the resend of another note of its invoice, and with a change that moves another draft of the invoice to its range. After one, the transaction runs again, up to five attempts in all, or the whole request does when it has an `Idempotency-Key`. [Design decisions](../architecture.md#design-decisions) gives the detail.

## Consequences

The gain: a range's numbers have no gaps and no repeats, whatever fails. An auto-increment or a sequence keeps the value a rolled-back transaction took, and a deleted draft would leave its number unused. The cost: two issues from the same range wait for each other, and so do two notes of the same invoice.

## Confirmation

[`IssueTest::test_simultaneous_issues_take_consecutive_numbers_without_gaps_or_repeats`](../../backend/tests/Integration/Billing/IssueTest.php) issues 12 drafts from 12 processes at once, and gets the numbers 1 to 12. [`test_missing_requirements_answer_422_and_consume_no_number`](../../backend/tests/Integration/Billing/IssueTest.php) refuses an issue and leaves the range's next number at 1. `make test-backend` runs both. On the running stack, `make stress` issues 60 invoices from 20 processes and checks their numbers for gaps and repeats.
