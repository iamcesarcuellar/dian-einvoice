# Performance

**English** · [Español](es/performance.md)

What `make load` measured on one machine: the local stack under a mix of the API's operations, first in steps up to the first step that breaks a service objective, then at a sustained rate. The DIAN is the local simulator, and every company, customer and document is synthetic. Every figure on this page comes from a run saved in [scripts/load/runs](../scripts/load/runs), and `make load-report` writes it here. The page says nothing of the AWS architecture, which has never been deployed, nor of any other machine, and it promises no capacity.

## What was measured

<!-- make load-report writes "runs" from here: do not edit by hand -->

| Run | Role | Commit | Measured on | Steps | Sustained load |
| --- | --- | --- | --- | --- | --- |
| run-016 | Before the fixes | `a5c06ce` | 15 December 2026 | Passed | Failed: mail-1 stopped and the product check failed |
| run-028 | After them: the figures on this page | `5e97417` | 20 December 2026 | Passed | Passed |
| run-029 | After them: what repeats | `5e97417` | 20 December 2026 | Passed | Passed |

Each run in the table was summarized again from its raw data by the rules of [scripts/load/config.json](../scripts/load/config.json). run-016 ran under older rules, without the chain's measure or the kernel's tick, and its own summary gave the same verdicts.

<!-- make load-report writes "runs" up to here -->

<!-- make load-report writes "setup" from here: do not edit by hand -->

- **The stack:** the local stack as `make up` starts it, without the web app: the API, 2 workers, the relay, MySQL, Redis, the local mailbox and the simulator, with their limits, in a compose project of its own with data of its own.
- **The mix:** of every 20 operations, 5 issue an invoice with 2 requests, its draft and then its issue; 10 read a document, 3 list documents and 2 record a payment. That is 1.25 requests an operation.
- **The objectives,** those of [docs/observability.md](observability.md): 99.9 % of the requests without a 5xx; 99 % with a response within 1 s; and 99 % of the documents issued with the DIAN's response within 5 minutes.
- **The scenarios:** steps of 60 s at 4, 8, 16, 32, 64 and 128 operations a second, one after the other, up to the first step that breaks an objective; then, in a stack of its own, 300 s at 16 operations a second.

<!-- make load-report writes "setup" up to here -->

Each scenario starts its own stack, with data of its own, and removes it when it ends: the local stack of `make up` and its data are left alone. k6 sends the operations from the same machine. Two samplers read the queue, the database and the clock every second. When a scenario ends, the load waits for the chain to finish and checks the product: every invoice issued ended accepted, the simulator accepted each one once, the numbers have no repeats and no gaps, and every payment is recorded once.

## The sustained load

<!-- make load-report writes "sustained" from here: do not edit by hand -->

In run-028, the sustained load ran 300 s at 16 operations a second. k6 sent 6,002 requests, 20 a second, and none failed: no 5xx, and none without a response. 100 % had a response within 1 s. Of the 1,201 documents issued, 100 % had the DIAN's response within the objective's 5 minutes. 99 % had it within 2 s, half within 1 s, and the slowest within 2 s. The DIAN accepted 3.97 documents a second, and the queue peaked at 23 jobs. The product check passed: of the 1,251 invoices the setup and the load issued, 1,251 ended accepted, and 480 payments were recorded.

| Operation | Requests | Failed | Median | p95 | p99 |
| --- | --- | --- | --- | --- | --- |
| Create a draft | 1,201 | 0 | 33 ms | 38 ms | 42 ms |
| Issue it | 1,201 | 0 | 39 ms | 48 ms | 69 ms |
| Read a document | 2,400 | 0 | 20 ms | 23 ms | 25 ms |
| List documents | 720 | 0 | 28 ms | 32 ms | 33 ms |
| Record a payment | 480 | 0 | 28 ms | 32 ms | 36 ms |
| All | 6,002 | 0 | 28 ms | 42 ms | 48 ms |

The response times are those of the requests that got a response, as k6 measured them; a failed request is one that got a 5xx or no response.

<!-- make load-report writes "sustained" up to here -->

## The steps

<!-- make load-report writes "steps" from here: do not edit by hand -->

In run-028's steps, every objective held up to 64 operations a second. The first step to break one was 128: it broke the DIAN objective. There k6 sent all its 7,680 arrivals. The chain kept up to 16 operations a second, and fell behind at 32. The sustained rate's rule, in [scripts/load/config.json](../scripts/load/config.json), is the rate of the last step at which the chain kept up and every objective held: 16 operations a second, the rate the sustained load ran at.

