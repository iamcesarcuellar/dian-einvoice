# Changelog

**English** · [Español](CHANGELOG.es.md)

All notable changes to dian-einvoice are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

The dependencies brought up to date, with every high and critical advisory closed. The backend's audit finds no advisory at all. The emulated cloud no longer leaves a Docker image behind on every build, and `make clean-images` removes what earlier builds left. `make cloud-check` waits for every webhook before it counts them. The Spanish PDF writes its due date label on one line, and the Spanish texts no longer say "salud" for a service's health. A form no longer takes text as saved before it is sent, or loses it without the "Leave without saving?" question. The question now also comes before a company switch or a sign out changes anything, and data loaded again no longer replaces unsent text the user can still save. Drafts created at the same time no longer fail for a deadlock in the database, and a change that hits one runs again. The local mailbox has the memory it needs, and the texts that said it keeps every email now say it keeps the last 2,000. A failure mode that would reject with a rule the simulator cannot force gets 422, not 503. Fifteen decision records, in English and in Spanish, each explain one design decision, and `make docs-check` holds them to their form. Ten new backend tests check what four of them said no test checked. Sixteen more check parts of the core's API that no test ran. `make coverage` measures which lines of the backend's code its tests run, and docs/coverage.md publishes them by module, with the check commands and the demo data in rows of their own. Each module of the core has a threshold, under the rule that docs/coverage.md gives. A new CI job, Coverage, checks the published figures. `make load` runs a load test against the local stack, in a compose project of its own, and CI runs a few seconds of it. Sentences in the documentation, the API reference and the code's comments, a make target's help and a CI step's name now say what the code does. No new features: the API is the same, and its reference changes in one sentence.

### Security and dependencies

- `make security` passes again: none of its six audits finds a high or critical advisory.
- The backend takes laravel/framework 13.46.0, which closes GHSA-c25c-x5r7-2v5m (high), and symfony/http-kernel 8.1.15, which closes CVE-2026-133743 (high).
- The backend also takes symfony/http-foundation, symfony/mailer and symfony/routing 8.1.15, guzzlehttp/guzzle 8.8.1, guzzlehttp/psr7 3.6.2, league/commonmark 2.10.9 and nesbot/carbon 3.15.2. With them, `composer audit` finds none of the 22 moderate and low advisories it reported.
- The backend takes laravel/octane 2.27.0, which closes GHSA-g244-w449-jcx7 (moderate), and laminas/laminas-diactoros 3.10.1, which closes GHSA-j3w3-jvjp-wgcf (moderate). Neither is a direct dependency: bref/laravel-bridge requires Octane, and Octane requires Diactoros. Nothing else in the lock file changes. `make security` ignores moderate and low advisories, and passed with both. Now `composer audit` finds no advisory at all.
- The backend takes vlucas/phpdotenv 5.8.1, which closes GHSA-v37r-475v-c294 and GHSA-3jfq-76j9-qmgg (low). Under either, reading a `.env` file could take too much CPU time: one through values that span several lines, the other through nested references to variables. It is not a direct dependency: laravel/framework requires it. Nothing else in the lock file changes. `make security` ignores low advisories, and passed with both. With 5.8.1, `composer audit` again finds no advisory.
- The backend takes symfony/error-handler, symfony/http-foundation, symfony/http-kernel, symfony/mailer, symfony/mime, symfony/psr-http-message-bridge and symfony/routing 8.1.15, and guzzlehttp/guzzle 8.8.1. These versions close the advisories that `composer audit` reported against the earlier ones: CVE-2026-149647 (critical) in symfony/psr-http-message-bridge; CVE-2026-149628, CVE-2026-151726 and CVE-2026-149603 (high) in symfony/http-foundation; CVE-2026-149617 (high) in symfony/http-kernel; CVE-2026-149606, CVE-2026-149604 and CVE-2026-149605 (high) in symfony/mime; GHSA-jxpx-53gf-mvvw (high) in guzzlehttp/guzzle; and 20 moderate and low ones (16 and 4) in the seven Symfony packages. Symfony published its advisories on December 16, 2026, and Guzzle published its own on December 17, 2026 (UTC). None is a direct dependency. laravel/framework requires Guzzle and six of the Symfony packages. laravel/octane requires the seventh, symfony/psr-http-message-bridge, and bref/laravel-bridge requires Octane. Guzzle 8.8.1 requires guzzlehttp/psr7 3.6.2 or later, so the backend also takes psr7 3.6.2. Nothing else in the lock file changes. Before, the critical advisory and the eight high ones made `composer audit` fail, and `make security` stopped at that first step. Now `composer audit` finds no advisory at all, and `make security` passes.
- The backend takes aws/aws-sdk-php 3.411.1, and its tests phpunit/phpunit 13.5.1.
- cross-spawn 7.1.2 closes GHSA-ghv9-86vm-4v8m (critical), GHSA-m6qr-m48x-3xhh and GHSA-w3gc-668g-rf8f (high) in the web app, the simulator, the CDK app and the functions. ESLint brings it to the first three, and osls to the functions.
- minimatch 11.0.12 closes GHSA-3924-r96c-gp9w (low) in the web app and the simulator. In the CDK app, the copy that aws-cdk-lib 2.278.0 carries inside it stays at 11.0.9, so npm audit still reports that low advisory there until the CDK app takes a later aws-cdk-lib.
- dompurify 3.5.1 closes GHSA-hrxw-jjj6-2g2j (high) in the browser tooling, which takes it through Mermaid.
- The web app takes @lucide/vue 1.87.0, @tanstack/vue-query 5.108.4, @vueuse/core 15.1.0, reka-ui 2.12.0, vue 3.5.47, vue-i18n 11.4.25 and vue-router 5.6.1.
- Its tooling takes @types/node 26.6.11, @vitejs/plugin-vue 6.1.1, ESLint 10.16.0, eslint-config-prettier 10.1.9, eslint-plugin-vue 10.13.0, Prettier 3.10.2, Vite 8.4.1 and Vitest 5.1.2.
- The simulator takes ESLint 10.16.0 and @types/node 26.6.11. The CDK app takes cdk-nag 3.1.0, ESLint 10.16.0, typescript-eslint 8.74.0 and @types/node 26.6.11.
- The functions take osls 4.10.0 and the AWS SDK for JavaScript 3.1184.0, and their tooling @types/node 26.6.11.
- The local mailbox runs Mailpit v1.34.1, and the emulated cloud's proxy runs nginx 1.31.10.

### Docker images

