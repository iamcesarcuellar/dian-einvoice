# Local development commands. Everything runs inside Docker Compose; nothing is installed on the host.

export HOST_UID := $(shell id -u)
export HOST_GID := $(shell id -g)

# Compose reads the secrets of the stack (Redis password, simulator admin token) from the environment file
# of the backend, the same file Laravel reads; make env creates it and fills them in.
COMPOSE := docker compose --env-file backend/.env

# The language of the demo data of make demo, make seed and make cloud-demo: en (the default) or es. In Spanish every
# text of the data is Spanish and both demo companies issue their documents in Spanish; the documents, the amounts
# and the dates are the same.
LOCALE ?= en
ifeq ($(filter $(LOCALE),en es),)
$(error LOCALE must be en or es, not "$(LOCALE)")
endif
DEMO_SEEDER := $(if $(filter es,$(LOCALE)),SpanishDemoSeeder,DatabaseSeeder)

# Size of make stress.
INVOICES ?= 60
CONCURRENCY ?= 20

# Size of make chaos.
CHAOS_INVOICES ?= 40

# The emulated cloud (compose profile cloud): the local AWS emulator, which runs the application as Lambda
# functions behind the edge, the CDK app, the serverless service of the functions (osls) and the proxy in front of
# the edge.
CLOUD := $(COMPOSE) --profile cloud
# What make up stops of the emulated cloud: the proxy on the ports of the web app and the API, and the emulator,
# which runs the functions (scripts/cloud/containers.sh then removes the containers it started for them).
CLOUD_APP := cloud-gateway floci
# osls and the scripts of the functions, on the network of the stack.
FUNCTIONS := $(CLOUD) run --rm --no-deps -T functions-deploy
# The deployment of the local stage, the same script as a real account (scripts/deploy.sh, docs/deployment.md).
DEPLOY = BUILD="$(BUILD)" sh scripts/deploy.sh local

# Size of make cloud-drill: invoices of the baseline, then those issued while the DIAN is down.
DRILL_INVOICES ?= 3
DRILL_INCIDENT_INVOICES ?= 5

# Size of make cloud-check: invoices of the fast path, then those issued while the functions are killed.
CLOUD_INVOICES ?= 30
CLOUD_CHAOS_INVOICES ?= 10
export CLOUD_CHAOS_INVOICES

# docker compose builds the images that changed before using them. CI builds them beforehand with its layer
# cache and sets BUILD empty, so compose uses them as they are.
BUILD ?= --build

TARGETS := up down logs ps seed demo stress chaos dian-check dian-toolbox dian-schematron delivery-check clean clean-images nuke sh-api sh-web screenshots payments-check api-check docs-examples openapi ui-check lint analyse fix test test-backend test-frontend test-simulator test-infra test-tools coverage e2e checks load load-scenario load-up load-down security licenses docs-check docs-stamp cost cloud-up cloud-demo cloud-down cloud-clean cloud-check cloud-alarm-check cloud-follow cloud-alarms cloud-e2e cloud-artisan cdk-check migrations-check cloud-deploy cloud-drill cloud-dead-letters cloud-dead-letters-purge cloud-redrive cloud-errors cloud-functions cloud-rotate

.PHONY: env help $(TARGETS)

# make with no target lists the targets.
.DEFAULT_GOAL := help

# The groups of make help, in order. Each target names its group and says what it does on its own line, after ##.
HELP_GROUPS := Get started|Local stack|Quality|Checks on the running stack|Load test|Emulated cloud|Emulated cloud operations|Clean up

help: ## Get started | List every target by group, one line each (the default target)
	@awk -v groups='$(HELP_GROUPS)' 'BEGIN { FS = ":.*## " } /^[a-z][a-z0-9-]*:.*## / { split($$2, part, " [|] "); lines[part[1]] = lines[part[1]] sprintf("  %-26s %s\n", $$1, part[2]) } END { count = split(groups, order, "|"); for (i = 1; i <= count; i++) if (order[i] in lines) printf "%s\n%s\n", order[i], lines[order[i]] }' $(firstword $(MAKEFILE_LIST))

# Every target runs compose with backend/.env: it is created and its secrets filled in first.
$(TARGETS): env

# backend/.env from backend/.env.example when missing, with a random Redis password and simulator admin
# token when they are empty (scripts/env.sh). Never committed; values already set are kept.
env: ## Local stack | Create backend/.env from backend/.env.example with random local secrets (every target runs it)
	@sh scripts/env.sh backend/.env

# Build images if needed, start the stack, wait for the database, Redis and the local mailbox, install missing dependencies,
# generate the key, migrate, and start the queue workers and the outbox relay with the current code.
up: ## Get started | Build what changed and start the local stack: API, web app, workers, relay, DIAN simulator, mailbox
	$(if $(BUILD),$(COMPOSE) build)
	$(CLOUD) stop $(CLOUD_APP)
	@sh scripts/cloud/containers.sh remove
	$(COMPOSE) up -d --wait db redis mail
	test -d backend/vendor || $(COMPOSE) run --rm --no-deps api composer install --no-interaction
	grep -Eq '^APP_KEY=.+' backend/.env || $(COMPOSE) run --rm --no-deps api php artisan key:generate --no-interaction
	test -d frontend/node_modules || $(COMPOSE) run --rm --no-deps web pnpm install --frozen-lockfile
	$(COMPOSE) up -d api web simulator
	$(COMPOSE) exec api php artisan migrate --force --no-interaction
	$(COMPOSE) up -d --force-recreate worker relay
	@echo "Web app: http://localhost:8601  API: http://localhost:8600/api/v1/health  API reference: http://localhost:8600/docs/api (in Spanish: /docs/api/es)  DIAN simulator and webhook receiver: http://localhost:8602/health  Local mailbox: http://localhost:8603"

# Stop and remove this project's containers, those of the emulated cloud and those its emulator started for
# the functions too, and the load test's stack, which an interrupted make load may leave, with its volumes
# (scripts/load.sh down); every other volume is kept.
down: ## Get started | Stop and remove this project's containers, the emulated cloud's and the load test's included; keep the local data
	@sh scripts/cloud/containers.sh remove
	$(CLOUD) down
	@sh scripts/load.sh down

# Follow the logs of every service.
logs: ## Local stack | Follow the logs of every service
	$(COMPOSE) logs -f --tail=100

# Show the state of this project's containers, with the result of the healthcheck of each service.
ps: ## Local stack | Show this project's containers and their health
	$(COMPOSE) ps

# Rebuild the database from scratch and load the synthetic demo data, in English or with LOCALE=es in Spanish; local
# data is lost. The workers and the relay are stopped meanwhile: the demo runs its invoices through the chain itself,
# in line.
seed: ## Local stack | Rebuild the database and reload the synthetic demo data, LOCALE=en|es (local data is lost)
	$(COMPOSE) stop worker relay
	$(COMPOSE) exec api php artisan migrate:fresh --seed --seeder=$(DEMO_SEEDER) --force --no-interaction || { $(COMPOSE) up -d worker relay; exit 1; }
	$(COMPOSE) up -d worker relay