| Operations a second | Requests a second | Failed | Within 1 s | Issued | Accepted | Waiting at the end | DIAN p99 | Chain | Objectives |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4 | 5 | 0 | 100 % | 60 | 58 | 2 | 2 s | Kept up | Held all three |
| 8 | 10 | 0 | 100 % | 118 | 118 | 2 | 2 s | Kept up | Held all three |
| 16 | 20 | 0 | 100 % | 238 | 235 | 6 | 2 s | Kept up | Held all three |
| 32 | 40 | 0 | 100 % | 476 | 354 | 127 | 17 s | Fell behind | Held all three |
| 64 | 80 | 0 | 100 % | 952 | 347 | 732 | 107 s | Fell behind | Held all three |
| 128 | 160 | 0 | 100 % | 1,919 | 255 | 2,399 | 191 s | Fell behind | Broke DIAN (estimate) |

Issued and accepted: the documents issued during the step, and those the DIAN accepted during it; waiting at the end: those still on their way when it ended. The chain kept up when the DIAN accepted at least 90 % of the documents issued. DIAN p99: the time within which 99 % of the step's documents had the DIAN's response, from what the product stored once the chain had finished. DIAN (estimate): the step broke the DIAN objective by the estimate at its end: at the pace the DIAN answered during the step, the documents still waiting would have taken longer than the objective's 5 minutes.

The response times of each step's requests that got a response, as k6 measured them. The first chart draws them against the latency objective.

| Operations a second | Median | p95 | p99 |
| --- | --- | --- | --- |
| 4 | 26 ms | 37 ms | 38 ms |
| 8 | 26 ms | 38 ms | 43 ms |
| 16 | 26 ms | 40 ms | 42 ms |
| 32 | 27 ms | 43 ms | 46 ms |
| 64 | 30 ms | 49 ms | 58 ms |
| 128 | 39 ms | 405 ms | 530 ms |

<!-- make load-report writes "steps" up to here -->

