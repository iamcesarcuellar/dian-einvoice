# Contributing

**English** · [Español](CONTRIBUTING.es.md)

Thank you for taking the time. dian-einvoice is a personal reference project maintained by one person. So the bar for a change is that it keeps every claim in the README true and every check green.

## Before you start

- Open an issue first for anything beyond a small fix, so we agree on the approach before you spend time on it.
- Report security issues privately, never in a public issue: see [SECURITY.md](SECURITY.md).
- Everything runs in Docker Compose through the Makefile, and nothing is installed on the host. `make help` lists the targets, and `make demo` starts the local stack with the synthetic demo data. [docs/README.md](docs/README.md) indexes the documentation.

## Repository rules

- **The DIAN is always the local simulator** (`simulator/`), and AWS is always the local emulator (`make cloud-up`). A change never talks to the real DIAN, never needs an AWS account, and costs nothing to run.
- **Synthetic data only.** Every person, company, NIT and document in the demo data, the tests and the docs is made up and labeled as such. Examples are set in Medellín, Antioquia. Never name a real company as a user, customer or inspiration of the project.
- **Multi-tenancy.** Every business table carries `company_id`, and every query is scoped to the current company. A change to a query keeps it scoped and comes with an isolation test.
- **The web app and the backend stay apart.** They talk only through the HTTP API under `/api/v1`.
- **Cloud resources are code.** Shared and stateful resources and IAM roles live in the CDK app (`infra/cdk`). Functions and their triggers live in the serverless service (`infra/functions`). Application code reaches AWS only through the adapters behind its interfaces.
- **English in code, comments and commit messages.**
- **The documentation in English and in Spanish.** English is written first, and it is the source. Each document has its Spanish translation under the same name: in docs/es, in docs/es/runbooks, in docs/es/adr, and as the .es files at the root. The translations use the terms of the glossary in [docs/README.md](docs/README.md#the-documentation-in-spanish). A change to a document carries its translation in the same commit: `make docs-check` fails when a translation falls behind its original, leaves out its code, links, figures or structure, or keeps a paragraph in English.
- **Sealing a translation.** Each translation written by hand carries the SHA-256 of its original, in a comment under its language line (NOTICE.es.txt, in its last line). Once the translation says what the original says, `make docs-stamp` writes the new SHA-256 into each translation whose code, links, figures and structure match its original, and into no other.
- **The API reference in Spanish.** A change to the API's code or to its PHPDoc changes the reference: `make openapi` writes openapi.json and openapi.es.json again, and `make test-backend` fails until both match the code. A new or changed English text of the reference needs its Spanish in `backend/resources/api-reference/es.json`, one entry for each paragraph, list item, table row or heading. `make docs-check` names each block left without one.
- **Playwright moves as one.** `@playwright/test` in `e2e/package.json` and the Playwright image in `compose.yaml` must be the same version, so Dependabot proposes neither: raise both by hand, in one change.
- **The backend's PHP image moves by hand.** `backend/Dockerfile` names an exact FrankenPHP tag, which carries the PHP patch, and an exact version of the redis extension. Under such a tag, Dependabot proposes a newer FrankenPHP only for the same PHP patch, and it reads no extension's version. Raise the PHP patch and the redis version by hand, in one change, and build the image without the layer cache first: `docker compose build --no-cache --pull api`. A cached layer hides a redis version that the image's installer cannot build.

## Checks

Run the checks for the parts you touched. Continuous integration runs the same targets (`.github/workflows/ci.yml`):

```sh
make lint            # formatters and linters; the docs' links, targets, files, images, diagrams, translations and test totals; the cost estimate and the load test's page
make analyse         # PHPStan level 10, vue-tsc and tsc, strict
make test            # backend, web app, simulator, infrastructure and tooling tests
make coverage        # the line coverage of the backend's tests and the web app's unit tests: docs/coverage.md and the README, and the core's thresholds
make demo && make e2e && make checks   # the checks include the examples of both READMEs and both API guides
make security        # dependency audits, licenses, the files of third parties (NOTICE) and the secret scan
make cdk-check       # synthesis of both stages, cdk-nag, cfn-lint and actionlint
```

New behavior comes with a test or a check. `make fix` applies the formatters.

A change to what the load test runs, or to how it judges a run, comes with a new measurement: `make load` on the committed change, `make load-save` for each run to publish, and `make load-report` for [docs/performance.md](docs/performance.md), its charts and the READMEs' sentence. Continuous integration runs only the load test's `smoke` scenario.

## Commits and pull requests

- One topic per pull request, with a short description of what changed and how you verified it.
- Commit messages follow `type: summary` in the imperative mood (`feat:`, `fix:`, `docs:`, `test:`, `style:`), as in the history.
- By contributing, you agree that your contribution is licensed under the project's [MIT License](LICENSE).