# Start the stack and load the synthetic demo data, in English or with LOCALE=es in Spanish.
demo: up ## Get started | Start the local stack and load the synthetic demo data, LOCALE=en|es: the quick start
	@$(MAKE) --no-print-directory seed

# On a temporary company, issue INVOICES invoices from CONCURRENCY parallel processes, check the numbers have
# no gaps or repeats, and time the whole chain from issue to acceptance by the DIAN simulator.
stress: ## Checks on the running stack | Issue INVOICES invoices from CONCURRENCY processes: timed, with no gaps or repeats
	$(COMPOSE) exec api php artisan billing:stress --invoices=$(INVOICES) --concurrency=$(CONCURRENCY)

# On a temporary company, issue CHAOS_INVOICES invoices, kill both workers and the relay while the chain runs,
# start them again, restart the DIAN simulator, and check every invoice ends accepted once, without gaps.
chaos: ## Checks on the running stack | Kill the workers and the relay mid-chain: every invoice still ends accepted once
	@sh scripts/chaos.sh $(CHAOS_INVOICES)

# Check the CUFE against the DIAN annex example, validate an issued demo invoice XML against the official XSD, sign it and verify the signature with xmlsec1 (and that a tampered copy fails), and verify with xmlsec1 the signatures of a demo credit note, a demo debit note and the AttachedDocument of a delivered demo invoice (and that a copy with the invoice inside it changed fails).
dian-check: ## Checks on the running stack | Check the CUFE against the annex, the XML against the official XSD and every signature with xmlsec1, the AttachedDocument's included
	$(COMPOSE) exec api php artisan dian:check

# The DIAN e-invoicing toolbox v1.9 (scripts/dian-toolbox.sh, compose service dian-toolbox, profile tools), which the
# repository does not redistribute (NOTICE): downloaded once from the DIAN into backend/storage/app/dian-toolbox, which
# git ignores, checked against its SHA-256 and extracted; then the schemas of backend/resources/dian/xsd are compared
# with the toolbox's own, byte for byte. The stack need not be up.
dian-toolbox: ## Quality | Download the DIAN toolbox once, check its SHA-256 and compare its schemas with the repository's
	$(COMPOSE) --profile tools run --rm --no-deps -T dian-toolbox

# Optional, outside every other check: the schematron of the DIAN toolbox (XSL/DIAN-UBL21-model-compiled.xsl and
# Schemes/listacodigos v1.6, both of 2019) over the demo invoice with a discount and ReteIVA, credit note and debit
# note of Demo Comercial SAS (run make demo first). make dian-toolbox runs first. SaxonJS and SchXslt are
# downloaded once into the schematron-tools volume. The findings listed below come from rules older than annex 1.9
# and pass, each with its reason (document|rule|text of the message|reason); any other finding fails.
define DIAN_SCHEMATRON_OUTDATED
invoice|FAD03||ProfileID: annex 1.9 (FAD03) asks "DIAN 2.1: Factura Electrónica de Venta", the 2019 rule the literal "DIAN 2.1".
invoice|FAD09c||Issue date more than five days back: annex 1.9 removed FAD09c (section 2.1), and the demo dates its documents in the past.
invoice|FAJ26|O-48|Fiscal responsibility O-48 of table 13.2.6.1, newer than the 2019 list.
invoice|AA06|'10'|CustomizationID 10, the standard operation of table 13.1.5.1, is missing from the 2019 list.
invoice|AA11||Annex 1.9 asks the literal CUFE-SHA384 (FAD08); the 2019 list has SHA-256, SHA-384 and SHA-512.
invoice|HD06|'O-48'|Fiscal responsibility O-48 of table 13.2.6.1, newer than the 2019 list.
invoice|HD06|'O-15;O-23'|Several responsibilities joined with ";", as FAJ26 of annex 1.9 asks; the 2019 rule compares the whole value with its list.
credit-note|CAD03||ProfileID: annex 1.9 (CAD03) asks "DIAN 2.1: Nota Crédito de Factura Electrónica de Venta".
credit-note|CAD09c||Issue date more than five days back: annex 1.9 removed CAD09c (section 2.1).
credit-note|CAD02||CustomizationID 20, a credit note that references an invoice (table 13.1.5.2 of annex 1.9).
credit-note|CAJ26|O-48|Fiscal responsibility O-48 of table 13.2.6.1, newer than the 2019 list.
credit-note|AA06|'20'|CustomizationID 20 of table 13.1.5.2 is missing from the 2019 list.
credit-note|AA11||Annex 1.9 asks the literal CUDE-SHA384 (CAD08); the 2019 list has SHA-256, SHA-384 and SHA-512.
credit-note|HF03|'3'|Concept 3 of table 13.2.4: annex 1.9 and the toolbox examples write it with one digit, the 2019 list as 03.
credit-note|HD06|'O-48'|Fiscal responsibility O-48 of table 13.2.6.1, newer than the 2019 list.
debit-note|DAD03||ProfileID: annex 1.9 (DAD03) asks "DIAN 2.1: Nota Débito de Factura Electrónica de Venta".
debit-note|DAD09c||Issue date more than five days back: annex 1.9 removed DAD09c (section 2.1).
debit-note|DAD02||CustomizationID 30, a debit note that references an invoice (table 13.1.5.3 of annex 1.9).
debit-note|DAJ26|O-48|Fiscal responsibility O-48 of table 13.2.6.1, newer than the 2019 list.
debit-note|AA06|'30'|CustomizationID 30 of table 13.1.5.3 is missing from the 2019 list.
debit-note|AA11||Annex 1.9 asks the literal CUDE-SHA384 (DAD08); the 2019 list has SHA-256, SHA-384 and SHA-512.
debit-note|HF03|'1'|Concept 1 of table 13.2.5: the 2019 rule checks every ResponseCode against the credit note list, written with two digits.
debit-note|HD06|'O-48'|Fiscal responsibility O-48 of table 13.2.6.1, newer than the 2019 list.
debit-note|HD06|'O-15;O-23'|Several responsibilities joined with ";", as DAJ26 of annex 1.9 asks; the 2019 rule compares the whole value with its list.
endef
export DIAN_SCHEMATRON_OUTDATED

dian-schematron: dian-toolbox ## Checks on the running stack | Optional: run the DIAN toolbox's 2019 schematron over the demo documents
	$(COMPOSE) --profile tools run --rm --no-deps -T schematron

# On an accepted demo invoice: validate its AttachedDocument against the official XSD (signed invoice and
# ApplicationResponse inside), read its PDF with poppler (pages, number, CUFE), and find its email in the local mailbox.
# Then the same on the largest invoice, 200 lines with every text at its limit, in English and in Spanish: each one goes in
# over HTTP, on a temporary company of its own, deleted at the end, and the queue workers take it to its customer's email
# with the memory they have (compose.yaml).
delivery-check: ## Checks on the running stack | Validate the AttachedDocument against its XSD, read the PDF with poppler and find the email in the mailbox, of a demo invoice and of the largest one, which goes through the workers
	$(COMPOSE) exec api php artisan delivery:check

