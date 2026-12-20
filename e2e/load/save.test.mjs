// The saved runs of the load test (save.mjs) on figures written here: what a saved run keeps of the machine, the
// limits and the backend's settings, the response times it keeps, the rules it is judged by, its clock, its name and
// role, that it keeps nothing raw and no name of another container, and that it refuses a run whose clock did not
// hold or whose folder lacks a scenario's raw data. make test-tools runs it.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { RULES, RUNS, latencyOf, limitsOf, machineOf, sameRules, save, savedRun, settingsOf } from './save.mjs'

const MACHINE = {
  processor: { model: 'A processor', count: 24 },
  memory: 25197453312,
  swap: 8589934592,
  disk: { repository: { size: 1000, used: 400, available: 600 }, docker: { size: 2000, used: 500, available: 1500 } },
  system: { name: 'Ubuntu 24.04.4 LTS', kernel: '6.6.87.1', windows: 'WSL 2', clock_source: 'tsc' },
  docker: { engine: '29.1.3', compose: '2.40.3', cgroup_version: '2', cgroup_driver: 'systemd' },
  other_containers: { count: 5, memory: 128454656 },
}

const SETTINGS = {
  image_target: 'development',
  php: { version: '8.5.12', thread_safe: true, ini: { 'opcache.enable': '1', 'opcache.jit': 'disable', display_errors: '1' }, xdebug: false, pcov: false },
  server: 'FrankenPHP v1.13.5 PHP 8.5.12 Caddy v2.11.9 h1:aHashOfTheModule=',
  laravel: {
    environment: { application_name: 'dian-einvoice', laravel_version: '13.46.0', environment: 'local', debug_mode: true, url: 'localhost:8601', timezone: 'UTC' },
    cache: { config: false, events: false, routes: false, views: false },
    drivers: { queue: 'redis', cache: 'redis' },
    storage: { '/app/public/storage': false },
  },
}

const CONFIG = {
  objectives: { availability: { share: 0.999 }, latency: { share: 0.99, milliseconds: 1000 }, dian: { share: 0.99, seconds: 300 } },
  unsent_limit: 0.001,
  client_error_limit: 0.001,
  chain: { share: 0.9 },
  clock: { jumps: 0.025, brake: 0.025 },
  mix: { pattern: ['issue', 'read', 'read', 'pay'] },
  scenarios: { steps: { seconds: 60, rates: [4, 8] }, sustained: { seconds: 300, rate: 4 } },
}

/** A run of k6 as summary.mjs gives it, with what the saved run must not keep. */
const run = (label) => ({
  label,
  rate: 4,
  seconds: 60,
  window: { from: '2026-12-20T16:00:00.000Z', to: '2026-12-20T16:01:00.000Z', uptime_from: 1, uptime_to: 61 },
  k6: { label: 'steps-1', rate: 4, seconds: 60, iterations: 240, unsent: 0, requests: 300, vus_max: 12, duration_ms: 60100 },
  unsent: { arrivals: 240, unsent: 0, share: 0, holds: true },
  client_errors: { count: 0, holds: true },
  requests: { kinds: { read: { sent: 300, answered: 300, failed: {}, p50: 20, p95: 25, p99: 28, max: 40 } }, total: { sent: 300, answered: 300, no_response: 0, server_errors: 0, client_errors: 0, too_many_requests: 0, within_latency: 300 }, sent_per_second: 5, answered_per_second: 5 },
  objectives: { availability: { share: 1, holds: true }, latency: { share: 1, holds: true }, dian: { documents: 60, answered: 60, not_answered: 0, unknown: 0, within: 60, share: 1, share_at_most: 1, holds: true, p50: 1, p95: 2, p99: 2, max: 3, error_seconds: 1, discounted: 0 }, dian_signal: { waiting: 2, oldest_waiting_seconds: 1, answered: 58, rate: 1, estimate_seconds: 2, holds: true } },
  measured: true,
  breaks: [],
  unknown: [],
  chain: { issued: 60, accepted: 58, share: 58 / 60, waiting: 2, keeps_up: true },
  stopped: [],
  containers: {
    containers: {
      'api-1': { memory_peak: 300, memory_limit: 512, anon_peak: 200, limit_hits: 0, cpu_average: 50, cpu_peak: 80, oom_kills: 0, working_set_peak: 290, pids_peak: 30 },
      'e2e-1': { memory_peak: 90, memory_limit: 1024, anon_peak: 60, limit_hits: 0, cpu_average: 5, cpu_peak: 9, oom_kills: 0 },
      'k6-1': { memory_peak: 100, memory_limit: 2048, anon_peak: 80, limit_hits: 0, cpu_average: 10, cpu_peak: 20, oom_kills: 0 },
    },
    others: { count: 5, memory_peak: 128454656, cpu_average: 0.24 },
    machine: { cpu_busy_average: 0.1, cpu_busy_peak: 0.2, memory_available_low_kb: 1000, load_peak: 2 },
  },
  queue: { depth_peak: 6, ready_peak: 4, delayed_peak: 0, reserved_peak: 2, oldest_peak_seconds: 1, memory_peak: 1000 },
  database: { accepted_per_second: 0.97, waiting_peak: 3, deadlocks: 0, lock_waits: 2, lock_timeouts: 0, connections_peak: 12, delivered_per_second: 0.95, delivery_pending_peak: 2, queries_per_second: 900 },
  wall_clock_error_seconds: 0,
})