![The response time of each step's requests, against the latency objective](assets/performance-latency.svg)

![The documents each step issued, and those the DIAN accepted during it](assets/performance-chain.svg)

## What gives first

The chain gives first. With the local stack's workers, it falls behind at a step that still holds every service objective: the DIAN accepts fewer documents than the step issues, and the queue grows. The objective that falls with it, the time to the DIAN's response, breaks only at a higher step. It breaks there by the estimate at the step's end: once the load was over, every document of that step had its response within the objective.

<!-- make load-report writes "chain" from here: do not edit by hand -->

With 2 workers, the chain kept up to 16 operations a second: during that step the DIAN accepted 235 of the 238 documents issued, 98.73 %. At 32 it fell behind: it accepted 354 of the 476 issued, 74.36 %, and 127 were waiting at the step's end. The most the DIAN accepted in a step was 5.89 documents a second, at 32. From then on the queue grew with the load: its peak was 294 jobs at 32, 1,440 at 64 and 4,762 at 128. No objective broke at 32 and 64: 99 % of the documents of those steps had the DIAN's response within 17 s and 107 s, under the objective's 5 minutes.

<!-- make load-report writes "chain" up to here -->

<!-- make load-report writes "api" from here: do not edit by hand -->

In run-028, the steps stopped at 128 operations a second, the first step to break an objective: it broke the DIAN objective. k6 sent all its 7,680 arrivals. 100 % of the requests had a response within 1 s, against the objective's 99 %, and the p99 of their response times was 530 ms. The API's container used 4.7 processors on average and 5.2 at its peak, more than any other container of the stack. The database's container came closest to its memory limit: 981 MiB of 1,024 MiB. No container of the load has a processor limit, and the machine has 24. The DIAN objective broke by the estimate at the step's end: 2,399 documents were waiting, and at the 4.17 a second the DIAN answered during the step, the chain would have taken 9.6 minutes to answer them, more than the objective's 5 minutes. With the load over, every document the step issued had its response within 192 s. In run-029, the same step broke the latency objective and the DIAN objective: 97.33 % of its requests had a response within 1 s.

<!-- make load-report writes "api" up to here -->

A step lasts one minute. A rate that held every objective for a minute is not shown to hold for longer: the documents still waiting at a step's end keep waiting through the next one. The steps say where each part gives; the sustained load, at the rate the rule gives, says what the stack did for longer.

## Each container's memory and processors

<!-- make load-report writes "containers" from here: do not edit by hand -->

In run-028, each container's highest memory, against its limit, and the processors it used on average and at its peak, during the steps and during the sustained load. No other container ran in the machine's Docker. The machine's processors were busy 14.62 % of the time during the steps, and 8.81 % during the sustained load.

| Container | Memory limit | Steps: memory | Steps: processors, average / peak | Sustained: memory | Sustained: processors, average / peak |
| --- | --- | --- | --- | --- | --- |
| api-1 | 512 MiB | 200 MiB | 1.4 / 5.2 | 97 MiB | 0.4 / 0.5 |
| db-1 | 1,024 MiB | 981 MiB | 0.6 / 2.2 | 773 MiB | 0.3 / 0.3 |
| db-sampler-1 | 64 MiB | 6 MiB | 0 / 0 | 5 MiB | 0 / 0 |
| k6-1 | 2,048 MiB | 168 MiB | 0 / 0.2 | 51 MiB | 0 / 0 |
| mail-1 | 384 MiB | 295 MiB | 0 / 0 | 319 MiB | 0 / 0 |
| queue-sampler-1 | 32 MiB | 2 MiB | 0 / 0 | 2 MiB | 0 / 0 |
| redis-1 | 128 MiB | 13 MiB | 0 / 0.1 | 6 MiB | 0 / 0 |
| relay-1 | 192 MiB | 66 MiB | 0 / 0.2 | 77 MiB | 0 / 0.2 |
| simulator-1 | 384 MiB | 134 MiB | 0.4 / 0.9 | 130 MiB | 0.3 / 0.6 |
| worker-1 | 256 MiB | 193 MiB | 0.4 / 0.9 | 180 MiB | 0.4 / 0.9 |
| worker-2 | 256 MiB | 192 MiB | 0.4 / 0.9 | 184 MiB | 0.4 / 0.8 |

<!-- make load-report writes "containers" up to here -->

![Each container's highest memory, against its limit](assets/performance-memory.svg)

## Before and after

<!-- make load-report writes "before" from here: do not edit by hand -->

run-016, the first measurement, on commit `a5c06ce` on 15 December 2026, found two defects:

- **Drafts created at the same time failed for a deadlock.** In run-016's steps, at 128 operations a second, 889 of the 1,920 draft creations got a 500, and the database counted 889 deadlocks during the step. 89.79 % of the step's requests went without a 5xx, against the objective's 99.9 %. In the runs after, no request got a 5xx, at any step or in the sustained load. The database counted no deadlock in them.
- **The local mailbox was killed for memory.** In run-016's sustained load, the kernel killed the local mailbox (exit code 137) once 829 documents had been delivered. When the load ended, 414 jobs were still in the queue that the chain and the delivery share, 2 outbox events were still unpublished, 420 documents were still waiting for their delivery, and the product check failed: 1,248 of 1,250 invoices accepted. In the runs after, the mailbox ran to the end, 1,251 of 1,251 documents were delivered in run-028's sustained load and 1,251 of 1,251 in run-029's, and the product check passed in both scenarios of both. Its memory peaked at 319 MiB and 303 MiB of its 384 MiB; its limit had been 128 MiB.

<!-- make load-report writes "before" up to here -->

Between the run before and the runs after, three changes bear on what the load measures:

- **The drafts' fix,** commit `1449c11`. A new draft no longer deletes rows it does not have before it writes its own: such a delete still locks the gap where the rows would go, so two drafts created at once each waited for the other. A change of a draft that hits a deadlock now runs again, as an issue does. The backend's `DraftsTest` holds both: several API clients create drafts at the same time in one test, and change their own in another. Two changes can still deadlock, and a change that loses every attempt still gets a 5xx.
- **The local mailbox's fix,** commit `e390643`. It raised the mailbox's memory limit. No test holds that limit. The load's summary fails a scenario when a container of the stack stops, so a run would show the defect again.
- **The backend's dependencies,** commit `83aa4de`. It updated Symfony's components, `guzzlehttp/guzzle` and `guzzlehttp/psr7` in the backend's lock file, to close security advisories.

The other commits between them change nothing the load's requests reach. `517507e` changes the API's response to a rule of the simulator that cannot be forced, on a route the load never calls. `e4adbad` and `5e97417` change how the load judges a run, and this page judges all three runs by the same rules. Since `5e97417`, the queue's sampler also reads the kernel's tick every second.

What each defect stopped doing is put down to its fix. The other figures also moved between the run before and the runs after, and they have more than one possible cause: the dependency update, the queue sampler's reading of the kernel's tick, the other containers that ran in the machine's Docker during the run before, the clock's small jumps in that run, and the variation between runs that the next section measures. This page puts none of those differences down to a single cause.

## What repeats

<!-- make load-report writes "repeat" from here: do not edit by hand -->

run-029 ran the same load on the same commit, after run-028. The steps repeated: the same last step held every objective, the same first step broke one, and the chain kept up to the same last step. What that step broke did not repeat: in run-028, the DIAN objective; in run-029, the latency objective and the DIAN objective. Of the table's figures, 2 varied by more than a tenth.

| Figure | run-028 | run-029 | Varied |
| --- | --- | --- | --- |
| Steps: the last step that held every objective | 64 | 64 | No |
| Steps: the first step to break one | 128 | 128 | No |
| Steps: the objectives that step broke | DIAN | Latency and DIAN | Yes |
| Steps: the last step at which the chain kept up | 16 | 16 | No |
| Documents accepted a second, at 32 | 5.89 | 5.84 | No |
| Documents accepted a second, at 64 | 5.77 | 5.62 | No |
| Documents accepted a second, at 128 | 4.17 | 4.03 | No |
| The queue's peak, at 32 | 294 | 308 | No |
| The queue's peak, at 64 | 1,440 | 1,468 | No |
| The queue's peak, at 128 | 4,762 | 4,813 | No |
| DIAN p99, at 32 | 17 s | 18 s | No |
| DIAN p99, at 64 | 107 s | 112 s | No |
| DIAN p99, at 128 | 191 s | 199 s | No |
| Within 1 s, at 128 | 100 % | 97.33 % | No |
| Arrivals k6 sent, at 128 | 7,680 | 7,681 | No |
| API processors on average, at 128 | 4.7 | 4.9 | No |
| Sustained: requests | 6,002 | 6,002 | No |
| Sustained: failed | 0 | 0 | No |
| Sustained: p99 of the requests | 48 ms | 72 ms | Yes |
| Sustained: DIAN p99 | 2 s | 2 s | No |
| Sustained: documents accepted a second | 3.97 | 3.97 | No |
| Sustained: the queue's peak | 23 | 28 | Yes |

Varied: another step or objective, or a figure that differs by more than a tenth of the larger of the two.

<!-- make load-report writes "repeat" up to here -->

## The clock

The load's figures depend on the machine's clock. k6 paces its arrivals and times its requests by the kernel's clock, and the samplers read their rates by it: if the kernel runs it slower, the load runs slower than its rates say, and every time looks shorter. A jump of the wall clock does not touch those, but it moves the times the product stores by the wall clock, such as when the DIAN answered. A virtual machine's clock can drift: the system that hosts it can slow it down, speed it up or step it.

The summary holds each scenario's clock to two measures:

- **The jumps.** Every second, the queue's sampler reads the wall clock, as Redis gives it, and the time since the machine started, which does not jump. What the wall clock moved beyond that time is a jump, such as a time synchronization stepping the clock. The measure is the seconds jumped over the scenario's length.
- **The brake.** The same sampler reads the kernel's tick and frequency, without changing them, with BusyBox's `adjtimex` in its Redis image. A tick or a frequency off their nominal values means the kernel runs its clock slower or faster than its counter, as a synchronization that slews the clock does, without a single jump. The measure is how much slower or faster, weighted by time, over the scenario and over each of its runs of k6. Where the tick cannot be read, the summary says so, and the jumps alone decide.

A steps or sustained scenario whose clock passes either limit fails: it is not a measurement, `make load` does not end in success, and `make load-save` refuses to keep the run. The `smoke` scenario only reports its clock, since it also runs in continuous integration, on machines the load does not judge. Neither measure sees a counter that runs wrong below Linux: that would take a time from outside the machine, and the load never leaves it.

<!-- make load-report writes "clock" from here: do not edit by hand -->

| Run | Scenario | Length | Jumps | Seconds jumped | Jumps: share of the length | Brake: largest share | Within its limits |
| --- | --- | --- | --- | --- | --- | --- | --- |
| run-016 | Steps | 718 s | 1 | 0.4 s | 0.06 % | Not read | Yes |
| run-016 | Sustained load | 317.8 s | 2 | 0.8 s | 0.26 % | Not read | Yes |
| run-028 | Steps | 806.8 s | 0 | 0 s | 0 % | < 0.01 % | Yes |
| run-028 | Sustained load | 321.1 s | 0 | 0 s | 0 % | < 0.01 % | Yes |
| run-029 | Steps | 826.9 s | 0 | 0 s | 0 % | < 0.01 % | Yes |
| run-029 | Sustained load | 322.2 s | 0 | 0 s | 0 % | < 0.01 % | Yes |

Each scenario's clock is held to two limits: the wall clock's jumps, at most 2.5 % of the scenario's length, and the kernel's brake, at most 2.5 %. run-016 ran before the kernel's tick was read: for it, the jumps alone decide. The times to the DIAN's response are stored to the second, by the wall clock. A jump fell inside some documents' waits, and the summary took it off them: 4 in run-016's sustained load. Each published time is within 1.5 s.

<!-- make load-report writes "clock" up to here -->

## Run it again

```sh
make load                              # the steps, then the sustained load, each in a stack of its own
make load-scenario SCENARIO=sustained  # one scenario: steps, sustained or smoke
make load-save RUN=run-030 ROLE=after  # keep a run of load-results/ in scripts/load/runs
make load-report                       # write this page, its charts and the README's sentence from the saved runs
```

Each run leaves a folder in `load-results/`, which git ignores, with the raw data and a summary of each scenario. `make load` ends in success only when both scenarios did what they must. `make load-save` keeps what this page needs of a run, without the raw data. `make docs-check`, part of `make lint`, fails when this page, its Spanish pair, their charts or the READMEs' sentence are not what `make load-report` writes from the saved runs.

<!-- make load-report writes "time" from here: do not edit by hand -->

From its first file to its last, run-028 took 19 min 37 s and left 8.8 MB, run-029 took 19 min 58 s and left 8.9 MB and run-016 took 18 min 6 s and left 7.9 MB in its folder of load-results/.

<!-- make load-report writes "time" up to here -->

## The machine

<!-- make load-report writes "machine" from here: do not edit by hand -->

| Machine | run-016 | run-028 | run-029 |
| --- | --- | --- | --- |
| Processor | Intel(R) Core(TM) i9-14900HX, 24 processors as the system sees them | Intel(R) Core(TM) i9-14900HX, 24 processors as the system sees them | Intel(R) Core(TM) i9-14900HX, 24 processors as the system sees them |
| Memory | 23.5 GiB | 23.5 GiB | 23.5 GiB |
| Swap | Not recorded | 8 GiB | 8 GiB |
| Disk Docker uses | 1,006.9 GiB | 1,006.9 GiB | 1,006.9 GiB |
| System | Ubuntu 24.04.4 LTS on WSL 2, Linux kernel 6.6.87.1 | Ubuntu 24.04.4 LTS on WSL 2, Linux kernel 6.6.87.1 | Ubuntu 24.04.4 LTS on WSL 2, Linux kernel 6.6.87.1 |
| The kernel's clock source | Not recorded | `tsc` | `tsc` |
| Docker | Engine 29.1.3, Compose 2.40.3+ds1-0ubuntu1~24.04.1, cgroup v2 with the systemd driver | Engine 29.1.3, Compose 2.40.3+ds1-0ubuntu1~24.04.1, cgroup v2 with the systemd driver | Engine 29.1.3, Compose 2.40.3+ds1-0ubuntu1~24.04.1, cgroup v2 with the systemd driver |
| Other containers in Docker | 5, with 129 MiB of memory at most and 0.19 % of one processor on average | None | None |

- **The limits of the load's containers,** in run-028: memory, api-1 512 MiB, db-1 1,024 MiB, mail-1 384 MiB, redis-1 128 MiB, relay-1 192 MiB, simulator-1 384 MiB, worker-1 256 MiB, worker-2 256 MiB; processors, none. They were the same in the other runs, except that in run-016, mail-1 had 128 MiB.
- **The backend,** the same in the three runs: the development image, as `make up` runs it: PHP 8.5.12 with opcache on and its JIT off, FrankenPHP v1.13.5, Laravel 13.46.0, the local environment with debug mode on, no cache built, and the redis queue.

<!-- make load-report writes "machine" up to here -->

## The limits of the measure

- **One machine.** Every figure comes from the machine above. Another machine gives other figures.
- **The simulator.** The DIAN is the local simulator, on the same machine. Neither the real DIAN's response times nor its limits are measured.
- **k6 on the same machine.** The load and the stack share the machine's processors and memory. k6's own share is in the containers' table.
- **One-minute steps.** A step that holds every objective for a minute does not show that its rate holds for longer.
- **The local stack's single queue.** The chain and the delivery share the local stack's queue and its workers. In the run before, the kernel killed the local mailbox during the sustained load. When the load ended, the shared queue still held jobs, documents were still waiting for their delivery, and the chain had not finished. After the mailbox's fix, at the sustained rate, the chain and the delivery finished in both runs. Above that rate, the runs do not tell which slows which.
- **The local stack only.** Nothing here measures the AWS architecture: the edge, the functions, the queues or the database of the prod stage.