# On a temporary company of its own, deleted at the end: an accepted invoice and 20 simultaneous payments
# of a tenth of its balance. Exactly 10 must fit, the balance must end at zero, and the receipts have no gaps.
payments-check: ## Checks on the running stack | Record twenty simultaneous payments of a tenth of a balance: exactly ten fit
	$(COMPOSE) exec api php artisan payments:check

# The examples of both READMEs and of both API guides, docs/api-guide.md and docs/es/api-guide.md, against the demo
# (make demo, in either language), as a reader runs them (e2e/docs/examples.mjs, in the container of the browser
# tooling, the repository read-only): each curl block runs and prints what the docs say it prints, and each guide's
# webhook signature examples in Node.js and PHP verify the Standard Webhooks reference example and a real webhook of the
# demo; the PHP ones run next, in the api image. Each run adds invoices, contacts and items to Demo Comercial SAS
# (docs/limitations.md says how many); the keys and subscriptions it creates are revoked and deleted.
docs-examples: ## Checks on the running stack | Run the examples of both READMEs and both API guides against the demo, webhook signatures included
	$(COMPOSE) --profile e2e run --rm --no-deps --use-aliases -T -v $(CURDIR):/repo:ro e2e node docs/examples.mjs /repo
	$(COMPOSE) run --rm --no-deps -T -v $(CURDIR)/e2e/test-results/docs-examples:/examples:ro api sh -c 'php /examples/verify.php && php /examples/verify-es.php'

# On a temporary company of its own, deleted at the end, and over HTTP with API keys only: idempotent issue
# (repeat, other body, 10 at once), a read-only key refused, signed webhooks in the local receiver, a
# webhook retried after two HTTP 500, and the rate limit answering 429 with Retry-After.
api-check: ## Checks on the running stack | Check the public API over HTTP with API keys: idempotency, webhooks, rate limits
	$(COMPOSE) exec api php artisan api:check

# Type-check and build the web app for production (into /tmp of its container), then sign in over HTTP as the synthetic demo user and check that GET /dashboard and GET /search?q=SETP of Demo Comercial SAS return data.
ui-check: ## Checks on the running stack | Type-check and build the web app, then read the dashboard and the search over HTTP
	$(COMPOSE) exec -T web sh -c 'pnpm typecheck && pnpm exec vite build --outDir /tmp/ui-check-dist --emptyOutDir'
	$(COMPOSE) exec -T api php artisan ui:check

# Formatters and linters, checking only: Laravel Pint for the backend, ESLint and Prettier for the web app, Prettier
# for the browser tests' TypeScript (e2e/tests and e2e/playwright.config.ts), the one of the web app's image with the
# web app's settings, ESLint for the simulator and the CDK app, the syntax of the scripts of the functions, and the
# documentation (make docs-check). Each one runs in a throwaway container of its service; the stack need not be up.
lint: ## Quality | Run the formatters and linters, then docs-check; the stack need not be up
	$(COMPOSE) run --rm --no-deps -T api vendor/bin/pint --test
	$(COMPOSE) run --rm --no-deps -T web sh -c 'pnpm lint && pnpm format:check'
	$(COMPOSE) run --rm --no-deps -T -v $(CURDIR)/e2e:/e2e:ro web pnpm exec prettier --config .prettierrc.json --check '/e2e/tests/**/*.ts' /e2e/playwright.config.ts
	$(COMPOSE) --profile tools run --rm $(BUILD) -T simulator-dev npm run lint
	$(CLOUD) run --rm --no-deps $(BUILD) -T cdk npm run lint
	$(CLOUD) run --rm --no-deps $(BUILD) -T functions sh -c 'for script in scripts/*.mjs; do node --check "$$script" || exit 1; done'
	@$(MAKE) --no-print-directory docs-check

# The documentation holds true, in English and in Spanish (e2e/docs/check.mjs, in the browser tooling of profile e2e,
# the repository read-only): every make target and file both READMEs, both indexes, the reference documents and the
# decision records name exists, every relative link and anchor of every Markdown file resolves, every image exists and
# keeps to its size (a screenshot 400 KB, a GIF 5 MB), and Mermaid draws every diagram. Every document has its Spanish
# translation, which carries the SHA-256 of the original it follows and keeps its code, links, figures and structure,
# with no paragraph left in English (e2e/docs/translations.mjs; the declared differences in
# e2e/docs/translations.json). The decision records keep their form, their numbering and their index in both
# languages (e2e/docs/decisions.mjs). The Spanish API reference has the same contract as the English one, with every
# text a person reads translated or declared the same (e2e/docs/reference.mjs). The total of tests on each README's
# first screen is the sum of its test rows, and the tooling's count that of its breakdown (e2e/docs/totals.mjs).
# docs/cost.md is what make cost writes, and docs/performance.md, its Spanish pair, their charts and both READMEs'
# sentence on the load test are what make load-report writes from the runs in scripts/load/runs (e2e/load/report.mjs
# --check), with no figure written by hand.
docs-check: ## Quality | Check the docs' make targets, files, links, anchors, images, diagrams, translations and decision records, the Spanish API reference, the READMEs' test totals, the cost estimate and the load test's page
	$(COMPOSE) --profile e2e run --rm --no-deps -T -v $(CURDIR):/repo:ro e2e sh -c 'npm ci --no-audit --no-fund && node docs/check.mjs /repo && node /repo/scripts/cost/estimate.mjs --check /repo && node load/report.mjs --check /repo'

# Seal the Spanish translations that follow their original again (e2e/docs/stamp.mjs): the original's SHA-256 goes
# into the stamp line of each translation that passes every check of docs-check against it, and into no other.
docs-stamp: ## Quality | Seal again each Spanish translation that follows its original: code, links, figures and structure
	$(COMPOSE) --profile e2e run --rm --no-deps -T -v $(CURDIR):/repo e2e node docs/stamp.mjs /repo

# docs/cost.md and its Spanish version, the estimate of what the prod stage would cost a month in us-east-1, computed by
# scripts/cost/estimate.mjs (no dependencies, no network) from scripts/cost/prices.json, the unit prices with their
# sources, and scripts/cost/usage.json, the assumptions with theirs. make docs-check fails when either page is not
# what they give.
cost: ## Quality | Write docs/cost.md and its Spanish version again from the prices and assumptions in scripts/cost
	$(COMPOSE) run --rm --no-deps -T -v $(CURDIR):/repo web node /repo/scripts/cost/estimate.mjs /repo