/** The kernel's brake over a scenario as summary.mjs gives it: read in every sample, a quarter of a millionth. */
const BRAKE = { read: true, readings: 400, share: 2.5e-7, signed_share: -2.5e-7, peak: -3e-7, tick_low: 10000, tick_high: 10000, frequency_ppm_low: -4.4, frequency_ppm_high: 7.2 }

/** The clock's verdict as summary.mjs gives it, held by default: one jump of 0.4 s in 400 s, a tiny brake. */
const VERDICT = { limits: { jumps: 0.025, brake: 0.025 }, seconds: 400, jumps: { count: 1, seconds: 0.4, share: 0.001, holds: true }, brake: { read: true, share: 3e-7, signed_share: -3e-7, where: 'step-01', holds: true }, holds: true }

/** The verdict of a clock that jumped 5.65 % of the scenario's time, with a brake not read, as on a run before the rule. */
const JUMPED = { limits: { jumps: 0.025, brake: 0.025 }, seconds: 800, jumps: { count: 15, seconds: 45.2, share: 0.0565, holds: false }, brake: { read: false, share: null, signed_share: null, where: null, holds: null }, holds: false }

/** The verdict of a clock the kernel braked 4.75 % during the second step, with no jump. */
const BRAKED = { limits: { jumps: 0.025, brake: 0.025 }, seconds: 800, jumps: { count: 0, seconds: 0, share: 0, holds: true }, brake: { read: true, share: 0.0475, signed_share: -0.0475, where: 'step-02', holds: false }, holds: false }

/** A scenario's summary as summary.mjs gives it. */
const summary = (labels, verdict = VERDICT) => ({
  date: '2026-12-20T16:00:00.000Z',
  passed: true,
  reasons: [],
  steps: null,
  runs: labels.map(run),
  whole: run('whole'),
  clock: { jumps: [{ before: 1, after: 2, seconds: 0.4 }], jumped_seconds: 0.4, drift_seconds: 0.41, uptime_seconds: 400, brake: BRAKE },
  clock_verdict: verdict,
  check: { passed: true, problems: [], figures: { invoices_issued: 60, invoices_accepted: 60 } },
  stopped: [{ name: 'mail-1', last_seen: 300, why: 'mail-1 stopped: the kernel killed it for memory (exit code 137)' }],
  states: [{ name: 'mail-1', status: 'exited', exit_code: 137, oom_killed: true, restarts: 0 }],
})

const requests = [
  { kind: 'read', t: 1, ms: 20, s: 200 },
  { kind: 'read', t: 2, ms: 30, s: 200 },
  { kind: 'read', t: 3, ms: 10000, s: 0, e: 1050 },
  { kind: 'create', t: 4, ms: 50, s: 500 },
]

/** The two scenarios of a saved run, each with its clock's verdict: held, unless given. */
const scenarios = ({ steps = VERDICT, sustained = VERDICT } = {}) => ({
  steps: { summary: summary(['step-01', 'step-02'], steps), requests: { 'step-01': requests, 'step-02': requests }, last: { database: { delivered: 900, delivery_pending: 0, delivery_failed: 0, waiting: 0, outbox: 0, failed_jobs: 0 }, queue: { ready: 0, delayed: 0, reserved: 0 } } },
  sustained: { summary: summary(['run'], sustained), requests: { run: requests }, last: { database: { delivered: 1248, delivery_pending: 2, delivery_failed: 0, waiting: 0, outbox: 2, failed_jobs: 0 }, queue: { ready: 400, delayed: 13, reserved: 1 } }, delivered: { 'mail-1': 830 } },
})

/** A saved run with the figures above. */
const saved = (overrides = {}) =>
  savedRun({
    name: 'run-104',
    role: 'after',
    runJson: { commit: 'e4adbad1951ec0145e64b697c81f9bced623d112', uncommitted_changes: 0 },
    config: CONFIG,
    ownConfig: CONFIG,
    ownVerdicts: { steps: true, sustained: true },
    scenarios: scenarios(),
    machine: MACHINE,
    limits: [{ name: 'api-1', memory_limit: 536870912, nano_cpus: 0, cpu_quota: 0, cpu_period: 0 }],
    settings: SETTINGS,
    seconds: 1200,
    bytes: 4_000_000,
    ...overrides,
  })

