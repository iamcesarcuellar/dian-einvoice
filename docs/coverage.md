# Test coverage

**English** · [Español](es/coverage.md)

Which lines of the backend's code its tests run, module by module. `make coverage` measures it, writes the table below and the README's figure, and checks the core's thresholds. A covered line is a line a test ran, not a line a test checked: a test can run a line and assert nothing about what it did.

## What is measured

- **The tests:** every backend test, the same ones `make test-backend` runs, with the same settings: the unit tests, and the integration tests against MySQL, Redis and the simulator.
- **The code:** the PHP files of `backend/app`, except for the Blade templates. Each file falls in one row: one of the nine modules of `backend/app/Modules`, the common code of `backend/app/Http`, `backend/app/Providers`, `backend/app/Rules` and `backend/app/Support`, or one of two rows of their own, for the check commands and the demo data. The rows add up to the total, and `make coverage` fails when a file falls in no row. A module's row, like the common code's, holds everything in its folder, its routes, migrations and translations included, except for the files of the rows of their own. A translation file's lines count as run as soon as the file loads. Files without executable lines, such as interfaces, and enums and exceptions without methods, count no lines.
- **The measure:** lines only. A line counts as covered when a test ran it, whichever way its conditions went.
- **The driver:** PCOV 1.0.12, the PHP extension that records the lines a process runs, on PHP 8.5 (8.5.12 in the runs that measured these figures). It is only in the image of the `coverage` target of `backend/Dockerfile`, which the compose service `api-coverage` runs, and only `make coverage` runs that service. The images of the local stack, of `make test-backend` and of the functions do not carry it.

## By module

<!-- make coverage writes from here: do not edit by hand -->

| Module | Covered lines | Lines | Coverage | Threshold |
| --- | ---: | ---: | ---: | ---: |
| Billing | 1,991 | 2,056 | 96.8 % | 95 % |
| Catalog | 503 | 546 | 92.1 % | — |
| Delivery | 1,490 | 1,572 | 94.8 % | 90 % |
| Developers | 1,069 | 1,246 | 85.8 % | — |
| Dian | 2,053 | 2,181 | 94.1 % | 90 % |
| Identity | 1,051 | 1,119 | 93.9 % | — |
| Payments | 441 | 456 | 96.7 % | 95 % |
| Reference | 78 | 194 | 40.2 % | — |
| Workspace | 316 | 472 | 66.9 % | — |
| Common code: Http, Providers, Rules, Support | 1,544 | 1,902 | 81.2 % | — |
| Check commands | 21 | 1,836 | 1.1 % | — |
| Demo data | 116 | 404 | 28.7 % | — |
| Total | 10,673 | 13,984 | 76.3 % | — |

The core, the modules a document goes through (Billing, Dian, Delivery and Payments): 5,975 of 6,265 lines, 95.4 %.

<!-- make coverage writes up to here -->

The core is the four modules a document goes through. Billing numbers it and calculates its totals. Dian builds its XML, signs it and sends it to the DIAN. Delivery draws its PDF and emails it once the DIAN accepts it. Payments records what is paid against it.

## Check commands and demo data

Two rows hold code that runs outside the backend's tests. `e2e/docs/coverage-rows.json` names their files one by one, and each of those files counts in its row of its own, not in its module's row or the common code's. `make coverage` fails when that file names a file that `backend/app` does not hold, names a file twice or names another row, and when it leaves either row without files.

**Check commands** holds the nine commands that make runs as checks against the running stack or the emulated cloud. PHPUnit runs only the guard that keeps seven of them from running in production (`backend/tests/Integration/Security/ErrorsAndHeadersTest.php`).

| Command | File in `backend/app` | Make targets | CI job |
| --- | --- | --- | --- |
| `dian:check` | `Modules/Dian/Console/DianCheckCommand.php` | `make dian-check`, `make checks` | End-to-end test and checks |
| `delivery:check` | `Modules/Delivery/Console/DeliveryCheckCommand.php` | `make delivery-check`, `make checks` | none |
| `billing:stress` | `Modules/Billing/Console/StressNumberingCommand.php` | `make stress`, `make checks` | none |
| `payments:check` | `Modules/Payments/Console/PaymentsCheckCommand.php` | `make payments-check`, `make checks` | End-to-end test and checks |
| `dian:chaos` | `Modules/Dian/Console/DianChaosCommand.php` | `make chaos`, `make checks` | none |
| `api:check` | `Modules/Developers/Console/ApiCheckCommand.php` | `make api-check`, `make checks` | End-to-end test and checks |
| `ui:check` | `Modules/Workspace/Console/UiCheckCommand.php` | `make ui-check`, `make checks` | none |
| `cloud:check` | `Support/Cloud/CloudCheckCommand.php` | `make cloud-check`, `make cloud-e2e`, `make cloud-rotate SECRET=database-application` | Emulated cloud |
| `cloud:drill` | `Support/Cloud/CloudDrillCommand.php` | `make cloud-drill` | none |