# Static analysis: PHPStan with Larastan (level in backend/phpstan.neon, no baseline), vue-tsc and tsc (simulator, CDK
# app and the origin verifier of the edge), all strict.
analyse: ## Quality | Run static analysis: PHPStan level 10 without a baseline, vue-tsc and tsc, all strict
	$(COMPOSE) --profile tools run --rm --no-deps -T api-analyse vendor/bin/phpstan analyse --no-progress --memory-limit=1800M
	$(COMPOSE) run --rm --no-deps -T web pnpm typecheck
	$(COMPOSE) --profile tools run --rm $(BUILD) -T simulator-dev npm run typecheck
	$(CLOUD) run --rm --no-deps $(BUILD) -T cdk npm run typecheck
	$(CLOUD) run --rm --no-deps $(BUILD) -T functions npm run --silent typecheck

# Apply the formatters and the automatic fixes of the linters, the browser tests' format included.
fix: ## Quality | Apply the formatters and the linters' automatic fixes
	$(COMPOSE) run --rm --no-deps -T api vendor/bin/pint
	$(COMPOSE) run --rm --no-deps -T web pnpm fix
	$(COMPOSE) run --rm --no-deps -T -v $(CURDIR)/e2e:/e2e web pnpm exec prettier --config .prettierrc.json --write '/e2e/tests/**/*.ts' /e2e/playwright.config.ts
	$(COMPOSE) --profile tools run --rm $(BUILD) -T simulator-dev npm run fix
	$(CLOUD) run --rm --no-deps $(BUILD) -T cdk npm run fix

# Security of the dependencies and the repository, also a job of CI. Known vulnerabilities of the backend, the
# web app, the simulator, the CDK app, the serverless service of the functions and the browser tooling (e2e): high and
# critical ones fail. A production dependency whose license is not compatible with the MIT License of the project
# fails, and so does docs/third-party-licenses.md or its Spanish version when it is not what the lock files give
# (scripts/licenses.sh --check; make licenses writes both). Secrets in the git history and in the changes not
# committed yet fail (gitleaks, profile security: the rules and the public values of .gitleaks.toml, and the findings
# that are not secrets, by fingerprint, in .gitleaksignore). Each step runs in a container; the audits ask the public
# advisory databases of Packagist and npm.
security: ## Quality | Audit the dependencies, check their licenses against MIT and scan the history for secrets
	$(COMPOSE) run --rm --no-deps -T api composer audit --locked --no-interaction --abandoned=report --ignore-severity=low --ignore-severity=medium
	$(COMPOSE) run --rm --no-deps -T web pnpm audit --audit-level high
	$(COMPOSE) --profile tools run --rm $(BUILD) -T simulator-dev sh -c 'cd /workspace && npm audit --audit-level=high'
	$(COMPOSE) run --rm --no-deps -T -v $(CURDIR)/infra/cdk:/infra:ro web sh -c 'cd /infra && npm audit --audit-level=high --package-lock-only'
	$(COMPOSE) run --rm --no-deps -T -v $(CURDIR)/infra/functions:/infra:ro web sh -c 'cd /infra && npm audit --audit-level=high --package-lock-only'
	$(COMPOSE) run --rm --no-deps -T -v $(CURDIR)/e2e:/e2e:ro web sh -c 'cd /e2e && npm audit --audit-level=high --package-lock-only'
	@sh scripts/licenses.sh --check
	$(COMPOSE) --profile security run --rm -T gitleaks git /repo --config /repo/.gitleaks.toml --gitleaks-ignore-path /repo/.gitleaksignore --redact --no-banner
	$(COMPOSE) --profile security run --rm -T gitleaks git /repo --config /repo/.gitleaks.toml --gitleaks-ignore-path /repo/.gitleaksignore --redact --no-banner --pre-commit
	$(COMPOSE) --profile security run --rm -T gitleaks git /repo --config /repo/.gitleaks.toml --gitleaks-ignore-path /repo/.gitleaksignore --redact --no-banner --pre-commit --staged

# docs/third-party-licenses.md and its Spanish version: every production dependency of the five applications with its
# license, from their lock files (scripts/licenses.sh); it fails when a license is not compatible with the MIT License
# of the project.
licenses: ## Quality | Write docs/third-party-licenses.md and its Spanish version from the lock files
	@sh scripts/licenses.sh

# Every test that needs no browser: backend, web app, simulator, CDK app and the repository's tooling.
test: test-backend test-frontend test-simulator test-infra test-tools ## Quality | Run every test that needs no browser: backend, web app, simulator, infrastructure and tooling

# Unit tests of the backend, then its integration tests against the real MySQL (database dian_einvoice_test, created
# here and recreated by the tests), Redis (databases 3 and 4, not those of the stack) and the local DIAN simulator.
# They run in api-test, the image of api with a memory budget of its own (compose.yaml says why), and end by printing
# the container's memory peak and limit (backend/tests/run.sh). The repository is mounted read-only for the tests that
# read it: the runbooks (RUNBOOKS_DIR) and the exported API references, openapi.json and openapi.es.json (OPENAPI_DIR).
test-backend: ## Quality | Run the backend's unit and integration tests, against MySQL, Redis and the simulator
	$(COMPOSE) up -d $(BUILD) --wait db redis simulator
	$(COMPOSE) exec -T db sh -c 'MYSQL_PWD="$$MYSQL_ROOT_PASSWORD" mysql -uroot' < backend/tests/database.sql
	$(COMPOSE) --profile tools run --rm $(BUILD) --no-deps -T -v $(CURDIR):/repository:ro -e RUNBOOKS_DIR=/repository/docs/runbooks -e OPENAPI_DIR=/repository api-test sh tests/run.sh

