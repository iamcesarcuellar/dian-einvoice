# 8. Frozen copies

**English** · [Español](../es/adr/0008-frozen-copies.md)

- Status: accepted
- Date: 2026-12-14
- In the code since: 1.0.0

## Context

An issued document is a legal record: it goes to the DIAN and to the customer. Its company, its customer, its items and its taxes keep changing after the issue. An issued document must keep saying what it said when it was issued.

## Considered options

1. Copies on the document of the data it was issued with.
2. References to the current records, read whenever the document is shown or sent.
3. A version history for each kind of record, with each document pointing to the versions it used.

## Decision

Option 1. When a draft is saved, each line copies its item's code, description and unit, and its tax's code, name and rate ([`DocumentPricing.php`](../../backend/app/Modules/Billing/Services/DocumentPricing.php)). At issue, [`IssueDocument.php`](../../backend/app/Modules/Billing/Services/IssueDocument.php) writes the company's, the customer's and the numbering's data into `company_snapshot`, `customer_snapshot` and `numbering_snapshot` ([`DocumentSnapshots.php`](../../backend/app/Modules/Billing/Services/DocumentSnapshots.php)). The XML, the PDF, the email and the API read these copies. [Data model](../architecture.md#data-model) gives the detail.

## Consequences

The gain: a later change to a contact, an item or a tax never rewrites an issued document. References would rewrite it, and versions would add a history to every kind of record. The cost: the same data is stored on every document, and a correction is a credit or debit note, never an edit.

## Confirmation

[`IssueTest::test_an_issued_document_cannot_be_issued_again_changed_or_deleted`](../../backend/tests/Integration/Billing/IssueTest.php) gets 409 for an edit and a deletion, and finds the number, the total and the notes unchanged. [`ChainTest::test_regenerating_on_a_later_day_moves_the_dates_and_the_cufe_but_never_of_an_accepted_document`](../../backend/tests/Integration/Dian/ChainTest.php) covers what may move: the dates and the CUFE of a document not yet accepted. [`IssueTest::test_an_issued_document_keeps_its_copies_after_its_customer_item_and_tax_change`](../../backend/tests/Integration/Billing/IssueTest.php) changes the contact, the item and the tax rate after an issue. The API, the signed XML and the email's recipient keep what the document was issued with. [`IssueTest::test_a_draft_whose_tax_rate_changed_is_refused_until_it_is_saved_again`](../../backend/tests/Integration/Billing/IssueTest.php) gets 422 for a draft whose tax rate changed after it was saved. Saved again, the draft takes the current rate. [`IssueTest::test_a_note_keeps_the_tax_rates_of_its_invoice`](../../backend/tests/Integration/Billing/IssueTest.php) issues a credit note at its invoice's rate after that rate changed. `make test-backend` runs them. No test reads the PDF or the email's text after such a change, and none checks the company's or the numbering's copy after they change.
