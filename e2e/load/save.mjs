// The load test's published runs (make load-save RUN=run-<number> ROLE=before|after): from a run's folder in
// load-results/, what docs/performance.md, its charts and the README's figures need, written to
// scripts/load/runs/<run>.json, which make load-report reads.
//
//   node load/save.mjs <run folder> <repository> <before|after>
//
// Each scenario's summary is computed again from the run's raw data by the rules of the repository's
// scripts/load/config.json (summary.mjs summarize), so that every saved run is judged by the same rules:
// rules_of_the_run says whether the run's own config.json held those rules, own_verdicts what the run's own summaries
// said, and the run's folder is never changed. A run whose clock did not hold in either scenario, by the clock's
// limits of that config, is not a measurement: it is refused, and nothing is written. Nothing raw is kept: no request,
// no sample. Of the machine, only its profile: the processor, the memory and the swap, the disk, the system and its
// clock source, Docker, the limits of the load's containers, and how many other containers ran and what memory and
// CPU they took, never their names or images.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { distribution, rounded, summarize } from './summary.mjs'

/** Where the saved runs go, in the repository. */
export const RUNS = 'scripts/load/runs'

/** A saved run is the measure before a change, or one after it. */
export const ROLES = ['before', 'after']

/** The scenarios a published run holds, both of make load. */
export const SCENARIOS = ['steps', 'sustained']

/** The keys of config.json that judge a run: its rules. */
export const RULES = ['objectives', 'unsent_limit', 'client_error_limit', 'chain', 'clock']

/** The containers a run starts and ends by itself, the summary's and the storage setup's: not the load's. */
const ONE_OFF = /^(e2e|init)-/

/** Whether two configs judge a run by the same rules. */
export function sameRules(one, other) {
  return RULES.every((key) => JSON.stringify(one?.[key] ?? null) === JSON.stringify(other?.[key] ?? null))
}

/** The machine's profile: what the document may say of it, and nothing else. */
export function machineOf(machine) {
  return {
    processor: { model: machine.processor.model, count: machine.processor.count },
    memory_bytes: machine.memory,
    // A profile from before the swap and the clock source were read has neither.
    swap_bytes: machine.swap ?? null,
    disk: { size_bytes: machine.disk.docker.size, available_bytes: machine.disk.docker.available },
    system: { name: machine.system.name, kernel: machine.system.kernel, subsystem: machine.system.windows ?? null, clock_source: machine.system.clock_source ?? null },
    docker: { engine: machine.docker.engine, compose: machine.docker.compose, cgroup_version: machine.docker.cgroup_version, cgroup_driver: machine.docker.cgroup_driver },
  }
}

/** The limits of the load's containers: memory, and processors when one is set (null for none). */
export function limitsOf(limits) {
  const processors = (limit) => (limit.nano_cpus > 0 ? limit.nano_cpus / 1e9 : limit.cpu_quota > 0 && limit.cpu_period > 0 ? limit.cpu_quota / limit.cpu_period : null)

  return Object.fromEntries(limits.map((limit) => [limit.name, { memory_bytes: limit.memory_limit, processors: processors(limit) }]))
}

/** The backend's settings that bear on what it measured: the image, PHP and its opcache, the server, Laravel. */
export function settingsOf(settings) {
  const environment = settings.laravel?.environment ?? {}

  return {
    image_target: settings.image_target ?? null,
    php: settings.php?.version ?? null,
    opcache: settings.php?.ini?.['opcache.enable'] === '1',
    jit: settings.php?.ini?.['opcache.jit'] ?? null,
    server: /^\S+ v[\d.]+/.exec(settings.server ?? '')?.[0] ?? null,
    laravel: environment.laravel_version ?? null,
    environment: environment.environment ?? null,
    debug_mode: environment.debug_mode ?? null,
    cached: settings.laravel?.cache ?? null,
    queue: settings.laravel?.drivers?.queue ?? null,
  }
}

/** Each container of the load's figures in a window, the one-off runs aside; k6 stays, as the load's own. */
function containersOf(containers) {
  return Object.fromEntries(
    Object.entries(containers)
      .filter(([name]) => !ONE_OFF.test(name))
      .sort(([one], [other]) => one.localeCompare(other))
      .map(([name, figures]) => [name, { memory_peak: figures.memory_peak, memory_limit: figures.memory_limit, anon_peak: figures.anon_peak, limit_hits: figures.limit_hits, cpu_average: figures.cpu_average, cpu_peak: figures.cpu_peak, oom_kills: figures.oom_kills }]),
  )
}