# The line coverage of the backend's tests and of the web app's unit tests (docs/coverage.md). First the tests of make
# test-backend, against the same MySQL, Redis and simulator, in api-coverage, the image of api with PCOV (target
# coverage of backend/Dockerfile), which make test-backend and the local stack do not run. PHPUnit writes its HTML report
# to backend/coverage/html and its JSON Lines report to backend/coverage/jsonl, which git ignores, and the container's
# memory peak is printed as make test-backend prints it. Then the tests of make test-frontend, in the web container,
# with Vitest's V8 coverage (@vitest/coverage-v8, frontend/vitest.config.ts): it writes its summary and lcov.info to
# frontend/coverage, which git ignores too. Then e2e/docs/coverage.mjs sums the lines by row. In the backend: one row for
# each module, one for the common code, and two rows of their own, the check commands and the demo data, whose files
# e2e/docs/coverage-rows.json names one by one. In the web app: one row for each folder of the first level of
# frontend/src, and two rows of their own, components/ui and the root files. It writes both tables to docs/coverage.md
# and the core's figure to the README, in both languages, between their marks, and make docs-stamp's script seals again
# every Spanish translation that follows its original, as make docs-stamp does. It fails when a file of backend/app, or
# a .ts or .vue file of frontend/src, falls in no row; when e2e/docs/coverage-rows.json leaves a row of its own without
# files, names a file that backend/app does not hold, names a file twice or names another row; when the web app's report
# leaves out a .ts or .vue file of frontend/src, counts another file or does not add up to its total; when
# e2e/docs/coverage-thresholds.json breaks its rule; and when a module of the core measures below its threshold. The web
# app takes no threshold. With CHECK=1 it writes nothing, as in CI, and it also fails when a published figure is more
# than half a point from the measured one.
coverage: ## Quality | Measure the line coverage of the backend's tests with PCOV and of the web app's unit tests with V8, write it to docs/coverage.md and the README, and check the core's thresholds; with CHECK=1, write nothing and compare the published figures instead
	$(COMPOSE) up -d $(BUILD) --wait db redis simulator
	$(COMPOSE) exec -T db sh -c 'MYSQL_PWD="$$MYSQL_ROOT_PASSWORD" mysql -uroot' < backend/tests/database.sql
	$(COMPOSE) --profile tools run --rm $(BUILD) --no-deps -T -v $(CURDIR):/repository:ro -e RUNBOOKS_DIR=/repository/docs/runbooks -e OPENAPI_DIR=/repository api-coverage sh tests/run.sh --coverage-html coverage/html --coverage-jsonl coverage/jsonl
	$(COMPOSE) run --rm --no-deps -T web pnpm test --coverage
	$(COMPOSE) --profile e2e run --rm --no-deps -T -v $(CURDIR):/repo$(if $(CHECK),:ro) e2e sh -c '$(if $(CHECK),node docs/coverage.mjs --check /repo,node docs/coverage.mjs /repo && node docs/stamp.mjs /repo)'

# Unit tests of the web app (Vitest).
test-frontend: ## Quality | Run the web app's unit tests (Vitest)
	$(COMPOSE) run --rm --no-deps -T web pnpm test

# Tests of the simulator (node:test): its rules, failure modes and webhook receiver.
test-simulator: ## Quality | Run the DIAN simulator's tests (node:test)
	$(COMPOSE) --profile tools run --rm $(BUILD) -T simulator-dev npm test

# Tests of the repository's tooling (node:test), which need nothing but Node.js; they run in the container of the
# browser tooling. The image encoder of make screenshots (e2e/screenshots/encode.mjs): its PNG, LZW, palette and GIF,
# read back by decoders written apart from it. The checks of the translations (e2e/docs/translations.mjs), of the API
# reference in Spanish (e2e/docs/reference.mjs), of the decision records (e2e/docs/decisions.mjs) and of the READMEs'
# test totals (e2e/docs/totals.mjs, whose tests decisions.test.mjs imports): what they compare, and the cases they must
# fail on. The coverage script of make coverage (e2e/docs/coverage.mjs): how it sums each file into one row, writes
# between its marks, holds the thresholds to their rule and compares what is published. The load test's summary
# (e2e/load/summary.mjs): its percentiles, its objectives against docs/observability.md, the limits on what k6 left
# unsent and what the API refused, the clock, and the steps' verdict; and its product check (e2e/load/check.mjs), with
# the cases it must fail on. What keeps a run (e2e/load/save.mjs) and refuses one whose clock did not hold, the charts
# drawn from it (e2e/load/charts.mjs), and docs/performance.md's script (e2e/load/report.mjs) with the check make
# docs-check runs. The repository is mounted read-only at /repo for the files they read: docs/observability.md and
# scripts/load/config.json.
test-tools: ## Quality | Run the repository tooling's tests (node:test): the screenshots' image encoder, the translation checks, the decision records' check, the READMEs' test totals, the coverage script and the load test's tools
	$(COMPOSE) --profile e2e run --rm --no-deps -T -v $(CURDIR):/repo:ro e2e node --test screenshots/encode.test.mjs docs/translations.test.mjs docs/reference.test.mjs docs/decisions.test.mjs docs/coverage.test.mjs load/summary.test.mjs load/check.test.mjs load/save.test.mjs load/charts.test.mjs load/report.test.mjs

# Tests of the infrastructure as code (node:test), without a network: the origin verifier of the edge, then the CDK
# app: assertions on the synthesized templates of both stages, on the templates osls packages for the functions
# (both stages, packaged first, without a network or credentials), the CloudFront Function of the routes of the web
# app with its cases, and cdk-nag (AWS Solutions) over both, with every exception acknowledged with its reason.
test-infra: ## Quality | Run the tests of the CDK app and the functions, with cdk-nag, without a network
	$(CLOUD) run --rm --no-deps $(BUILD) -T functions sh -c 'npm test && npm run --silent package:local && npm run --silent package:prod && npm run --silent package:prod-unreserved'
	$(CLOUD) run --rm --no-deps $(BUILD) -T cdk npm test

# The infrastructure as code as the CI job of the infrastructure checks it, without a network: the tests of the origin
# verifier, the templates of the functions packaged by osls for both stages, the tests of the CDK app, cdk synth of
# both stages, which stops on any finding of cdk-nag (report in infra/cdk/cdk.out/validation-report.json), cfn-lint
# over every template, and actionlint over the workflows of GitHub Actions, the deployment one included, never run.
cdk-check: ## Quality | Check the infrastructure as code offline: tests, synthesis of both stages, cfn-lint, actionlint
	$(CLOUD) run --rm --no-deps $(BUILD) -T functions sh -c 'npm test && npm run --silent package:local && npm run --silent package:prod && npm run --silent package:prod-unreserved'
	$(CLOUD) run --rm --no-deps $(BUILD) -T cdk sh -c 'npm test && npm run synth'
	$(CLOUD) run --rm --no-deps $(BUILD) -T cfn-lint
	$(COMPOSE) --profile tools run --rm -T actionlint

# The migrations are safe to run before the functions take the new code, as the deployment does (scripts/deploy.sh
# migrate): a statement that drops or renames a column or a table names the release from which it is safe. Also a test
# of make test (MigrationSafetyTest) and a step of the deployment workflow.
migrations-check: ## Quality | Refuse a migration that drops or renames without naming the release it is safe from
	$(COMPOSE) run --rm --no-deps -T api php artisan migrations:check

# The end-to-end test in a browser (Playwright, profile e2e) against the full stack with the demo data (make demo):
# sign in, issue an invoice, see it accepted and delivered, open its PDF, record its payment and see it paid; one more
# in Spanish; then the layout check: every route of the web app and its main dialogs at 1024×768, 1280×720, 1440×900
# and 1920×1080, in English and in Spanish, with the demo data, and the signed-in pages again with the longest values
# the API accepts, which the test writes into the API's responses: no element or text out of its box, and with the demo
# data every list at 1440×900 or more in its box; and the unsaved changes warning: in the invoice editor, with the API's
# responses to its options and its saves held back, and before a company switch from the invoice editor and the company
# settings, or a sign out.
e2e: ## Checks on the running stack | Run the browser tests: an invoice from draft to paid, one in Spanish, nothing out of its box at four window sizes and with the longest values, and the unsaved changes warning
	$(COMPOSE) --profile e2e run --rm --no-deps -T e2e sh -c 'npm ci --no-audit --no-fund && npx playwright test'