`make chaos`, `make cloud-check` and `make cloud-drill` run their command through `scripts/chaos.sh`, `scripts/cloud-check.sh` and `scripts/cloud-drill.sh`. The targets of the emulated cloud run it in the console function. The commands the product and its operation use stay in their row. Among them are `chain:status` and `dian:probe`, which `make cloud-drill` runs as steps of a runbook, `db:application-identity`, which `make cloud-check` runs after the migrations, as the migrate step of `scripts/deploy.sh` does, and `migrations:check`, which runs without the stack. So does the code a check command uses, such as `Support/Cloud/EmulatedCloud.php`.

**Demo data** holds the demo seeders of Billing, Catalog, Developers, Dian and Identity, and the demo texts of four of them, in English and in Spanish: `Lang/en/demo.php` and `Lang/es/demo.php` of Billing, Catalog, Developers and Identity. `make demo`, `make seed`, `make cloud-demo` and `make screenshots` load them. In CI, the End-to-end test and checks job runs `make demo`, and the Emulated cloud job runs `make cloud-demo`. No backend test runs a demo seeder. The texts count as run because the translations' test (`backend/tests/Unit/Support/TranslationFilesTest.php`) loads every translation file of the modules.

## Thresholds

The core's thresholds are in `e2e/docs/coverage-thresholds.json`, with their rule at the top. Only the four modules of the core take one. A threshold is what its module measured when it was set, rounded down to a multiple of 5, and never below 80 %. It is raised by hand, and never lowered to make a run pass. `make coverage` fails when a module of the core measures below its threshold, and when the file breaks its rule.

Each module of the core has a threshold: Billing 95 %, from the 95.9 % it measured when its threshold was last raised; Dian 90 %, from 93.6 %; Delivery 90 %, from 90.1 %; and Payments 95 %, from 96.7 %. They were first set at 80 % for Billing and 85 % for the other three, from what the four measured once the check commands and the demo data had rows of their own: 82.5 %, 89.8 %, 88.4 % and 85.3 %. They rose with tests of the parts of the core's API that no test ran until then.

## What is not measured

- Code that only processes the tests start apart run. The tests fork some (`backend/tests/Support/Parallel.php`): the concurrency tests' clients, and the workers that the delivery's recovery tests stop in the middle of a step. The API reference's test runs `php artisan scramble:export` (`backend/tests/Integration/Developers/ApiReferenceTest.php`). Each of those processes ends without handing its lines back to PHPUnit, so a line that only they run counts as not covered.
- What `make e2e`, `make checks` and the emulated cloud run: the browser tests, the checks against the running stack, the queue workers, the relay and the Lambda functions. The check commands count in their row of their own. The code they use counts in its module's row or the common code's, where a line that only a check runs counts as not covered.
- The Blade templates of the PDF and the emails, under `backend/app/Modules/Delivery/Views` and `backend/app/Modules/Identity/Views`. PHP runs the copies Blade compiles to `backend/storage/framework/views`, so no run could count their lines, and `backend/phpunit.xml` leaves them out. The tests render them all the same: the PDF's tests read its text back.
- Branches and paths: a line with a condition counts as covered once it runs, whichever way the condition goes.
- The tests of the web app, the simulator, the functions, the CDK app and the repository's tooling (`make test-frontend`, `make test-simulator`, `make test-infra`, `make test-tools`).
- The backend's code outside `backend/app`: the routes, settings, migrations, seeders and translations of `backend/routes`, `backend/config`, `backend/database` and `backend/lang`.

## Measure it

```sh
make coverage           # measure, write the table and the README's figure, check the thresholds
make coverage CHECK=1   # measure and compare with what is published, without writing
```

`make coverage` starts MySQL, Redis and the simulator, as `make test-backend` does, and runs the tests in `api-coverage`. PHPUnit writes its HTML report to `backend/coverage/html/index.html`: each file's lines, covered or not, and the tests that ran each one. It writes its JSON Lines report to `backend/coverage/jsonl`. git ignores both. Then `e2e/docs/coverage.mjs` sums the lines by row, and writes the table above and the README's figure, in English and in Spanish. Last, it seals again every Spanish translation that follows its original, as `make docs-stamp` does, and fails as it does when one does not.

With `CHECK=1` it writes nothing, and it also fails when a published figure is more than half a point from the measured one. Continuous integration runs it in its Coverage job, which writes the table in the job's summary and keeps the HTML report as an artifact for 3 days.

The figures carry one decimal. One run of `make coverage` measured them.
