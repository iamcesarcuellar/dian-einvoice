# 15. Two languages, checked

**English** · [Español](../es/adr/0015-two-languages-checked.md)

- Status: accepted
- Date: 2026-12-14
- In the code since: 1.1.0

## Context

The companies and their customers work in Colombian Spanish, and the DIAN's terms are Spanish. Developers may prefer English. Texts kept in two languages drift apart.

## Considered options

1. English and Colombian Spanish, with checks on every translation.
2. English only.
3. Both languages, kept in step by hand.

## Decision

Option 1. English is the default. The web app sends its language in `Accept-Language`, and the API's messages follow it ([`NegotiateLanguage.php`](../../backend/app/Http/Middleware/NegotiateLanguage.php)). Each company chooses its documents' language: the PDF, the customer email and the texts its chain stores ([`Language.php`](../../backend/app/Support/Language.php)). Every document has a Spanish translation; each one written by hand carries its original's SHA-256. The API reference has a Spanish copy, whose texts come from one catalog ([`es.json`](../../backend/resources/api-reference/es.json)).

## Consequences

The gain: a company works and sends its documents in its language, and an integrator reads either. A missing key, a lost placeholder or a stale translation fails a check before reaching a reader. English only does not suit people who work in Spanish; by hand, a change in one language goes unseen in the other. The cost: every text twice, and a changed English document fails `make docs-check` until its translation follows and `make docs-stamp` seals it.

## Confirmation

[`i18n.test.ts`](../../frontend/src/i18n/i18n.test.ts) and [`TranslationFilesTest`](../../backend/tests/Unit/Support/TranslationFilesTest.php) fail when the languages differ in a key, a placeholder or a plural form. [`LanguageTest`](../../backend/tests/Integration/Security/LanguageTest.php) covers the API, and [`spanish.spec.ts`](../../e2e/tests/spanish.spec.ts) the web app, the PDF and the email. `make test` and `make e2e` run them. `make docs-check` holds each translation to its original's code, links, figures and structure ([`translations.mjs`](../../e2e/docs/translations.mjs)), and the Spanish reference to the English contract ([`reference.mjs`](../../e2e/docs/reference.mjs)). No check judges whether a translation means what its original says.