# The checks of the stack, in a row, against the demo data (make demo). make dian-schematron stays optional, apart.
checks: ## Checks on the running stack | Run ui-check, dian-check, delivery-check, payments-check, api-check, docs-examples, stress and chaos in a row
	@$(MAKE) --no-print-directory ui-check
	@$(MAKE) --no-print-directory dian-check
	@$(MAKE) --no-print-directory delivery-check
	@$(MAKE) --no-print-directory payments-check
	@$(MAKE) --no-print-directory api-check
	@$(MAKE) --no-print-directory docs-examples
	@$(MAKE) --no-print-directory stress
	@$(MAKE) --no-print-directory chaos

# The load test (scripts/load.sh): the local stack as make up starts it, without the web app, in a compose project of
# its own, dian-einvoice-load (compose.yaml with compose.load.yaml), started for each scenario and removed at its end,
# also when the run fails or is interrupted. It uses the :latest images of make up and never builds; it refuses to start
# while the local stack, the emulated cloud or another load is up. k6 (grafana/k6, AGPL-3.0, only in a container of the
# load) sends the mix of scripts/load/config.json through the API with the keys of a synthetic company set in Medellín,
# at a constant arrival rate; samplers record each container's memory and CPU, the queue, the database and the clock
# every second; after each scenario, the product check (e2e/load/check.mjs) reads every invoice and payment through the
# API and the simulator's documents. e2e/load/summary.mjs writes summary.json per scenario, with the objectives of
# docs/observability.md, to load-results/run-<number>/, which git ignores. SCENARIO is steps (one minute a step, up to the
# first that breaks an objective, or during which a container of the stack stops; each says whether the chain kept up),
# sustained (five minutes at the rate of the last step at which the chain kept up and every objective held) or smoke
# (CI's: a few seconds at a low rate, the objectives not held).
SCENARIO ?=
load: ## Load test | Run both scenarios, steps then sustained, each on a stack of its own from nothing to nothing
	@sh scripts/load.sh all

load-scenario: ## Load test | Run one scenario on a stack of its own: SCENARIO=steps|sustained|smoke
	@sh scripts/load.sh scenario $(SCENARIO)

load-up: ## Load test | Start the load test's stack with its setup, and leave it up
	@sh scripts/load.sh up

load-down: ## Load test | Remove the load test's stack: its containers, network and volumes
	@sh scripts/load.sh down

# Keep a run of load-results/ in the repository (e2e/load/save.mjs): what docs/performance.md, its charts and the
# README's sentence need of it, in scripts/load/runs/<run>.json, with its commit, its date, its clock and the machine's
# profile, and nothing raw. Each scenario is summarized again from the run's raw data by the rules of
# scripts/load/config.json. It refuses a run that lacks a scenario, or whose clock did not hold. ROLE is before (the
# measure before a change) or after.
RUN ?=
ROLE ?=
load-save: ## Load test | Keep a run of load-results/ in scripts/load/runs: RUN=run-<number> ROLE=before|after
	$(COMPOSE) --profile e2e run --rm --no-deps -T -v $(CURDIR):/repo e2e node load/save.mjs /repo/load-results/$(RUN) /repo $(ROLE)

# Write docs/performance.md's blocks and its Spanish pair's, their charts (docs/assets and docs/assets/es) and both
# READMEs' sentence on the load test from the runs in scripts/load/runs (e2e/load/report.mjs), then seal the Spanish
# translations again. make docs-check compares them with what this writes.
load-report: ## Load test | Write docs/performance.md, its charts and the READMEs' sentence from the runs in scripts/load/runs
	$(COMPOSE) --profile e2e run --rm --no-deps -T -v $(CURDIR):/repo e2e sh -c 'node load/report.mjs /repo && node docs/stamp.mjs /repo'

# Export the public API reference (Scramble) to openapi.json at the root of the repository, and the same reference in
# Spanish to openapi.es.json. make test-backend fails while either is not what the code generates (ApiReferenceTest).
openapi: ## Local stack | Export the public API reference to openapi.json, and its Spanish version to openapi.es.json
	$(COMPOSE) exec -T api sh -c 'php artisan scramble:export --path=/tmp/openapi.json >/dev/null && cat /tmp/openapi.json' > openapi.json
	$(COMPOSE) exec -T api sh -c 'php artisan scramble:export --api=es --path=/tmp/openapi.es.json >/dev/null && cat /tmp/openapi.es.json' > openapi.es.json
	@echo "openapi.json and openapi.es.json written; the references are also served at http://localhost:8600/docs/api and http://localhost:8600/docs/api/es"

# The emulated cloud, one environment at a time with the local one (the same ports), where the application runs as
# Lambda functions behind the edge: stop the processes of the application and the development server of the web app
# of the local stack, start the local AWS emulator (Floci, 127.0.0.1:8604, with the Docker socket), and deploy the stage
# local to it with scripts/deploy.sh, the same script and steps a real account takes (docs/deployment.md): the stacks
# before the functions (cdk bootstrap and cdk deploy), the image of the functions pushed to its ECR, the migrations with
# the console function on the new image first (its own database and migrations identity first), the functions, their
# triggers, the origin verifier and the notifier (osls deploy, after which scripts/images.sh removes the images earlier
# deployments left in Docker), the stack edge (the value of the secret of the edge as a parameter, piped and never
# printed), the stack observability, the web app built for production and uploaded to the bucket of the edge, the proxy
# in front of the edge on the ports of the web app and the API, and a smoke test through the edge. The steps marked
# EMULATOR ONLY in the script are workarounds for the emulator. Nothing of the application runs all the time. make up
# goes back to the local stack.
cloud-up: ## Emulated cloud | Deploy the AWS architecture's local stage to the local emulator, behind the edge
	$(if $(BUILD),$(CLOUD) build cdk functions)
	$(COMPOSE) stop api worker relay web
	$(CLOUD) up -d --wait db floci simulator
	test -d frontend/node_modules || $(COMPOSE) run --rm --no-deps web pnpm install --frozen-lockfile
	$(DEPLOY) stacks
	$(DEPLOY) image > infra/functions/.image
	$(DEPLOY) migrate "$$(cat infra/functions/.image)"
	$(DEPLOY) functions "$$(cat infra/functions/.image)"
	$(DEPLOY) edge
	$(DEPLOY) observability
	$(DEPLOY) panel
	$(DEPLOY) gateway
	$(DEPLOY) smoke
	@echo "Emulated cloud, behind the edge. Web app and API on one origin: http://localhost:8601  API: http://localhost:8600/api/v1/health  API reference: http://localhost:8601/docs/api (in Spanish: /docs/api/es)  DIAN simulator, with the cloud's records: http://localhost:8602/cloud/health  AWS emulator: http://localhost:8604/_floci/health  Its web console: http://localhost:8604/_floci/ui  Emails SES took: http://localhost:8604/_aws/ses"