- Each `make cloud-up` after a change to the backend left the previous functions image behind in Docker. A rebuild of the CDK app's or the functions' tooling left the previous one untagged. Now the deployment's `functions` step removes both once every function runs the new image (`scripts/images.sh`). The registry behind the emulator's ECR keeps every image pushed, so a rollback can still take an earlier one.
- `make clean-images` lists the images that earlier builds left behind, each with the size it frees, then removes them and says how much it freed. `LIST=1` only lists them. It keeps the `:latest` images and the functions image deployed, never prunes and never forces: an image that a container uses stays, and the target says so.
- `make nuke` removes every image built for this project, as it says. Before, it missed the images compose.yaml names (the CDK app, the functions' tooling, the functions and cfn-lint), the simulator's development image and the images pushed to the emulator.
- A test runs `scripts/images.sh` against a stand-in for Docker: what each target removes and keeps, an image that a container uses, and no prune or force. `make cdk-check` and `make test` run it.

### Fixes

- On the Spanish PDF, the label "Fecha de vencimiento" took two lines. The labels' column in the box of dates and payment is wider now: 38 % of the box instead of 34 %. Each label of the box fits on one line in both languages, and the values keep room for the longest one, an English issue date in May. Nothing else on the first page moves. The one exception is a Spanish invoice whose box of dates and payment is taller than the customer's: the rest of the page moves up by the line the label no longer takes.
- The Spanish texts said "salud" for a service's health in six places: README.es.md twice, docs/es/deployment.md, docs/es/infrastructure.md twice, and the summary of the API reference's health check. They say "estado" now, as the reference's Health group has since 1.1.1. The demo's "Curso de seguridad y salud en el trabajo" keeps the word in its own sense. docs/es/limitations.md also left a service's health check in English, as "healthcheck", and now says "revisión de estado", as the glossary does.
- The invoice editor took some text as saved before sending it, and leaving it asked nothing. Text written before the numbering ranges, taxes and withholdings were in counted as saved once they arrived. Text written in a saved draft while its save was on its way counted as saved once the save came back. In a new draft, that text was lost when the draft opened at its own address. Now text written before the options arrive counts as a change, in a new draft and in a saved one: the editor compares the form with the document as it opened, plus the defaults the options bring. After a saved draft's save, it compares the form with what that save sent. A new draft takes no typing while it is being saved, since it then opens at its own address: its fields are disabled, and the button says "Saving…".
- The other pages with the "Leave without saving?" question follow the same rule when they load and when they save. The payment editor and a contact's form open another page once saved, so their fields are disabled while the save is on its way. The payment editor now also counts a new date or payment means as a change. On the profile page, each of the two forms disables its fields while it is being saved, and saving one no longer takes what was typed in the other as saved. The company settings and the DIAN settings already disabled their fields while saving, and show their form only once its data is in.
- The "Leave without saving?" question did not cover switching companies or signing out. On a contact, a document or a payment, a switch went back to the list, and the question came with the company already switched. On the company settings and the DIAN settings, the other company's data replaced the form without asking. A new company was created and chosen, and signing out ended the session, before any question. Now the company switcher, the command palette, a new company and signing out ask first, before anything changes. Keeping editing leaves the same company, the same session and the same text, and the next request to the API is still for the same company. Leaving asks once, and the app ends where it did: the list, from a contact or the invoice editor; the other company's data, on the company settings; the sign-in page, after signing out. A new company is created only once the user chose to leave. The profile is the user's, whatever the company: a switch from the company switcher leaves it as it is, and asks nothing.
- Opening another contact from a contact's page replaced the text that was not sent without asking: the page stayed, and showed the other contact. Now the question comes first. Keeping editing keeps the first contact and its text, and leaving opens the other contact. Opened again, the first contact shows as saved, without the text left behind.
- When a page loaded its data again and found it changed, the new data replaced the text that was not sent: on a contact's form, the company settings and the DIAN settings. The profile page kept the name being written, but then never took the new one. Now, while the form holds text the user can still save, the new data waits. It fills the form once the form holds none: once the text is written back as it was, or, on the profile, once the password being typed is changed. A save sends the form as it is, without the data that waited, and the form then shows what the save stored. A new note's page can read its prefilled draft again while the editor is open. If that read failed, the page replaced the editor, and what was written in it, with the error. Now the editor stays.
- Drafts created at the same time could fail with a 500: the database ended one of them for a deadlock. A new draft deleted its lines, tax subtotals and withholdings before it wrote them, though it had none. A delete that finds no rows still locks the index gap where they would go. Two new drafts then each waited for the other's gap to insert their own. Now a new draft deletes nothing. A draft's change and an issue still replace those copies, but one table at a time: each table's rows are deleted just before its new ones are written. Before, a change kept one table's locks while it waited in another, and two changes to different drafts could each wait for the other. Two changes can still deadlock in a table where one of the drafts has no rows. The change then runs again, up to five attempts in all, as an issue does. So does a change whose wait for a lock timed out. If all five fail, the change still gets a 500. The database undoes each failed attempt whole, and a change writes nothing outside the database.
- The local mailbox could run out of memory: with many emails in a row, it reached its limit, 128 MiB, and the kernel stopped it. Its memory grows as it receives email, not with how many emails it keeps. Filled past its 2,000 emails with copies of a delivery email, it peaked at 253 MiB of anonymous memory, which the kernel cannot reclaim. Its limit is now 384 MiB, so the local stack's limits add up to 5.1 GB instead of 4.8 GB, as the README now says. The comments in compose.yaml, `backend/.env.example`, `config/mail.php` and `LocalMailbox.php`, docs/limitations.md and the note on its card in Settings → DIAN said that it keeps every email or every link. They now say that it keeps the last 2,000.
- Setting the local simulator's failure mode to reject with a notification, such as ZD05, returned 503, as if the simulator were not responding. The API took any rule the simulator lists, and the simulator refuses to force a notification, which rejects no document. Now the API refuses it with 422 on `rule`. It reads each rule's kind from the same list of rules it offers. A rule the simulator does not implement still gets 422 with its own message, and every rejection rule is still taken.

### Checks

- `make cloud-check` failed in CI on main: its final count found 122 webhook events for 123 source events. Its chaos step kills the functions mid-process. A webhooks function killed before its commit leaves its message hidden in the queue for the local stage's 60 s visibility timeout. The invoices finished sooner, and the count ran before the message came back. The missing webhook event was written a minute after the functions died, and its webhook went out on the first attempt. The check's wait now also waits until every event that owes a webhook has its webhook event, within its 300 s limit, as `make cloud-drill` already does.
- The rotation step now checks that every webhook owed so far arrived, not only that the ones written succeeded. Before this fix, it found 4 of the 6 webhooks that each pair of invoices is owed, and passed: the wait had ended before the last two were written. A wait that stops before every webhook owed has arrived now fails this step.
- A delivery test reads the first page of four PDFs in each language with poppler: an invoice on credit, an invoice in cash, a credit note and a debit note. It draws each one with the widest date and time of issue the product writes, 28 May at 23:59:59 in English, whatever the day the tests run. Each label and each value of the box of dates and payment must take one line. On 1.1.1 the test finds the Spanish due date label on two lines. With the labels' column at 40 %, it finds that English issue date on two lines.
- The glossary in docs/README.md gives "estado" for a service's health, and lists "salud" among the variants the Spanish texts do not use. So `make docs-check` fails when a Spanish document or the Spanish API reference says "salud". On 1.1.1 it finds the six places above.
- Four web app tests hold back the invoice editor's options or its save, in a new draft and in a saved one. Three of them write while a response is held back, and that text must count as a change. The fourth checks that a new draft's fields take no typing while it is saved. Two tests write in both of the profile page's forms and save one: its fields take no typing during the save, and the other form's text still counts as a change. Two tests cover the payment editor: a new date alone counts as a change, and the fields take no typing while a payment is recorded. One more checks the same for a new contact's save. Before this fix, the nine fail.
- `make e2e` and `make cloud-e2e` run a new browser test of the same four cases in the invoice editor. It holds back the API's responses to the options and to the saves until it lets them go, and deletes its draft at the end. Before this fix, it fails at its first case. docs/infrastructure.md, the README and the Makefile's comments name it with the other browser tests, and docs/limitations.md counts it among the tests that send a form.
- Twelve web app tests cover the ways out of a form with unsent text. Nine write in a new contact's form, then switch companies from the switcher or the command palette, create a company, or sign out, and either keep editing or leave. The question must come before the company changes, a company is created or the session ends. Keeping editing must change nothing, and leaving must ask once. In the ninth, the creation fails: the text must stay, and the next attempt must ask again. The tenth writes in the profile: a switch from the company switcher asks nothing, and signing out asks first. The eleventh opens another contact from a contact's page. The twelfth leaves a contact for one still loading, then opens the first again: it must show as saved. Before this fix, the twelve fail.
- Seven web app tests load a page's data again while it holds unsent text. On a contact's form, the company settings, the DIAN settings and the profile, the data comes back changed. On a new credit note, the second read of its prefilled draft fails. The text must stay, and on a contact's form and the company settings, so must the municipality the form sends. On the first four, the new data must fill the form once the text is written back as it was. In the sixth, the profile's password is changed while a new name waits: the name must then fill its field. In the seventh, the company settings are saved while new data waits: the save must send the form as it is, and the form must then show what the save stored. Before this fix, the seven fail.
- `make e2e` and `make cloud-e2e` run a second browser test of the warning. In the invoice editor and on the company settings, it writes, then switches companies from the switcher, first keeping editing, then leaving. While the question is open, the switcher must still show the same company. Keeping editing must leave the page and the text as they were, and the next request must still carry the same company in X-Company-Id. Leaving must open the other company's invoices, or show its settings, and the next request must carry the other company. Last, it signs out from the company settings: keeping editing keeps the session, and leaving signs out once. Before this fix, it fails at its first switch: the switcher already shows the other company while the question is open.
- `make docs-check` checks the decision records in both languages (`e2e/docs/decisions.mjs`). Each file name and each title starts with the record's number. Right under the language line come the status, the date and, when it is known, the release since which the decision is in the code, which must be one of the changelog's. The five sections come in order. The numbers run from 0001 without gaps or repeats, and each index names every record once, in order. A record and its Spanish translation follow the rules of every other pair of documents.
- `make test-tools` runs 12 new tests: 10 for the decision records' check (`e2e/docs/decisions.test.mjs`) and 2 for a record and its translation in the translations check. Each of them fails without the rules it tests.
- Ten backend tests check what four decision records said no test checked. Each failed when one line of the code it covers was broken by hand:
  - Frozen copies (record 8): after an issue, a test changes the contact, the item and the tax rate. The API, the signed XML and the email's recipient keep what the document was issued with. A draft whose tax rate changed after it was saved gets 422 when it is issued, and takes the current rate once saved again. A credit note keeps its invoice's rate after that rate changed.
  - API keys (record 11): a new key's row holds its SHA-256, and no text or binary column of the database holds its secret, even when the request that creates it carries an `Idempotency-Key`.
  - Retries (record 12): over 1,000 draws after each attempt, the shortest wait is the configured one, and the longest is that wait plus 20 %, rounded to the second. The chain's waits against a simulator returning 500 stay within those bounds. A transmission that gets a 404 fails its document after one attempt. A webhook to an endpoint that returns 404 gets six attempts. A customer whose email address is not valid gets no email, and an email sent again to that address fails after one attempt.
  - Errors (record 14): requests that ask for HTML get a problem for a 401, a 404, a 405, a 422 and a 500. With `APP_DEBUG` on, `debug` names the exception's class, file and line. With it off, a 500 names none of them.
- `make coverage` runs the backend's tests with PCOV 1.0.12 and measures which lines of `backend/app` they run. PCOV is only in the image of the backend Dockerfile's new `coverage` target, which the compose service `api-coverage` runs: neither the local stack nor `make test-backend` runs it. PHPUnit writes an HTML report and a JSON Lines report to `backend/coverage`, which git ignores. Then `e2e/docs/coverage.mjs` sums the lines by row, and writes the table to docs/coverage.md and the core's figure to the README, in both languages. It fails when a file of `backend/app` falls in no row, and when a module of the core measures below its threshold. With `CHECK=1` it writes nothing, and fails when a published figure is more than half a point from the measured one.
- The Blade templates of the PDF and the emails are left out (`backend/phpunit.xml`). PHP runs the copies Blade compiles to `backend/storage/framework/views`, so no run could count their lines: counted, their 686 lines would read as never run, though the tests render them.
- The check commands and the demo data count in two rows of their own, which `e2e/docs/coverage-rows.json` names file by file: the nine commands that make runs as checks against the running stack or the emulated cloud, and the demo seeders with their texts. PHPUnit runs 137 of their 2,240 lines: the guard of seven of the commands, and the demo texts, which count as run once a test loads them. Before the sixteen tests below, those lines, counted in their modules, kept every module of the core under 80 %: Billing at 73.2 %, Dian at 77.0 %, Delivery at 78.8 % and Payments at 69.4 %. `make coverage` fails when the rows file names a file that `backend/app` does not hold, names a file twice or another row, or leaves a row without files.
- Sixteen backend tests check parts of the core's API that no test ran. Each sends its requests through the API and checks the response and what is stored. Each failed when one line of the code it covers was broken by hand:
  - Numbering ranges (Billing): a range is created, changed, shown, listed, found and deleted. Its technical key goes in, only its last four characters come back, and it stays when a change leaves it out. Each change records one `dian.taxpayer_changed` event. A range that documents use cannot be deleted. A range that breaks a rule gets 422 with that rule's message, and nothing changes.
  - Documents (Billing): the preview prices a draft with its withholdings and stores nothing. The lists filter by state, and find a document by its number, its customer or its invoice. The signed XML and the simulator's response download once they exist, and get 409 before. A draft is deleted with its lines, and a rejected invoice is sent again.
  - Notes (Billing): an accepted invoice's unsaved credit note and void start from what is left to credit: its lines and its debit notes' lines, less what its credit notes took. Its unsaved debit note starts from the invoice's lines. Nothing is stored. An invoice the simulator has not accepted gets 409 for either note. An invoice with nothing left to credit gets 409 for a credit note, and its debit note is still prefilled.
  - Payments: the list applies each of its filters, newest first, and finds a payment by its number, its customer or its reference. A payment shows its invoices. A customer's open invoices come oldest due date first, with the overdue ones marked and the customer's credit apart.
  - DIAN settings (Dian): the software PIN never comes back in a response, and stays when a change leaves it out or sends it blank. Only the test environment, 2, is accepted.
  - Signing certificate (Dian): an uploaded PKCS#12 file replaces the certificate and its key. Its chain is read from the signing certificate's issuer up, whatever the file's order. A file whose key is not RSA gets 422, and nothing changes. Removing the certificate also removes its key.
  - The simulator (Dian): a company's failure mode is set in the simulator for the company's NIT, keeps only its own settings, and applies to the company's next document. The last requests come newest first. A simulator that does not respond gives 503.
  - The local mailbox (Delivery): its card shows its address, how many emails it holds and its version, to owners and admins only. A mailbox that does not respond, or returns an error, comes back with `reachable` false, and with no count or version. Showing the card deletes no email.
- Two runs counted the same covered lines in every row. In both, the tests ran 10,527 of the backend's 13,969 executable lines, 75.4 %, and 5,860 of the core's 6,254, 93.7 %. The core is the four modules a document goes through: Billing measured 95.9 %, Dian 93.6 %, Delivery 90.1 % and Payments 96.7 %. Under the rule at the top of `e2e/docs/coverage-thresholds.json`, those figures set Billing's and Payments' thresholds at 95 %, and Dian's and Delivery's at 90 %. Before the sixteen tests, with the rows of their own, the core measured 86.8 %: Billing 82.5 %, Dian 89.8 %, Delivery 88.4 % and Payments 85.3 %. The thresholds were then 80 % for Billing and 85 % for the other three. docs/coverage.md gives the figures of the last run of `make coverage`, and each module's threshold.
- A new CI job, Coverage, runs `make coverage CHECK=1`. It writes the measured table in its summary, and keeps the HTML report as an artifact for 3 days, pass or fail, whenever the run wrote one. The other jobs do not change.
- `make test-tools` runs 17 new tests for the coverage script (`e2e/docs/coverage.test.mjs`): each file in one row, a row of its own for each file the rows file names, the rows adding up to the total, each rule of the rows file, the marks of the four files, each language's notation, each rule of the thresholds file, and the comparison. Each of them fails without the rules it tests.
- Three backend tests save drafts through the API (`tests/Integration/Billing/DraftsTest.php`). The first checks the lines, tax subtotals, withholdings and totals that a new draft stores, and that a change replaces them. In the other two, 12 clients save at the same time, each in a process of its own and with its own API key, 10 times each. In the second, they create drafts. In the third, each changes its own draft, with one to three lines and a withholding that comes and goes. Every save must succeed, and each changed draft must hold what its last save sent. Before this fix, the second and the third failed in three runs of three. With the retry alone, the third still failed in 7 runs of 10: a change ended for a deadlock could lose again at once. With the whole fix, each passed 10 runs of 10. docs/coverage.md now gives 1,973 of Billing's 2,056 lines, 96.0 %. The core stays at 93.7 %.
- A backend test sets the failure mode to reject with each rule the API offers (`tests/Integration/Dian/SimulatorTest.php`). Each notification gets 422 on `rule`, and the mode stays normal. Each rejection rule is taken. Before this fix, the first notification got 503, and so it did with the check broken by hand. docs/coverage.md now gives 2,042 of Dian's 2,181 lines, 93.6 %, and 10,540 of the backend's 13,981, 75.4 %. The core stays at 93.7 %.

### Load test

- `make load` runs a load test against the local stack as `make up` starts it, without the web app: the same images, settings and limits, with both workers and the relay. It runs in a compose project of its own, `dian-einvoice-load` (`compose.load.yaml`), with its own containers, network and volumes, so it never touches the local stack's data. Each scenario creates the stack and removes it at its end, also when the run fails or is interrupted. The load refuses to start while the local stack, the emulated cloud or another load is up. `make down`, `make clean` and `make nuke` also remove what an interrupted run leaves.
- k6 2.4.0 (`grafana/k6`, AGPL-3.0) sends the load. It runs only in a container of the load, never in an image of the product. Through the API, with the keys of a synthetic company set in Medellín, it sends the mix of a billing day: a quarter of the operations issue an invoice, half read a document and its status, 15 % list the latest documents and 10 % record a payment. Each key has its own limit, and there are enough keys that the keys' limit is not what the load measures. `scripts/load/config.json` gives the mix, the keys, the rates and the reason for each.
- Two scenarios take the three objectives of docs/observability.md as their thresholds. `steps` runs one minute a step, each step faster than the last, up to the first step that breaks an objective. The steps also end at a step during which a container of the stack stops, since the stack is then no longer the one measured. `sustained` runs five minutes at the rate of the last step at which the chain kept up and all three held. `make load-scenario SCENARIO=` runs one of them. `make load-up` leaves the stack up with its setup, and `make load-down` removes it.
- Every second, samplers record each container's memory against its limit and its CPU, the queue's depth, the database's connections and lock waits, the documents waiting for the DIAN and for their delivery, and two clocks: Redis's clock and the time since the machine started. Beside them, the kernel's tick and frequency say how much slower or faster than its counter the kernel runs its clock.
- After each scenario, once the queue is empty, a product check reads every invoice and payment through the API, and the simulator's documents through its admin API. Each invoice the load issued must be listed as issued and end accepted exactly once. The invoice and receipt numbers must have no gaps or repeats. Each payment must be recorded once, and no job may fail. When a container of the stack stops, or the queue does not empty in time, the check still reads what there is, and the scenario fails.
- `e2e/load/summary.mjs` writes one `summary.json` per scenario under `load-results/`, which git ignores. It holds the commit, the date, the machine's profile and each container's state at the end, with why any of them stopped. A run fails when k6 leaves more than one arrival in a thousand unsent, or when more than one request in a thousand gets a 4xx response. A document still on its way when the check reads it counts against the DIAN objective only once the objective's five minutes have passed since its issue. Before that, the objective is unknown, and the scenario fails. `make test-tools` runs 68 new tests for the summary and the product check (`e2e/load/summary.test.mjs`, `e2e/load/check.test.mjs`). Each of them fails without the rules it tests.
- Each step says whether the chain kept up: the documents issued during the step against those the DIAN accepted, and those still waiting at its end. The chain kept up when the DIAN accepted at least nine in ten of them, the share that `chain` gives in `scripts/load/config.json`. Falling behind does not end the steps. At their end, the summary prints the last step that held every objective, the first that broke one, the last step at which the chain kept up and the first at which it fell behind.
- When k6 cannot send every arrival of the step that breaks an objective, the steps no longer fail: that step broke the objective at less than its rate, and the summary gives the rate k6 sent there. At a step that held every objective, unsent arrivals still mean that the step was not measured, and the steps fail. They also fail when no step breaks an objective. `make load` ends with 0 only when the steps reached a step that breaks an objective with every step before it measured, the sustained scenario held all three objectives, and the product check passed in both.
- The sustained rate has a rule in `scripts/load/config.json`: the rate of the last step at which the chain kept up and every objective held. It stays at 16 operations a second, and the steps' summary prints the rate the rule gives. `node load/summary.mjs recompute` computes a scenario's summary again from its raw data by the rules of another `config.json`, and writes it to a file of its own, without changing the run's folder.
- `make test-tools` runs 13 more tests for these rules in `e2e/load/summary.test.mjs`.
- The summary holds the clock to limits, `clock` in `scripts/load/config.json`. A scenario of the steps or of the sustained load is not a measurement when the wall clock jumped by more than 2.5 % of its time, or when the kernel ran its clock more than 2.5 % slower or faster than its counter, over the scenario or during one of its runs. The scenario then fails with a reason that says by how much, and `make load` does not end with 0. The `smoke` scenario only reports its clock. Where the kernel's tick cannot be read, the summary says so, and the jumps alone decide. The machine's profile also gives its swap and the kernel's clock source.
- `make test-tools` runs 11 more tests for the clock in `e2e/load/summary.test.mjs`.
- CI's Backend tests job runs the `smoke` scenario after the backend tests: a few seconds at a low rate through the whole path, then the product check. No objective is held to it.

### Documentation

- The README and docs/infrastructure.md name osls 4.10.0, the version the functions run.
- The README and docs/infrastructure.md name `make clean-images`. docs/infrastructure.md and docs/deployment.md say what each `make cloud-up` removes, and docs/limitations.md says that the registry behind the emulator's ECR keeps every image pushed until `make cloud-clean`.
- The README counts the new tests of the backend, the web app, the CDK app and the functions.
- The README's row for `make e2e`, and `make help`, name the browser tests of the unsaved changes warning.
- docs/limitations.md no longer says that the question leaves out switching companies. It counts the second browser test of the warning among the tests that cover what the tour does not do: that test signs out. The README, docs/infrastructure.md and the Makefile's comments name it with the first.
- docs/limitations.md listed the releases, v1.0.0 and v1.0.1, and missed 1.1.0 and 1.1.1. It now says that the changelog records each release.
- docs/limitations.md gave the backend tests' memory peak as about 380 MiB, and the comment on the api-test service in compose.yaml as 368 to 381 MiB. Two full `make test-backend` runs now peaked at 416 and 428 MiB of their 1,536 MiB, and both give those figures. The README gave 427 MiB, and now gives the last run's peak.
- docs/adr holds 15 decision records, and docs/es/adr their Spanish translations: a modular monolith, one schema for every company, consecutive numbers without gaps, a transactional outbox, idempotent consumers, API idempotency, money without floating point, frozen copies, ports and adapters, a web app separate from the API, sessions and API keys, retries with growing waits, Standard Webhooks, one format for errors, and two languages, checked. Each says what the problem was, which options competed, what the code does, what it gains and costs, and which tests and make targets confirm it. The first 14 decisions are in the code since 1.0.0, and the two languages, checked, since 1.1.0. docs/adr/README.md indexes them.
- docs/architecture.md links 11 records from their design decisions' paragraphs, and the record on retries from a document's life cycle. docs/api-guide.md links the records on sessions and API keys, on webhooks and on errors from their sections. docs/README.md names the records' index and says that their translations live in docs/es/adr, and so does CONTRIBUTING.md. The glossary adds 17 rows for the records' terms.
- Some sentences no longer said what the code does. Each now does, in both languages where it has a translation:
  - docs/architecture.md: the nine modules have their own routes, and eight of them their own tables, since Workspace has none. The 27 places that turn off the company scope include the check commands. The dashboard sums decimal columns in SQL, the invoice and payment editors calculate in integer cents, the dashboard and the invoice page turn some amounts into floating-point numbers, and the XML, the CUFE and the QR add up the stored amounts with `BigDecimal`.
  - docs/api-guide.md: a `POST` takes an `Idempotency-Key` when it names its company, through its API key or `X-Company-Id`, except for those whose response carries a secret. The routes under `/auth`, a new company and an invitation's acceptance take none.
  - docs/limitations.md: the concurrency tests fork up to 12 processes, not 8.
  - The comment on the payments migration names the ports through which a payment reaches Billing's documents and gets its receipt number, and no longer says that Payments will move to a service of its own. The comment on `DocumentCalculator` no longer calls it the only place where a document's arithmetic happens.
  - The help of `make docs-check` and its comment name the check of the Spanish API reference. The CI step that runs `make test-tools` names the tests of that check, of the decision records' check and of the coverage script.
- More sentences said what the code does not do. Each now says what it does, in both languages where it has a translation:
  - docs/architecture.md: the backend calculates with `BigDecimal`, except for the dashboard, which sums decimal columns in SQL. A payment reaches Billing's documents only through `InvoiceLedger.php`, and gets its receipt number through `ReceiptNumbering.php`. It no longer says that Payments would be the first module to become a service of its own.
  - The API reference, and the comments on the Developers module and the idempotency middleware: a `POST` takes an `Idempotency-Key` when it names its company, through its API key or `X-Company-Id`. The comments add that a `POST` whose response carries a secret takes none.
  - The comments in compose.yaml and `tests/run.sh`: the concurrency tests fork up to 12 processes, not 8.
  - The comment on the calculator's tests no longer calls the calculator the only place where a document's arithmetic happens: it calculates a document's lines, taxes, withholdings and totals. The comment on the totals panel no longer says that the web app does no arithmetic.
  - The comments on the Payments module, its invoice ledger port and the Workspace module, and the one on `document_payments` in the documents migration, no longer say that Payments will become a service of its own. The module's comment names its uses of Billing outside the ports, and the port's comment no longer says that Payments never reads Billing's tables.
  - Record 1 no longer says that Payments records payments against Billing's invoices only through its two ports. Payments also uses `NumberTemplate`'s time zone in the request that records a payment, and Billing's code in the `payments:check` command.
  - Record 7: the backend's calculations go through a library, except for the dashboard, which sums in SQL. The record said that every calculation goes through a library, and the web app's editors calculate in integer cents, with BigInt's operators.
  - The comment on `ApiConventionsExtension` says that it adds each header and response to an operation only where it applies, not to every operation. The comment on its last loop no longer says that every response carries the request's id: the loop adds the journey's header, `X-Correlation-Id`, to each one.
- The README names the decision records with the architecture's details, and counts the new tests. Its row for `make lint` names the records' check and gives the new counts of links, anchors and translations. Its row for `make test-backend` gives the last run's time and memory peak.
- Records 8, 11, 12 and 14 name the new tests in their Confirmation section, and say what still has no test. Record 12 now also says that a customer whose email address is not valid gets no email at all, like a customer without one.
- The README counts the new backend tests and their assertions. Its row for `make test-backend` gives the last run's time and memory peak, and its row for `make lint` counts the new relative links.
- docs/coverage.md, in English and in Spanish, says what `make coverage` measures and with what. It gives the table by module, with the rows of the check commands and the demo data, the total and the core. It says which files those two rows hold, and which make targets and CI jobs run them. It gives the rule of the core's thresholds, what the measure leaves out, and how to run it and where its report is. docs/README.md names it, and the glossary adds a row for its terms.
- The README's Quality section gives the core's figure, which `make coverage` writes, and a row for `make coverage` with the last run's time and memory peak. It counts the new tests. Its row for `make lint` gives the new counts of relative links, anchors and translations, and its row for `make test-backend` the time and memory peak of a run of `make test`.
- docs/limitations.md names the container of `make coverage`, with the memory peaks of three runs, and links docs/coverage.md for what the measure leaves out. CONTRIBUTING.md lists `make coverage` among the checks, and the comment on the api-coverage service in compose.yaml gives the three peaks.
- The README counts the new tests, those of the coverage script and of the load test among the tooling's. Its rows for `make test-backend` and `make coverage` give each one's last run's time and memory peak, and its row for `make lint` the files Pint checks.
- docs/coverage.md gives each module's threshold with the figure it comes from, and the figures from which they were first set.

## [1.1.1] - 2026-11-25

A fix in the invoice editor, the web app's two moderate advisories, and one word of the Spanish API reference. No new features: the API and its reference are the same.

### Interface

- An invoice saved or issued before the editor had loaded its taxes came out without tax. Each line written without an item had no tax, though the editor showed the IVA a moment later. The editor now waits for its numbering ranges, taxes and withholdings. Until they are in, "Save draft" and "Issue invoice" stay disabled, and if one of those lists fails to load, the editor shows the error.
- An invoice issued while those lists were still loading could stop on "Leave without saving?" instead of opening. A document just issued or deleted, or a new draft saved on its way to its own page, has no unsaved changes: nothing that arrives afterwards stops the page from leaving. `make cloud-e2e` failed this way once, on cold functions.

### Checks

- The editor's tests hold back its numbering and its taxes, then save or issue as soon as the editor allows it. On 1.1.0 they find both problems above.

### Security and dependencies

- `pnpm audit` no longer reports glob (GHSA-3g3m-2fjr-6pw4) or minimatch (GHSA-g3hv-75wg-m249) in the web app. Both advisories are moderate, and both packages come through js-beautify, which @vue/test-utils declares. js-beautify and @vue/test-utils are at their latest versions, and their ranges stop short of the fixes. So frontend/pnpm-workspace.yaml overrides those two paths, with glob 14.0.6 and minimatch 11.0.9. Only js-beautify's command line loads them, and the tests never run it.

### Documentation

- The Spanish API reference calls the Health group "Estado" instead of "Salud".
- docs/limitations.md no longer lists the race of the invoice editor, and says that an override closes a moderate advisory that no upstream release fixes.

## [1.1.0] - 2026-11-24

The documentation and the API reference in Spanish, a memory budget of their own for the backend tests, and the upkeep after 1.0.1. The API is the same, and its reference still names it 1.0.0.

### API reference

- The API reference also comes in Spanish: the page at /docs/api/es, its document at /docs/api/es.json, and openapi.es.json at the root, which `make openapi` writes next to openapi.json. It describes the same contract. Only the texts a person reads are translated: the summaries, the descriptions and the names of the groups, 322 blocks in one catalog keyed by the English text (backend/resources/api-reference/es.json). The paths, names, values, examples, status codes, header names and media types stay in English, and so do the labels of Stoplight Elements, its viewer.
- Each reference links to the other on the first line of its description, and the Spanish page declares its language. The About dialog and the Quick start of Settings → Developers open the reference in the language of the interface.

### Observability

- The log redactor keeps every UUID whole. A UUID whose first or last block was all digits lost that block to the rule for identification numbers ("[number]-…"), and a UUID joined to a prefix, such as `request_<uuid>`, was masked whole as a token. A random UUID has a first block of digits 2.3% of the time and a last block of digits 0.4% of the time, so the redactor's test, which drew a random one, failed now and then. The test now uses fixed UUIDs: one with its first block in digits, one with its last block in digits, one all in digits and an ordinary one. Emails, NITs, phone numbers and the values of keys that name a secret are still masked.

### Security and dependencies

- docs/third-party-licenses.md lists each production dependency with its license, without its version: the versions are in the lock files. A version bump no longer makes `make security` fail, as it did on every Dependabot pull request. A package that comes or goes, or a license that changes, still does. A package whose installed versions declare different licenses is listed with each of them. The inventory counts 472 packages.
- The backend takes aws/aws-sdk-php 3.407.1, with guzzlehttp/guzzle 8.6.0, guzzlehttp/promises 3.2.0 and guzzlehttp/psr7 3.6.0.
- The web app takes @lucide/vue 1.77.0, @tanstack/vue-query 5.108.2, vue 3.5.46 and vue-i18n 11.4.23, and its tests @vue/test-utils 2.6.0 and vitest 5.1.1. The simulator takes @types/node 26.6.6.

### Documentation

- Every document also comes in Spanish. The documents of docs/ and docs/runbooks have their translation under docs/es, with the same names, and SECURITY, CONTRIBUTING, CHANGELOG and NOTICE have theirs at the root. NOTICE.es.txt is for reference only: NOTICE is the file that counts. A line under each title leads to the other language, and README.es.md links the Spanish documents.
- The glossary in docs/README.md gives one Spanish term for each term of the interface and the documents, with the variants the Spanish texts do not use.
- `make cost` and `make licenses` write their pages in both languages from the same data. The Spanish pages write their figures in Colombian notation (US$ 1.234,56).
- docs/limitations.md says what the translation is and what it is not. English is the source, and the checks keep each translation in step and check what is not prose, not the prose itself.
- README.md now says what only README.es.md said: `make seed LOCALE=es` and `make cloud-demo LOCALE=es` load the demo data in Spanish, an `Accept-Language` header gets the API's messages in Spanish, and the web app keeps its messages in `frontend/src/i18n`.
- docs/infrastructure.md names actionlint 1.7.12, the version compose.yaml runs.
- The Spanish documents say "script", the word Colombian engineers use, instead of "guion". The glossary takes it as the term, and adds "issue" to the words that stay in English.
- docs/limitations.md says what the Spanish reference translates and what it does not, two limits of Scramble (it lists processing as the only value of the electronic_status filter, and a second document it builds in the same process loses parameters), and a race of the invoice editor: an invoice issued before the numbering ranges and the taxes load asks before the page leaves, as if it had unsaved changes.
- CONTRIBUTING.md says how a change keeps the Spanish reference in step.

### Fixes

- The translation brought up errors in the English documents, now fixed in both languages:
  - docs/api-guide.md: the payment means code `42` is a bank deposit, not a transfer.
  - docs/architecture.md: four counts of the module table, the tables the data model leaves out, what Payments imports from Billing, what a new company gets, and the attempts after a deadlock.
  - docs/deployment.md: the application's functions hold 60 database connections at most, not 72; the environment admits the release tags the workflow runs from; the stacks come down in the reverse order of the deployment.
  - docs/observability.md and docs/infrastructure.md: which functions write the DIAN events, a webhook's longest wait between retries (144 s), and the order in which the local stage deploys.
  - docs/threat-model.md: the sessions kept in DynamoDB, how an unreadable message reaches the dead-letter queue, and a risk listed as a mitigation.
  - The runbooks: how often the origin verifier reads its secret, the notifier's fallback topic, a widget's full title, the event types that fail a message, and the secrets the PHP functions read.
- The description of the `origin-verifier-errors` alarm (infra/cdk/lib/observability-stack.ts) says what happens: a warm verifier keeps using the values it holds, and a new one has none.
- The backend tests run in a container of their own, api-test, with a memory budget of 1.5 GB. They shared the 512 MiB of the development API, and their peak passed it, at 524 to 568 MiB. Under that limit the kernel reclaimed memory about 300 times a run, and in CI it once ended PHPUnit (exit code 137). The test runner now hands back its free memory before it forks, and the tests that build the API reference run in processes of their own, so the peak is 368 to 381 MiB. `make test-backend` prints the container's peak and limit at the end of every run.

### Checks

- `make docs-check` checks the translations (e2e/docs/translations.mjs). Every document has its pair. Each translation written by hand carries the SHA-256 of its original and fails once the original changes, until `make docs-stamp` seals it again. A translation keeps its original's code blocks, inline code, links, figures and structure, section by section. In Spanish, a paragraph left in English and a term the glossary replaces fail too. The legitimate differences are declared in e2e/docs/translations.json, each with its reason. `make test-tools` tests the check, the cases it must fail on included.
- `make docs-check` also checks the make targets and files that the Spanish versions of the README, the index, the architecture, the API guide, the DIAN conformance and the cost estimate name, as it does for the English ones, and the links of the files not committed yet.
- `make docs-examples` also runs the examples of the Spanish API guide, its webhook signature examples in Node.js and PHP included.
- The runbook tests read the Spanish runbooks and deployment guide too. Their commands exist, every page has its translation, the Spanish index lists every alarm with its runbook, and each runbook of an alarm has its six parts.
- `make security` checks that NOTICE.es.txt names every third-party file that NOTICE names.
- `make docs-check` checks the Spanish reference (e2e/docs/reference.mjs). Without the texts a person reads, it is the English contract. Every block of an English text has its translation, or is declared the same in both languages with its reason, and no entry of the catalog is left over. Each translation keeps its original's inline code, links and figures, and passes the glossary and the check for English left. openapi.es.json holds the catalog's translation of every text. `make test-tools` tests the check, the cases it must fail on included.
- `make test-backend` checks that openapi.json and openapi.es.json are what the code generates, by exporting them in a process of their own; nothing checked openapi.json before. Both references are analyzed with no warning, and building the Spanish one leaves no Spanish in the English one.
- `make cloud-check` and `make cloud-e2e` open the Spanish reference too, through the edge and under its policy.
- The translations check takes a link to the API reference, served or exported, as a link to the reference in the other language.
- `make docs-check` prints every problem it finds. It used to exit before a long list reached its pipe.

## [1.0.1] - 2026-11-24

Fixes found while using the interface, a check that nothing spills out of its box, and the upkeep after the first release. No new features: the API and its reference are the same.

### Interface

- The dashboard's "Electronic documents" card no longer cuts its status bar and its "Needs attention" list on the right when a row has a long detail, such as a rejection by the DIAN simulator. "Top customers" and both charts stay inside their cards too, also after the window shrinks.
- "View XML" and "View response" keep the XML inside the dialog. It scrolls sideways there, and its lines stay whole.
- Both had one cause. An item of a CSS grid without columns of its own takes the content it cannot wrap as its minimum width, and the grid grows past its box. A base style now lets such an item be narrower than its content, which then truncates, wraps or scrolls inside it.
- A debit note's lines fit the page at 1440×900 in Spanish: a tax label such as "Excluido (sin impuesto)" wraps inside its cell.
- "Needs attention" says which step a failed document stopped at ("The transmission failed."), in both languages, instead of the step's internal name.
- In English, the simulator's activity writes "not found", "invalid request", "error 500" and "no response" as words.
- The "Signing certificate" card starts with the holder's name, so a cut line still says something useful. The full subject stays in its tooltip.
- The API reference no longer shows "Scramble: 5 warnings": Scramble now reads every validation rule.

### Checks

- A layout check in `make e2e` and `make cloud-e2e`, measured in the DOM. It covers every route and the main dialogs at 1280×720, 1440×900 and 1920×1080, in English and in Spanish. It fails when the page scrolls sideways, when an element sticks out of its card, dialog, table container or panel or is cut by it, and when a dialog does not fit the window. On 1.0.0 it found each of the overflows above.

### Security and dependencies

- The simulator takes ESLint 10.15.0 and typescript-eslint 8.74.0, and the CDK app takes aws-cdk-lib 2.278.0. npm audit no longer reports minimatch in either. The synthesized templates are the same.
- cfn-lint 1.61.0, on Python 3.15.
- Dependabot no longer proposes MySQL above 8.4, which keeps the local database on Aurora's version, or TypeScript's next major version. It proposes neither part of Playwright: its npm package and its image move together, by hand (CONTRIBUTING.md).

### CI

- The Emulated cloud job may run for 40 minutes instead of 30. With an empty cache it took almost 26.

## [1.0.0] - 2026-11-24

The first release: electronic invoicing for Colombian small and medium businesses, API first. The DIAN is always a local simulator, and nothing was ever deployed to AWS: the cloud runs on a local emulator.

### Invoicing

- Contacts, items, taxes (IVA and INC), withholdings (ReteFuente, ReteIVA and ReteICA) and numbering ranges with their DIAN resolution.
- Sales invoices, credit notes and debit notes, from draft to issued. A credit note can void its invoice, and an invoice's balance follows its accepted notes.
- The API calculates every total, tax and withholding, in decimal strings, never floats. The web app shows them as you type.
- Numbers are taken without a gap or a repeat, even from twenty processes at once (`make stress`).

### The electronic document chain

- The UBL 2.1 XML of each document, as annex 1.9 asks, valid against the DIAN toolbox's official XSDs.
- The CUFE and the CUDE, checked against the annex's examples (`make dian-check`).
- An XAdES-EPES signature with the company's certificate, verified by xmlsec1. The certificates are synthetic test certificates that only the simulator accepts.
- Transmission over SOAP (SendBillSync and GetStatus), retried after 2, 5, 15, 45 and 120 seconds, with Retry now after a failure and Resend after a rejection.
- When the chain signs a document on a later day, its issue date moves to that day and its CUFE or CUDE is calculated again.
- A local DIAN simulator in Node.js: a subset of annex 1.9's rules, failure modes per company and a webhook receiver.

### Delivery to the customer

- The signed AttachedDocument, with the document and the simulator's ApplicationResponse inside (annex 1.9, section 6.4).
- The PDF, with its QR code and CUFE, in the language the company chooses for its documents.
- The email with both files in a zip and the annex's subject, caught by a local mailbox. Send again and Regenerate PDF recover a failed delivery.

### Payments and receivables

- Payments recorded against one or more of a customer's invoices, voided with a reason, and receipts numbered without gaps.
- Simultaneous payments never take a balance below zero: of twenty that each pay a tenth, exactly ten are recorded (`make payments-check`).
- Receivables by age, each customer's open invoices, and a dashboard of what was invoiced and collected.

### Public API and webhooks

- A REST API under `/api/v1`, the same one the web app uses, with its OpenAPI reference (`openapi.json`, and `/docs/api` on the running stack).
- API keys per company, read only or read and write, each with a rate limit. Any `POST` takes an `Idempotency-Key`.
- Errors as `application/problem+json` (RFC 9457), with a request id and a correlation id.
- Signed webhooks (Standard Webhooks, HMAC-SHA256) for documents and payments, retried after a failure, with a test event and a local receiver.

### Web app

- A web app in Vue 3 and TypeScript: the dashboard, invoices and notes with their electronic strip and timeline, payments and receivables, contacts, items, taxes and withholdings, numbering, the DIAN settings, the team and the developers' settings.
- Roles (owner, admin, member and viewer), invitations, password resets, a command palette, and light and dark themes.

### Languages

- English and Colombian Spanish in the web app, the API's messages, the PDF, the emails and the demo data (`make demo LOCALE=es`).

### Multi-tenancy and security

- Every business table carries its company, and every query is scoped to it.
- Security headers from one source of truth, with a Content-Security-Policy for the web app and the API reference.
- The certificates' private keys are encrypted at rest, with the application key or with KMS envelope encryption.
- Audits of every dependency, license checks against the MIT License, and a scan of the git history for secrets (`make security`).

### Cloud architecture as code

- An AWS CDK app in TypeScript with two stages: the local stage, deployed to the Floci emulator, and the prod stage, synthesized and validated offline, never deployed. cdk-nag and cfn-lint check both.
- A serverless service (osls) whose functions run on Lambda behind API Gateway and CloudFront: the API, the chain, the webhooks, the relay, the scheduler, the console, the origin verifier and the notifier.
- SNS and SQS with dead-letter queues, S3, DynamoDB, KMS, Secrets Manager, SES and EventBridge Scheduler, each behind one of the application's ports.
- In the prod stage, a VPC in two zones, Aurora MySQL Serverless v2 with rotated database identities, and AWS WAF.
- One deployment script for every stage (`scripts/deploy.sh`), and a deployment workflow that has never run.

### Operations and observability

- JSON log lines in one schema from every function, with a correlation id that follows a request to its last webhook.
- Metric filters, alarms that each name a runbook, a dashboard and saved queries, and a notifier that posts every alarm to a chat.
- A runbook for every alarm, operation commands, and an incident drill in which the DIAN goes down (`make cloud-drill`).

### Getting started and documentation

- One command starts everything in Docker Compose (`make demo`), and `make help` lists every target.
- A README in English and in Spanish, the architecture, an API guide whose examples run, the DIAN conformance, a cost estimate, and screenshots and GIFs made by script.

[Unreleased]: https://github.com/iamcesarcuellar/dian-einvoice/compare/v1.1.1...HEAD
[1.1.1]: https://github.com/iamcesarcuellar/dian-einvoice/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/iamcesarcuellar/dian-einvoice/compare/v1.0.1...v1.1.0
[1.0.1]: https://github.com/iamcesarcuellar/dian-einvoice/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/iamcesarcuellar/dian-einvoice/releases/tag/v1.0.0