/** The response times of every request a run answered, in milliseconds: the same nearest rank as the summary's. */
export function latencyOf(requests) {
  const { p50, p95, p99, max } = distribution(requests.filter((line) => line.s !== 0).map((line) => line.ms))

  return { p50, p95, p99, max }
}

/** One run of k6 (a step, or a scenario's only run): what the tables and the charts show of it. */
export function runOf(run, requests) {
  const { total, kinds } = run.requests
  const dian = run.objectives.dian

  return {
    label: run.label,
    rate: run.rate,
    seconds: run.seconds,
    k6: { arrivals: run.unsent.arrivals, iterations: run.k6.iterations, unsent: run.k6.unsent, vus_max: run.k6.vus_max ?? null },
    requests: {
      sent: total.sent,
      per_second: run.requests.sent_per_second,
      server_errors: total.server_errors,
      no_response: total.no_response,
      client_errors: total.client_errors,
      within_latency: total.within_latency,
    },
    kinds: Object.fromEntries(Object.entries(kinds).map(([kind, figures]) => [kind, { sent: figures.sent, failed: figures.failed, p50: figures.p50, p95: figures.p95, p99: figures.p99 }])),
    latency_ms: latencyOf(requests),
    availability: run.objectives.availability.share,
    latency: run.objectives.latency.share,
    dian: dian === null ? null : { documents: dian.documents, answered: dian.answered, within: dian.within, unknown: dian.unknown, share: dian.share, holds: dian.holds, p50: dian.p50, p95: dian.p95, p99: dian.p99, max: dian.max, error_seconds: dian.error_seconds, discounted: dian.discounted },
    // The DIAN objective at the step's end: those still waiting, the oldest's wait, and the time the chain would take
    // to answer them at the rate it answered during the step.
    dian_signal: {
      waiting: run.objectives.dian_signal.waiting,
      oldest_waiting_seconds: run.objectives.dian_signal.oldest_waiting_seconds,
      rate: run.objectives.dian_signal.rate,
      estimate_seconds: run.objectives.dian_signal.estimate_seconds,
      holds: run.objectives.dian_signal.holds,
    },
    chain: run.chain,
    queue: { depth_peak: run.queue.depth_peak, oldest_peak_seconds: run.queue.oldest_peak_seconds },
    database: {
      accepted_per_second: run.database.accepted_per_second ?? null,
      waiting_peak: run.database.waiting_peak ?? null,
      deadlocks: run.database.deadlocks ?? null,
      lock_waits: run.database.lock_waits ?? null,
      lock_timeouts: run.database.lock_timeouts ?? null,
      connections_peak: run.database.connections_peak ?? null,
      delivered_per_second: run.database.delivered_per_second ?? null,
      delivery_pending_peak: run.database.delivery_pending_peak ?? null,
    },
    containers: containersOf(run.containers.containers),
    others: run.containers.others,
    machine: { cpu_busy_average: run.containers.machine.cpu_busy_average, load_peak: run.containers.machine.load_peak },
    breaks: run.breaks,
    unknown: run.unknown,
    measured: run.measured,
    wall_clock_error_seconds: run.wall_clock_error_seconds,
  }
}

/** The kernel's brake over a scenario, as the summary read it: whether it was read, its share, tick and frequency. */
function brakeKept(brake) {
  return brake === undefined || brake === null
    ? null
    : { read: brake.read, share: brake.share, signed_share: brake.signed_share, tick_low: brake.tick_low, tick_high: brake.tick_high, frequency_ppm_low: brake.frequency_ppm_low, frequency_ppm_high: brake.frequency_ppm_high }
}

/** A share as a percentage rounded up to two decimals, as the summary gives it: never shown under a limit it passed. */
const above = (share) => `${(Math.ceil(share * 1e4 - 1e-9) / 100).toFixed(2)}%`

/** A limit's share as a percentage, as config.json gives it. */
const limitText = (share) => `${Math.round(share * 1e4) / 100}%`

/**
 * What a scenario's clock says when it did not hold by the clock's limits, from its verdict (summary.mjs
 * clockVerdict): by how much it passed which limit, or that it could not be judged; null when it held.
 */
export function clockProblem(scenario, verdict) {
  const name = scenario === 'steps' ? 'the steps\' clock' : 'the sustained load\'s clock'

  if (verdict?.holds === true) {
    return null
  }

  if (verdict?.holds !== false) {
    return `${name} could not be judged`
  }

  const where = verdict.brake.where === 'scenario' ? 'over the scenario' : `during ${verdict.brake.where}`
  const passed = [
    ...(verdict.jumps.holds === false ? [`the wall clock jumped ${above(verdict.jumps.share)} of the scenario's time, over the limit of ${limitText(verdict.limits.jumps)}`] : []),
    ...(verdict.brake.holds === false ? [`the kernel ran its clock ${above(verdict.brake.share)} ${verdict.brake.signed_share < 0 ? 'slower' : 'faster'} than its counter ${where}, over the limit of ${limitText(verdict.limits.brake)}`] : []),
  ]

  return `${name} passed its limit: ${passed.join(', and ')}`
}