# One step of scripts/deploy.sh against the local stage, as make cloud-up runs it: make cloud-deploy STEP=functions
# IMAGE=<image> (the last one pushed by default), STEP=versions, STEP=rollback-image IMAGE=<earlier image>,
# STEP=rollback-panel...
cloud-deploy: ## Emulated cloud operations | Run one step of scripts/deploy.sh against the local stage: STEP=<step> [IMAGE=<image>]
	$(DEPLOY) $(STEP) $(or $(IMAGE),$(shell cat infra/functions/.image 2>/dev/null))

# The emulated cloud with the synthetic demo data, through the real chain with the AWS adapters (the demo documents
# in the bucket, their emails in SES), run by the console function. The seeder runs the chain of its documents in
# line and holds back the relay function and the scheduled sweepers meanwhile, as make seed stops the local relay.
cloud-demo: cloud-up ## Emulated cloud | Run cloud-up, then load the synthetic demo data through the functions, LOCALE=en|es
	$(FUNCTIONS) node scripts/console.mjs migrate:fresh --seed --seeder=$(DEMO_SEEDER) --force --no-interaction

# Stop and remove the containers of the emulated cloud and of the stack it uses, and those its emulator started for
# the functions; every volume is kept.
cloud-down: ## Emulated cloud | Stop the emulated cloud and keep its state
	@sh scripts/cloud/containers.sh remove
	$(CLOUD) down
	@sh scripts/cloud/containers.sh remove

# Like cloud-down, and also remove the state of the emulated cloud: the volume of the emulator (every resource of the
# local stage, the documents, the emails, the keys and the secrets), the volume of the registry behind its ECR, its
# database with its two identities (scripts/cloud/clean.sql), and the settings make cloud-up wrote. Docker then lets go
# of its references to the functions' repository in that registry, the tag make cloud-up pushed the functions image
# under and its digest (scripts/images.sh after-clean). It deletes no image: dian-einvoice-lambda:latest, the same
# image, stays.
cloud-clean: ## Emulated cloud | Stop the emulated cloud and remove its state
	$(CLOUD) up -d --wait db
	$(COMPOSE) exec -T db sh -c 'MYSQL_PWD="$$MYSQL_ROOT_PASSWORD" mysql -uroot' < scripts/cloud/clean.sql
	@sh scripts/cloud/containers.sh remove
	$(CLOUD) down
	@sh scripts/cloud/containers.sh remove
	docker volume rm --force dian-einvoice_floci-data
	@sh scripts/cloud/containers.sh remove-volumes
	rm -f infra/functions/.env.cloud infra/functions/.image
	@sh scripts/images.sh after-clean

# In the emulated cloud (make cloud-up first), on temporary companies of its own, deleted at the end, every step in
# the console function: no process of the application running all the time, the bundle of the RDS certificate
# authorities in the image, every function and trigger present, each function with its identity of the database, the
# migrations identity holding the schema and the application identity refused any change to it, the cold start and
# the API's warm responses, CLOUD_INVOICES invoices through the fast path of the outbox (their time from issue to
# delivery), the session cookie with CSRF and the downloads through API Gateway, a partial batch response with an
# unreadable message, CLOUD_CHAOS_INVOICES more invoices with the containers of the functions killed mid-process and
# an outbox event left for the relay function, nothing done twice, the scheduler run, the topic, the queues, the
# bucket, SES, the tables, KMS and Secrets Manager, and two rotations of the application identity with the functions
# warm, requests and invoices working before and after each; then the observability: every line the functions wrote
# during the check is JSON in the schema of the log lines, an invoice issued through the edge is followed with the
# saved query by the X-Correlation-Id its client got, no log holds a secret or personal data, a metric filter
# produced its metric, and a state forced on an alarm reaches the local receiver of the chat through the notifier.
cloud-check: ## Emulated cloud | Check the edge, the functions, the queues, the rotations and observability, end to end
	@sh scripts/cloud-check.sh $(CLOUD_INVOICES)

# In the emulated cloud (make cloud-up first), the real evaluation of alarms, apart from make cloud-check since it
# takes minutes: a message in the dead-letter queue of the chain turns its alarm to ALARM when the emulator publishes
# the metrics of SQS and evaluates it, the notification reaches the local receiver of the chat, and taking the
# message out turns it back to OK; then the receiver refuses a notification, the notifier keeps it in its dead-letter
# queue, and the alarm on its failures reaches the chat.
cloud-alarm-check: ## Emulated cloud | Have the emulator evaluate an alarm for real, and check its notification reaches the chat
	$(FUNCTIONS) node scripts/observability.mjs evaluation

# In the emulated cloud, every line of one journey, in order, with the saved query follow-a-journey: make cloud-follow
# ID=<the X-Correlation-Id of an API response> (HOURS=24 back by default).
cloud-follow: ## Emulated cloud operations | Print every log line of one journey: ID=<correlation id>
	$(FUNCTIONS) node scripts/observability.mjs follow $(ID) $(or $(HOURS),24)

# In the emulated cloud, the state of every alarm with its runbook, and the last messages the notifier posted to the
# local receiver of the chat.
cloud-alarms: ## Emulated cloud operations | Show every alarm's state and the chat's last messages
	$(FUNCTIONS) node scripts/observability.mjs alarms

# The end-to-end test in a browser against the emulated cloud with the demo data (make cloud-demo first): the web app
# as the edge serves it on http://localhost:8601, built for production and under its Content-Security-Policy, the
# same journey as make e2e (sign in, issue an invoice through the functions, see it accepted and delivered, open its
# PDF, record its payment), the layout check of make e2e, its tests of the unsaved changes warning, the
# API reference, and a tour of every route the router of the web
# app declares, each a deep link with the demo data, with its main dialogs, menus and lists, the command palette, the
# themes and the hover card of a chart; it fails on the first violation of a policy the browser reports. First, in the
# console function, cloud:check demo makes sure the demo data is there and that the emulated cloud's records in the DIAN
# simulator (its paths under /cloud, apart from the local stack's) hold no document of the demo companies under a number
# the cloud has not issued yet, which the simulator would reject with rule 90; when either is wrong it stops at once and
# says to run make cloud-demo.
cloud-e2e: ## Emulated cloud | Run the browser test and a tour of every route behind the edge, under its CSP
	$(FUNCTIONS) node scripts/console.mjs cloud:check demo
	$(COMPOSE) --profile e2e run --rm --no-deps -T -e WEB_URL=http://cloud-gateway:8000 -e EDGE=1 e2e sh -c 'npm ci --no-audit --no-fund && npx playwright test'

# Run php artisan in the console function of the emulated cloud, as an operator would: make cloud-artisan ARGS="migrate:status".
cloud-artisan: ## Emulated cloud operations | Run php artisan in the console function: ARGS="outbox:status"
	$(FUNCTIONS) node scripts/console.mjs $(ARGS)