describe('a saved run', () => {
  it('keeps of the machine only its profile: the processor, the memory and the swap, the disk Docker uses, the system with its clock source, and Docker', () => {
    const { swap, ...older } = { ...MACHINE, system: { name: 'Ubuntu 24.04.4 LTS', kernel: '6.6.87.1', windows: 'WSL 2' } }

    assert.deepEqual(machineOf(MACHINE), {
      processor: { model: 'A processor', count: 24 },
      memory_bytes: 25197453312,
      swap_bytes: 8589934592,
      disk: { size_bytes: 2000, available_bytes: 1500 },
      system: { name: 'Ubuntu 24.04.4 LTS', kernel: '6.6.87.1', subsystem: 'WSL 2', clock_source: 'tsc' },
      docker: { engine: '29.1.3', compose: '2.40.3', cgroup_version: '2', cgroup_driver: 'systemd' },
    })
    // A profile from before the swap and the clock source were read says neither.
    assert.equal(swap, 8589934592)
    assert.equal(machineOf(older).swap_bytes, null)
    assert.equal(machineOf(older).system.clock_source, null)
  })

  it('keeps the limits of the load\'s containers: their memory, and their processors only when one is set', () => {
    assert.deepEqual(limitsOf([
      { name: 'api-1', memory_limit: 536870912, nano_cpus: 0, cpu_quota: 0, cpu_period: 0 },
      { name: 'db-1', memory_limit: 1073741824, nano_cpus: 2e9, cpu_quota: 0, cpu_period: 0 },
      { name: 'k6-1', memory_limit: 2147483648, nano_cpus: 0, cpu_quota: 150000, cpu_period: 100000 },
    ]), {
      'api-1': { memory_bytes: 536870912, processors: null },
      'db-1': { memory_bytes: 1073741824, processors: 2 },
      'k6-1': { memory_bytes: 2147483648, processors: 1.5 },
    })
  })

  it('keeps of the backend\'s settings what bears on the measure, and no address, path or hash', () => {
    const kept = settingsOf(SETTINGS)

    assert.deepEqual(kept, { image_target: 'development', php: '8.5.12', opcache: true, jit: 'disable', server: 'FrankenPHP v1.13.5', laravel: '13.46.0', environment: 'local', debug_mode: true, cached: { config: false, events: false, routes: false, views: false }, queue: 'redis' })
    assert.doesNotMatch(JSON.stringify(kept), /localhost|\/app\/|h1:|dian-einvoice/)
  })

  it('keeps the response times of the requests a run answered, by the summary\'s nearest rank, without those with no response', () => {
    assert.deepEqual(latencyOf(requests), { p50: 30, p95: 50, p99: 50, max: 50 })
    assert.deepEqual(latencyOf([]), { p50: null, p95: null, p99: null, max: null })
  })

  it('says whether the run\'s own config judged it by the rules of the repository\'s, the clock\'s limits among them', () => {
    const { chain, ...older } = CONFIG
    const { clock, ...unclocked } = CONFIG

    assert.equal(chain.share, 0.9)
    assert.deepEqual(RULES, ['objectives', 'unsent_limit', 'client_error_limit', 'chain', 'clock'])
    assert.equal(sameRules(CONFIG, { ...CONFIG, scenarios: {} }), true)
    assert.equal(sameRules(CONFIG, older), false)
    assert.equal(sameRules(CONFIG, { ...CONFIG, unsent_limit: 0.01 }), false)
    assert.equal(sameRules(CONFIG, unclocked), false)
    assert.equal(sameRules(CONFIG, { ...CONFIG, clock: { ...clock, brake: 0.05 } }), false)
    assert.equal(saved().rules_of_the_run, true)
    assert.equal(saved({ ownConfig: older }).rules_of_the_run, false)
  })

  it('says the verdicts the run\'s own summaries gave, beside those of the repository\'s rules, or that it had none', () => {
    assert.deepEqual(saved().own_verdicts, { steps: true, sustained: true })
    assert.deepEqual(saved({ ownVerdicts: { steps: true, sustained: false } }).own_verdicts, { steps: true, sustained: false })
    assert.equal(saved({ ownVerdicts: null }).own_verdicts, null)
  })

  it('keeps each scenario\'s clock: the wall clock\'s jumps, the kernel\'s brake and the verdict of the clock\'s limits', () => {
    assert.deepEqual(saved().steps.clock, {
      jumps: 1,
      jumped_seconds: 0.4,
      drift_seconds: 0.41,
      uptime_seconds: 400,
      brake: { read: true, share: 2.5e-7, signed_share: -2.5e-7, tick_low: 10000, tick_high: 10000, frequency_ppm_low: -4.4, frequency_ppm_high: 7.2 },
      verdict: VERDICT,
    })
  })

  it('refuses a run whose clock passed a limit in either scenario, and says by how much', () => {
    assert.throws(() => saved({ scenarios: scenarios({ steps: JUMPED }) }), /^Error: run-104: the steps' clock passed its limit: the wall clock jumped 5\.65% of the scenario's time, over the limit of 2\.5%; a run whose clock did not hold is not a measurement, and none is saved$/)
    assert.throws(() => saved({ scenarios: scenarios({ sustained: BRAKED }) }), /^Error: run-104: the sustained load's clock passed its limit: the kernel ran its clock 4\.75% slower than its counter during step-02, over the limit of 2\.5%; a run whose clock did not hold/)
    assert.doesNotThrow(() => saved())
  })

  it('refuses a run whose clock could not be judged, with no limit or no sample of it', () => {
    assert.throws(() => saved({ scenarios: scenarios({ steps: { ...VERDICT, holds: null } }) }), /run-104: the steps' clock could not be judged; a run whose clock did not hold is not a measurement/)
    assert.throws(() => saved({ scenarios: scenarios({ sustained: null }) }), /run-104: the sustained load's clock could not be judged/)
  })

  it('refuses a run folder without the raw data of both scenarios, which make load runs, and writes nothing', () => {
    const root = mkdtempSync(join(tmpdir(), 'save-'))
    const folder = join(root, 'load-results', 'run-104')
    mkdirSync(join(root, 'scripts', 'load'), { recursive: true })
    writeFileSync(join(root, 'scripts', 'load', 'config.json'), JSON.stringify(CONFIG))
    mkdirSync(join(folder, 'steps'), { recursive: true })
    mkdirSync(join(folder, 'sustained'))

    assert.throws(() => save(folder, root, 'after'), /^Error: run-104: no steps and sustained scenario with its raw data: make load runs both$/)
    writeFileSync(join(folder, 'steps', 'collected.json'), '{}')
    assert.throws(() => save(folder, root, 'after'), /^Error: run-104: no sustained scenario with its raw data: make load runs both$/)
    assert.equal(existsSync(join(root, RUNS)), false)
  })

  it('is named after its folder of load-results/, run-<number>, and is the measure before a change or one after it', () => {
    assert.equal(saved().run, 'run-104')
    assert.equal(saved({ role: 'before' }).role, 'before')
    assert.throws(() => saved({ name: 'smoke' }), /not the name of a run/)
    assert.throws(() => saved({ role: 'latest' }), /before or after/)
  })

  it('keeps no request, no sample and no window, and of the other containers only their count, memory and CPU', () => {
    const text = JSON.stringify(saved())
    const step = saved().steps.runs[0]

    assert.doesNotMatch(text, /"window"|"t":|"up":|"ms":|"requests":\[/)
    assert.deepEqual(Object.keys(step.others).sort(), ['count', 'cpu_average', 'memory_peak'])
    assert.deepEqual(Object.keys(step.containers), ['api-1', 'k6-1'])
    assert.deepEqual(Object.keys(saved().steps.containers), ['api-1', 'k6-1'])
  })

  it('keeps each step\'s figures for the tables and the charts, the product check, the containers that stopped and what was left at the end', () => {
    const run = saved()
    const step = run.steps.runs[1]

    assert.equal(step.label, 'step-02')
    assert.deepEqual(step.k6, { arrivals: 240, iterations: 240, unsent: 0, vus_max: 12 })
    assert.equal(step.requests.per_second, 5)
    assert.deepEqual(step.latency_ms, { p50: 30, p95: 50, p99: 50, max: 50 })
    assert.deepEqual(step.chain, { issued: 60, accepted: 58, share: 58 / 60, waiting: 2, keeps_up: true })
    assert.equal(step.dian.p99, 2)
    assert.equal(step.dian.holds, true)
    assert.deepEqual(step.dian_signal, { waiting: 2, oldest_waiting_seconds: 1, rate: 1, estimate_seconds: 2, holds: true })
    assert.equal(step.queue.depth_peak, 6)
    assert.deepEqual(run.sustained.stopped, [{ name: 'mail-1', exit_code: 137, oom_killed: true, delivered_by_then: 830 }])
    assert.equal(run.steps.stopped[0].delivered_by_then, null)
    assert.deepEqual(run.sustained.end, { delivered: 1248, delivery_pending: 2, delivery_failed: 0, waiting: 0, outbox: 2, failed_jobs: 0, queue: 414 })
    assert.equal(run.steps.end.queue, 0)
    assert.deepEqual(run.steps.others, { count: 5, memory_peak: 128454656, cpu_average: 0.24 })
    assert.equal(run.steps.clock.jumps, 1)
    assert.deepEqual(run.config.mix, { operations: 4, issue: 1, read: 2, pay: 1 })
    assert.equal(run.config.chain, 0.9)
  })
})