/**
 * A scenario: its date, verdict, runs, clock, product check, the containers that stopped with the documents delivered
 * by the last moment each was seen (delivered, by name), and what the database and the queue held at its end (last:
 * their last samples).
 */
export function scenarioOf(summary, requests, last, delivered = {}) {
  return {
    date: summary.date,
    passed: summary.passed,
    reasons: summary.reasons,
    verdict: summary.steps,
    runs: summary.runs.map((run) => runOf(run, requests[run.label] ?? [])),
    // The memory and CPU over every run of the scenario together.
    containers: containersOf(summary.whole.containers.containers),
    others: summary.whole.containers.others,
    machine: { cpu_busy_average: summary.whole.containers.machine.cpu_busy_average, load_peak: summary.whole.containers.machine.load_peak },
    clock: {
      jumps: summary.clock.jumps.length,
      jumped_seconds: summary.clock.jumped_seconds,
      drift_seconds: summary.clock.drift_seconds,
      uptime_seconds: summary.clock.uptime_seconds,
      brake: brakeKept(summary.clock.brake),
      verdict: summary.clock_verdict ?? null,
    },
    check: { passed: summary.check.passed, problems: summary.check.problems, figures: summary.check.figures },
    stopped: summary.stopped.map((container) => {
      const state = summary.states.find((each) => each.name === container.name)

      return { name: container.name, exit_code: state?.exit_code ?? null, oom_killed: state?.oom_killed ?? null, delivered_by_then: delivered[container.name] ?? null }
    }),
    end: {
      delivered: last.database.delivered ?? null,
      delivery_pending: last.database.delivery_pending ?? null,
      delivery_failed: last.database.delivery_failed ?? null,
      waiting: last.database.waiting ?? null,
      outbox: last.database.outbox ?? null,
      failed_jobs: last.database.failed_jobs ?? null,
      queue: last.queue.ready === undefined ? null : last.queue.ready + last.queue.delayed + last.queue.reserved,
    },
  }
}

/** The config's figures the document gives: the objectives, the mix, the chain's limit, and the scenarios' rates. */
function configOf(config) {
  const counts = config.mix.pattern.reduce((all, operation) => ({ ...all, [operation]: (all[operation] ?? 0) + 1 }), {})

  return {
    objectives: { availability: config.objectives.availability.share, latency: config.objectives.latency.share, latency_milliseconds: config.objectives.latency.milliseconds, dian: config.objectives.dian.share, dian_seconds: config.objectives.dian.seconds },
    mix: { operations: config.mix.pattern.length, ...counts },
    unsent_limit: config.unsent_limit,
    chain: config.chain.share,
    steps: { seconds: config.scenarios.steps.seconds, rates: config.scenarios.steps.rates },
    sustained: { seconds: config.scenarios.sustained.seconds, rate: config.scenarios.sustained.rate },
  }
}

/**
 * The saved run, from what the files of its folder give: its name and role, run.json, its own config and the
 * repository's, the verdicts of its own summaries (null when it has none), each scenario's summary by the repository's
 * rules with its requests by run and its last database sample, the machine's profile, the limits and settings, and how
 * long the run took and what it left on disk. A run whose clock did not hold in either scenario is refused.
 */
export function savedRun({ name, role, runJson, config, ownConfig, ownVerdicts = null, scenarios, machine, limits, settings, seconds, bytes }) {
  if (!/^run-\d{3,}$/.test(name)) {
    throw new Error(`${name}: not the name of a run of load-results/ (run-<number>)`)
  }

  if (!ROLES.includes(role)) {
    throw new Error(`the role of ${name} is before or after, not ${role}`)
  }

  const clock = SCENARIOS.map((scenario) => clockProblem(scenario, scenarios[scenario].summary.clock_verdict ?? null)).filter((problem) => problem !== null)

  if (clock.length > 0) {
    throw new Error(`${name}: ${clock.join('; ')}; a run whose clock did not hold is not a measurement, and none is saved`)
  }

  return {
    about: 'A run of make load as docs/performance.md publishes it: make load-save wrote it from the run\'s folder in load-results/, by the rules of scripts/load/config.json. make load-report writes the document, its charts and the README\'s figures from it.',
    run: name,
    role,
    commit: runJson.commit ?? null,
    uncommitted_changes: runJson.uncommitted_changes ?? null,
    rules_of_the_run: sameRules(ownConfig, config),
    own_verdicts: ownVerdicts,
    seconds,
    bytes,
    machine: machineOf(machine),
    limits: limitsOf(limits),
    settings: settingsOf(settings),
    config: configOf(config),
    ...Object.fromEntries(SCENARIOS.map((scenario) => [scenario, scenarioOf(scenarios[scenario].summary, scenarios[scenario].requests, scenarios[scenario].last, scenarios[scenario].delivered)])),
  }
}