# The operation commands of the runbooks (docs/runbooks/) in the emulated cloud; a real account takes the AWS CLI
# commands each runbook gives next to them. The messages of a dead-letter queue without consuming them, QUEUE=chain,
# webhooks or notifier: when each came, its type, company, document and journey, and why its job gave up.
cloud-dead-letters: ## Emulated cloud operations | List a dead-letter queue without consuming it: QUEUE=chain|webhooks|notifier
	$(FUNCTIONS) node scripts/operations.mjs dead-letters $(or $(QUEUE),chain)

# Every message of a dead-letter queue moved back to its queue, QUEUE=chain or webhooks, with the native redrive of SQS
# (StartMessageMoveTask): their steps start again.
cloud-redrive: ## Emulated cloud operations | Move a dead-letter queue back to its queue: QUEUE=chain|webhooks
	$(FUNCTIONS) node scripts/operations.mjs redrive $(or $(QUEUE),chain)

# The dead-letter queue of the notifier emptied, once its notifications were read (docs/runbooks/notifier.md).
cloud-dead-letters-purge: ## Emulated cloud operations | Empty the notifier's dead-letter queue, once read
	$(FUNCTIONS) node scripts/operations.mjs purge-notifier

# The lines of error of the functions in the last MINUTES (60), worst first, FN=<function> for one: the saved query
# errors-by-function as the emulator can run it.
cloud-errors: ## Emulated cloud operations | Show the functions' error lines in the last MINUTES; FN=<function> for one
	$(FUNCTIONS) node scripts/operations.mjs errors $(or $(FN),all) $(or $(MINUTES),60)

# Each function with its image, reserved concurrency and state, the mappings of the queues, the schedules and the
# concurrency of the account.
cloud-functions: ## Emulated cloud operations | Show each function's image, concurrency and state, and the triggers
	$(FUNCTIONS) node scripts/operations.mjs functions

# A rotation out of schedule (docs/runbooks/rotate-secrets.md), SECRET=edge (a new value of the secret of the edge and the
# stack edge deployed with it; the previous value stays valid), chat-webhook URL=<address> (the address the notifier
# posts to), database-application (the alternating rotation of the application identity, twice, with the functions
# warm, as make cloud-check stands in for the rotation function of AWS) or database-migrations (a new password of the
# migrations identity, set on its user as the single-user rotation does).
cloud-rotate: ## Emulated cloud operations | Rotate a secret off schedule: SECRET=edge|chat-webhook|database-application|database-migrations
	@case "$(SECRET)" in \
	  edge) $(FUNCTIONS) node scripts/operations.mjs rotate-edge && $(DEPLOY) edge && $(DEPLOY) smoke ;; \
	  chat-webhook) $(FUNCTIONS) node scripts/operations.mjs chat-webhook "$(URL)" ;; \
	  database-application) $(FUNCTIONS) node scripts/console.mjs cloud:check rotation --timeout=300 ;; \
	  database-migrations) $(FUNCTIONS) node scripts/operations.mjs rotate-migrations && $(FUNCTIONS) node scripts/database.mjs migrations-identity | $(COMPOSE) exec -T db sh -c 'MYSQL_PWD="$$MYSQL_ROOT_PASSWORD" mysql -uroot' && $(FUNCTIONS) node scripts/console.mjs migrate:status ;; \
	  *) echo "usage: make cloud-rotate SECRET=edge|chat-webhook|database-application|database-migrations [URL=<chat webhook address>]" >&2; exit 2 ;; \
	esac

# In the emulated cloud (make cloud-up first), apart from make cloud-check since it takes about two and a half minutes: the
# incident drill of a DIAN that goes down, on a temporary company of its own deleted at the end (scripts/cloud-drill.sh):
# DRILL_INVOICES invoices of the baseline, then DRILL_INCIDENT_INVOICES issued through the edge while the DIAN answers
# HTTP 500; their transmissions give up into the dead-letter queue of the chain, its alarm reaches the chat, the commands
# of the runbook bring them back with the native redrive of SQS, and every invoice ends accepted and delivered once,
# without a gap. It prints the timeline: the time to detect, to notify and to recover (figures of the emulator); the
# report of one run is docs/runbooks/drill-report.md.
cloud-drill: ## Emulated cloud | Rehearse a DIAN outage: dead letters, alarm, runbook, every invoice recovered once
	@sh scripts/cloud-drill.sh $(DRILL_INVOICES) $(DRILL_INCIDENT_INVOICES)

# Remove this project's containers and volumes, which deletes the database, the queue, the simulator state and the mailbox,
# and what the emulator of the emulated cloud created for this project.
clean: ## Clean up | Remove this project's containers and volumes: the local data is deleted
	@sh scripts/cloud/containers.sh remove
	$(CLOUD) down --volumes --remove-orphans
	@sh scripts/cloud/containers.sh remove-volumes
	@sh scripts/load.sh down

# The images this project's earlier builds left behind (scripts/images.sh): every tag of its repositories except
# :latest, the functions images the emulated cloud no longer runs, and the untagged images compose built for it. It
# lists them first, each with the size it frees on its own, then removes them and says how much it freed; LIST=1 only
# lists them. It keeps the :latest images and the functions image deployed. It never prunes and never forces: an image
# a container uses stays, and it says so. Every make cloud-up already removes what the one before it left.
clean-images: ## Clean up | Remove the images earlier builds left behind, keeping the :latest ones and the deployed functions image; LIST=1 only lists them
	@sh scripts/images.sh $(if $(LIST),list,remove)

# Like clean, and also remove the images built for this project, the :latest ones included (scripts/images.sh).
nuke: ## Clean up | Like clean, and also remove the images built for this project
	@sh scripts/cloud/containers.sh remove
	$(CLOUD) down --volumes --remove-orphans --rmi local
	@sh scripts/cloud/containers.sh remove-volumes
	@sh scripts/load.sh down
	@sh scripts/images.sh remove-all

# Open a shell in the api container.
sh-api: ## Local stack | Open a shell in the api container
	$(COMPOSE) exec api sh

# Open a shell in the web container.
sh-web: ## Local stack | Open a shell in the web container
	$(COMPOSE) exec web sh

# The screenshots and the GIFs of the README in English (docs/assets) and of README.es.md in Spanish (docs/assets/es, the
# same names), made by script only (scripts/screenshots.sh): for each language, the demo data reloaded in it as make
# seed does (local data is lost) under the story clock of the demo, Thursday, November 19, 2026, 3 p.m. in Medellín,
# then the browser of profile e2e (e2e/screenshots) at 1440×900 in that language, the screenshots at twice the density.
# Any error in the console of the browser or on screen fails it, and so does a screenshot over 400 KB or a GIF over
# 5 MB. The backend and the simulator get the clock of the machine back at the end.
screenshots: up ## Checks on the running stack | Reload the demo data on the story day and write the README's screenshots and GIFs, in English and in Spanish
	@sh scripts/screenshots.sh
