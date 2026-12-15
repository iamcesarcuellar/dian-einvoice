# Test coverage

**English** · [Español](es/coverage.md)

Which lines of the backend's code its tests run, module by module. `make coverage` measures it, writes the table below and the README's figure, and checks the core's thresholds. A covered line is a line a test ran, not a line a test checked: a test can run a line and assert nothing about what it did.

## What is measured

- **The tests:** every backend test, the same ones `make test-backend` runs, with the same settings: the unit tests, and the integration tests against MySQL, Redis and the simulator.
- **The code:** the PHP files of `backend/app`, except for the Blade templates. Each file falls in one row: one of the nine modules of `backend/app/Modules`, or the common code of `backend/app/Http`, `backend/app/Providers`, `backend/app/Rules` and `backend/app/Support`. The rows add up to the total, and `make coverage` fails when a file falls in no row. A module's row holds everything in its folder, its routes, migrations, seeders and translations included. A translation file's lines count as run as soon as the file loads. Files without executable lines, such as interfaces, and enums and exceptions without methods, count no lines.
- **The measure:** lines only. A line counts as covered when a test ran it, whichever way its conditions went.
- **The driver:** PCOV 1.0.12, the PHP extension that records the lines a process runs, on PHP 8.5 (8.5.12 in the runs that measured these figures). It is only in the image of the `coverage` target of `backend/Dockerfile`, which the compose service `api-coverage` runs, and only `make coverage` runs that service. The images of the local stack, of `make test-backend` and of the functions do not carry it.

## By module

<!-- make coverage writes from here: do not edit by hand -->

| Module | Covered lines | Lines | Coverage | Threshold |
| --- | ---: | ---: | ---: | ---: |
| Billing | 1,732 | 2,366 | 73.2 % | none |
| Catalog | 537 | 630 | 85.2 % | — |
| Delivery | 1,394 | 1,769 | 78.8 % | none |
| Developers | 1,086 | 1,470 | 73.9 % | — |
| Dian | 1,959 | 2,545 | 77.0 % | none |
| Identity | 1,064 | 1,200 | 88.7 % | — |
| Payments | 392 | 565 | 69.4 % | none |
| Reference | 78 | 194 | 40.2 % | — |
| Workspace | 319 | 577 | 55.3 % | — |
| Common code: Http, Providers, Rules, Support | 1,517 | 2,653 | 57.2 % | — |
| Total | 10,078 | 13,969 | 72.1 % | — |

The core, the modules a document goes through (Billing, Dian, Delivery and Payments): 5,477 of 7,245 lines, 75.6 %.

<!-- make coverage writes up to here -->

The core is the four modules a document goes through. Billing numbers it and calculates its totals. Dian builds its XML, signs it and sends it to the DIAN. Delivery draws its PDF and emails it once the DIAN accepts it. Payments records what is paid against it.

## Thresholds

The core's thresholds are in `e2e/docs/coverage-thresholds.json`, with their rule at the top. Only the four modules of the core take one. A threshold is what its module measured when it was set, rounded down to a multiple of 5, and never below 80 %. It is raised by hand, and never lowered to make a run pass. `make coverage` fails when a module of the core measures below its threshold, and when the file breaks its rule.

None of the four reached 80 % when the file was written: Billing measured 73.2 %, Dian 77.0 %, Delivery 78.8 % and Payments 69.4 %. So none of them has a threshold, and the file keeps what each one measured. Today no module's figure makes `make coverage` fail.

## What is not measured

- Code that only processes the tests start apart run: those the concurrency tests fork (`backend/tests/Support/Parallel.php`), and the `php artisan scramble:export` of the API reference's test (`backend/tests/Integration/Developers/ApiReferenceTest.php`). Each of those processes ends without handing its lines back to PHPUnit, so a line that only they run counts as not covered.
- What `make e2e`, `make checks` and the emulated cloud run: the browser tests, the checks against the running stack, the queue workers, the relay and the Lambda functions. The commands `make checks` runs are in the modules, so a line only they run counts in its module's row, as not covered.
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

The figures carry one decimal: three runs of `make coverage` counted the same covered lines in every row.