// What follows reads the run's folder and writes the saved run.

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))

/** The lines of a JSON Lines file that parse. */
function readLines(file) {
  return existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line) => {
          try {
            return line.trim() === '' ? [] : [JSON.parse(line)]
          } catch {
            return []
          }
        })
    : []
}

/** Every file under a folder. */
const filesUnder = (folder) => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(join(folder, entry.name)) : [join(folder, entry.name)]))

/** Saves the run of a folder of load-results/ in the repository; the lines to print. */
export function save(folder, root, role) {
  const name = basename(resolve(folder))
  const config = readJson(join(root, 'scripts/load/config.json'))
  const missing = SCENARIOS.filter((scenario) => !existsSync(join(folder, scenario, 'collected.json')))

  if (missing.length > 0) {
    throw new Error(`${name}: no ${missing.join(' and ')} scenario with its raw data: make load runs both`)
  }

  const scenarios = Object.fromEntries(
    SCENARIOS.map((scenario) => {
      const at = join(folder, scenario)
      const { summary } = summarize(at, config, true)
      const requests = Object.fromEntries(summary.runs.map((run) => [run.label, readLines(join(at, run.label, 'requests.ndjson'))]))

      const database = readLines(join(at, 'database.ndjson')).sort((a, b) => a.up - b.up)
      const queue = readLines(join(at, 'queue.ndjson')).sort((a, b) => a.up - b.up)
      // The documents delivered by the last moment a stopped container was seen: the last database sample by then.
      const delivered = Object.fromEntries(summary.stopped.map((container) => [container.name, database.filter((sample) => sample.up <= container.last_seen).at(-1)?.delivered ?? null]))

      return [scenario, { summary, requests, last: { database: database.at(-1) ?? {}, queue: queue.at(-1) ?? {} }, delivered }]
    }),
  )
  const files = filesUnder(folder)
  const started = statSync(join(folder, 'run.json')).mtimeMs
  const ended = Math.max(...files.map((file) => statSync(file).mtimeMs))
  // The verdicts the run's own summaries gave when it ran, by its own config.json.
  const own = SCENARIOS.map((scenario) => join(folder, scenario, 'summary.json'))
  const ownVerdicts = own.every((file) => existsSync(file)) ? Object.fromEntries(SCENARIOS.map((scenario, index) => [scenario, readJson(own[index]).passed])) : null
  const saved = savedRun({
    name,
    role,
    runJson: readJson(join(folder, 'run.json')),
    config,
    ownConfig: readJson(join(folder, 'config.json')),
    ownVerdicts,
    scenarios,
    machine: readJson(join(folder, 'steps', 'machine.json')),
    limits: readJson(join(folder, 'steps', 'limits.json')),
    settings: readJson(join(folder, 'steps', 'settings.json')),
    seconds: Math.round((ended - started) / 1000),
    bytes: files.reduce((sum, file) => sum + statSync(file).size, 0),
  })
  const output = join(root, RUNS, `${name}.json`)
  mkdirSync(join(root, RUNS), { recursive: true })
  writeFileSync(output, `${JSON.stringify(saved, rounded, 2)}\n`)

  return [
    `load-save: ${name} saved as ${role} to ${RUNS}/${name}.json: commit ${saved.commit?.slice(0, 7) ?? 'unknown'}, ${saved.uncommitted_changes ?? 'unknown'} uncommitted changes, ${saved.rules_of_the_run ? 'summarized at the run by the same rules' : 'summarized again from its raw data by the rules of scripts/load/config.json'}`,
    ...SCENARIOS.map((scenario) => `load-save: ${scenario}: ${saved[scenario].passed ? 'passed' : `FAILED: ${saved[scenario].reasons.join('; ')}`}`),
    'load-save: make load-report writes docs/performance.md, its charts and the README\'s figures from the saved runs.',
  ]
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [folder, root, role] = process.argv.slice(2)

  try {
    if (!folder || !root || !role) {
      throw new Error('usage: node load/save.mjs <run folder> <repository> <before|after>')
    }

    save(folder, root, role).forEach((line) => console.log(line))
  } catch (error) {
    console.error(`load-save: ${error.message}`)
    process.exitCode = 2
  }
}
