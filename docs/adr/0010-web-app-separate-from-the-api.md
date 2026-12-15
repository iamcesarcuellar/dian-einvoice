# 10. A web app separate from the API

**English** · [Español](../es/adr/0010-web-app-separate-from-the-api.md)

- Status: accepted
- Date: 2026-12-14
- In the code since: 1.0.0

## Context

People use the web app, and integrations the public API, to issue, follow and collect the same documents. If the web app can do something the API cannot, integrations fall behind.

## Considered options

1. A separate web app that calls the public API, as an integration does.
2. Pages the backend renders, next to the API.
3. A separate web app with an API of its own.

## Decision

Option 1. The web app ([`frontend/`](../../frontend)) is a Vue 3 application, built and deployed separately. It calls the backend under `/api/v1` ([`client.ts`](../../frontend/src/api/client.ts)), and `/sanctum/csrf-cookie` for its CSRF cookie. The backend renders no page except for the API reference. Documents, contacts, items and payments take a session or an API key on the same routes ([`ApiMiddleware.php`](../../backend/app/Http/ApiMiddleware.php)). Only a session reaches the account and the companies. The team, the API keys, the webhooks, the DIAN settings, the dashboard, the search and the development tools take one too, and a key gets 403 there ([`RejectApiKeys.php`](../../backend/app/Modules/Developers/Http/Middleware/RejectApiKeys.php)).

## Consequences

The gain: what the web app does with documents, an integration does with a key, documented in the API reference. Rendered pages, or an API of the web app's own, could do what the public API cannot. The cost: two applications to build and deploy, and routes for the session alone.

## Confirmation

[`EdgeTest::test_every_route_of_the_application_is_one_the_edge_sends_to_the_api`](../../backend/tests/Integration/Security/EdgeTest.php) finds every backend route under `/api`, `/sanctum` or `/docs` ([`paths.json`](../../backend/resources/http/paths.json)), except for a development script. [`PublicApiTest::test_only_an_active_key_signs_in`](../../backend/tests/Integration/Developers/PublicApiTest.php) gets 403 for a key on the dashboard, the only route for the session alone tested with one. `make test-backend` runs both. `make docs-examples` issues and follows an invoice with a key. Nothing tests that the backend renders no page.
