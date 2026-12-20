// docs/performance.md's script (report.mjs) on saved runs written here: the marks of its blocks, the figures written
// by hand outside them, each language's notation, the runs it reads, what the text written by hand says of them, and
// the check of make docs-check, which fails when a block, the README's sentence or a chart is not what it writes.
// make test-tools runs it.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { ASSETS, BLOCKS, DOCUMENTS, README_BLOCK, READMES, RUNS, between, blockIn, blocksOf, chosen, figure, marksOf, percent, premises, readmeOf, run, strayFigures } from './report.mjs'

const MIB = 2 ** 20

/** A container's figures in a window: its highest memory against its limit, in MiB, and its CPU, in percent of one processor. */
const container = (peak, limit, cpu) => ({ memory_peak: peak * MIB, memory_limit: limit * MIB, anon_peak: null, limit_hits: 0, cpu_average: cpu, cpu_peak: cpu + 10, oom_kills: 0 })

/** The stack's containers and k6, the load's own. */
const CONTAINERS = { 'api-1': container(300, 512, 50), 'db-1': container(800, 1024, 30), 'k6-1': container(100, 2048, 20), 'mail-1': container(200, 384, 5), 'worker-1': container(150, 256, 40), 'worker-2': container(150, 256, 40) }

/** The limits of the stack's containers: k6 has none. */
const LIMITS = Object.fromEntries(Object.entries(CONTAINERS).filter(([name]) => name !== 'k6-1').map(([name, figures]) => [name, { memory_bytes: figures.memory_limit, processors: null }]))

/** A run of k6, a step or a sustained load, as save.mjs keeps it: what it broke, and its chain. */
function step(label, rate, { breaks = [], accepted = null, latency = 1, failed500 = 0, signal = true, deadlocks = 0 } = {}) {
  const issued = rate * 15
  const done = accepted ?? issued
  const sent = rate * 75
  const kind = (share) => ({ sent: Math.round(sent * share), failed: {}, p50: 20, p95: 30, p99: 40 })

  return {
    label,
    rate,
    seconds: 60,
    k6: { arrivals: rate * 60, iterations: rate * 60, unsent: 0, vus_max: 10 },
    requests: { sent, per_second: sent / 60, server_errors: failed500, no_response: 0, client_errors: 0, within_latency: Math.floor(sent * latency) },
    kinds: { create: { ...kind(0.2), failed: failed500 > 0 ? { 500: failed500 } : {} }, issue: kind(0.2), read: kind(0.4), list: kind(0.12), payment: kind(0.08) },
    latency_ms: { p50: 20, p95: 40, p99: 60, max: 90 },
    availability: 1 - failed500 / sent,
    latency,
    dian: { documents: issued, answered: issued, within: issued, unknown: 0, share: 1, holds: true, p50: 1, p95: 2, p99: 2, max: 3, error_seconds: 1, discounted: 0 },
    dian_signal: { waiting: issued - done, oldest_waiting_seconds: 2, rate: done / 60, estimate_seconds: signal ? 20 : 600, holds: signal },
    chain: { issued, accepted: done, share: done / issued, waiting: issued - done, keeps_up: done / issued >= 0.9 },
    queue: { depth_peak: issued - done + 6, oldest_peak_seconds: 1 },
    database: { accepted_per_second: done / 60, waiting_peak: 3, deadlocks, lock_waits: 0, lock_timeouts: 0, connections_peak: 12, delivered_per_second: done / 60, delivery_pending_peak: 2 },
    containers: CONTAINERS,
    others: { count: 0, memory_peak: 0, cpu_average: 0 },
    machine: { cpu_busy_average: 0.1, load_peak: 2 },
    breaks,
    unknown: [],
    measured: true,
    wall_clock_error_seconds: 0,
  }
}

/** A scenario's clock as save.mjs keeps it: no jump, a tiny brake, held unless told otherwise. */
const clock = (holds) => ({
  jumps: 0,
  jumped_seconds: 0,
  drift_seconds: 0.001,
  uptime_seconds: 800,
  brake: { read: true, share: 2e-7, signed_share: -2e-7, tick_low: 10000, tick_high: 10000, frequency_ppm_low: -1, frequency_ppm_high: 1 },
  verdict: { limits: { jumps: 0.025, brake: 0.025 }, seconds: 800, jumps: { count: 0, seconds: 0, share: 0, holds: true }, brake: { read: true, share: 2e-7, signed_share: -2e-7, where: 'step-01', holds: true }, holds },
})

const END = { delivered: 1251, delivery_pending: 0, delivery_failed: 0, waiting: 0, outbox: 0, failed_jobs: 0, queue: 0 }

/** A scenario of a saved run. */
const scenario = (runs, { date, verdict = null, passed = true, check = true, stopped = [], end = END, clockHolds = true }) => ({
  date,
  passed,
  reasons: [],
  verdict,
  runs,
  containers: CONTAINERS,
  others: { count: 0, memory_peak: 0, cpu_average: 0 },
  machine: { cpu_busy_average: 0.2, load_peak: 4 },
  clock: clock(clockHolds),
  check: { passed: check, problems: [], figures: { invoices_issued: 1251, invoices_accepted: check ? 1251 : 1248, drafts: 0, payments_recorded: 480, resubmissions: 0 } },
  stopped,
  end,
})

/** The steps' verdict: every objective held up to 16 a second; the chain fell behind there, before 32 broke one. */
const VERDICT = { first_holds: true, last_holding: 'step-03', breaking: 'step-04', breaks: ['dian'], stopped: null, unknown: [], not_measured: null, keeping_up: 'step-02', falling_behind: 'step-03', steady: 'step-02', sustained_rate: { by_rule: 8, configured: 8 } }

/** A run after the fixes: its steps break the DIAN objective at 32 by the estimate at the step's end. */
const after = (name, date) =>
  saved(name, 'after', {
    steps: scenario([step('step-01', 4), step('step-02', 8), step('step-03', 16, { accepted: 150 }), step('step-04', 32, { accepted: 100, breaks: ['dian'], signal: false })], { date, verdict: VERDICT }),
    sustained: scenario([step('run', 8)], { date }),
  })

/** The run before the fixes: drafts that got 500 break availability at 32, and the local mailbox is killed. */
const before = () =>
  saved('run-016', 'before', {
    commit: 'a5c06ce6a5c06ce6a5c06ce6a5c06ce6a5c06ce6',
    steps: scenario([step('step-01', 4), step('step-02', 8), step('step-03', 16, { accepted: 150 }), step('step-04', 32, { breaks: ['availability'], failed500: 300, deadlocks: 40 })], { date: '2026-12-16T15:00:00.000Z', verdict: { ...VERDICT, breaks: ['availability'] } }),
    sustained: scenario([step('run', 8)], {
      date: '2026-12-16T15:20:00.000Z',
      passed: false,
      check: false,
      stopped: [{ name: 'mail-1', exit_code: 137, oom_killed: true, delivered_by_then: 829 }],
      end: { delivered: 830, delivery_pending: 420, delivery_failed: 0, waiting: 0, outbox: 2, failed_jobs: 0, queue: 414 },
    }),
  })

/** A saved run as save.mjs writes it. */
function saved(name, role, { steps, sustained, commit = '5e97417776b5b422272123e0f99b6196e7c220f3' }) {
  return {
    about: 'A saved run written for the tests.',
    run: name,
    role,
    commit,
    uncommitted_changes: 0,
    rules_of_the_run: role === 'after',
    own_verdicts: { steps: true, sustained: role === 'after' },
    seconds: 1180,
    bytes: 8800000,
    machine: {
      processor: { model: 'A processor', count: 24 },
      memory_bytes: 25197453312,
      swap_bytes: role === 'after' ? 8589934592 : null,
      disk: { size_bytes: 1081101176832, available_bytes: 756515786752 },
      system: { name: 'Ubuntu 24.04.4 LTS', kernel: '6.6.87.1', subsystem: 'WSL 2', clock_source: role === 'after' ? 'tsc' : null },
      docker: { engine: '29.1.3', compose: '2.40.3', cgroup_version: '2', cgroup_driver: 'systemd' },
    },
    limits: LIMITS,
    settings: { image_target: 'development', php: '8.5.12', opcache: true, jit: 'disable', server: 'FrankenPHP v1.13.5', laravel: '13.46.0', environment: 'local', debug_mode: true, cached: { config: false }, queue: 'redis' },
    config: { objectives: { availability: 0.999, latency: 0.99, latency_milliseconds: 1000, dian: 0.99, dian_seconds: 300 }, mix: { operations: 20, issue: 5, read: 10, list: 3, pay: 2 }, unsent_limit: 0.001, chain: 0.9, steps: { seconds: 60, rates: [4, 8, 16, 32] }, sustained: { seconds: 300, rate: 8 } },
    steps,
    sustained,
  }
}

/** The three runs the document reads: the one before, and two after, given out of their order by date; each call's own. */
const RUNS_SAVED = () => structuredClone([after('run-029', '2026-12-20T20:16:00.000Z'), before(), after('run-028', '2026-12-20T19:56:00.000Z')])

/** A document with every block's marks, in order, and text written by hand around them. */
const DOCUMENT = (language) =>
  [
    '# Performance',
    '',
    language === 'en' ? '**English** · [Español](es/performance.md)' : '[English](../performance.md) · **Español**',
    '',
    'Text written by hand.',
    '',
    ...BLOCKS.flatMap((name) => [marksOf(name).start, marksOf(name).end, '']),
  ].join('\n')

/** A README with the marks of the load test's sentence. */
const README = () => ['# dian-einvoice', '', 'Text written by hand.', '', marksOf(README_BLOCK).start, marksOf(README_BLOCK).end, ''].join('\n')

/** A repository with the saved runs, both documents, both READMEs and the folders of the charts. */
function repository(runs = RUNS_SAVED()) {
  const root = mkdtempSync(join(tmpdir(), 'report-'))
  const write = (path, text) => {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
  }

  runs.forEach((each) => write(`${RUNS}/${each.run}.json`, `${JSON.stringify(each, null, 2)}\n`))
  write(DOCUMENTS.en, DOCUMENT('en'))
  write(DOCUMENTS.es, DOCUMENT('es'))
  write(READMES.en, README())
  write(READMES.es, README())
  Object.values(ASSETS).forEach((folder) => mkdirSync(join(root, folder), { recursive: true }))

  return root
}

/** Changes a file of a repository, and gives back a function that puts it back. */
function changed(root, path, change) {
  const text = readFileSync(join(root, path), 'utf8')
  const other = change(text)

  assert.notEqual(other, text, `${path} did not change`)
  writeFileSync(join(root, path), other)

  return () => writeFileSync(join(root, path), text)
}

describe('the blocks of the document', () => {
  it('write a block between its marks and find it there, only when the text holds each mark once and in order', () => {
    const { start, end } = marksOf('steps')
    const text = `before\n${start}\nold\n${end}\nafter\n`
    const written = between(text, 'steps', 'new block')

    assert.equal(written, `before\n${start}\n\nnew block\n\n${end}\nafter\n`)
    assert.equal(blockIn(written, 'steps'), 'new block')
    assert.equal(between('no marks', 'steps', 'x'), null)
    assert.equal(between(`${start}\n${end}\n${start}\n${end}`, 'steps', 'x'), null)
    assert.equal(between(`${end}\n${start}`, 'steps', 'x'), null)
    assert.equal(blockIn(text, 'chain'), null)
  })

  it('find the figures written by hand, and none in a block, a comment, code, a link\'s target or the language line', () => {
    const { start, end } = marksOf('steps')
    const text = ['**English** · [Español](es/performance.md)', '', `${start}`, 'At 16 a second, 99.9 %.', `${end}`, '<!-- 25 -->', '`make load-scenario SCENARIO=steps` and [the steps](#steps-1), k6, p99 and 5xx.', '```sh', 'make load # 20 minutes', '```', 'It took 20 minutes in run-028, at 1,250 requests.'].join('\n')

    assert.deepEqual(strayFigures(text), ['20', '028', '1,250'])
    assert.deepEqual(strayFigures(text.split('\n').slice(0, -1).join('\n')), [])
  })

  it('write each figure in its language\'s notation, a share rounded down so that it is never more than was measured', () => {
    assert.equal(figure(1234.5, 'en', 1), '1,234.5')
    assert.equal(figure(1234.5, 'es', 1), '1.234,5')
    assert.equal(figure(2.5, 'en', 2), '2.5')
    assert.equal(figure(7680, 'es'), '7.680')
    assert.equal(percent(0.99995, 'en'), '99.99 %')
    assert.equal(percent(0.97335, 'es'), '97,33 %')
    assert.equal(percent(1, 'en'), '100 %')
  })

  it('give a measured value as a value, and a bound rounded up, so that no sentence claims less than was measured', () => {
    const runs = chosen(RUNS_SAVED())
    runs.main.sustained.runs[0].latency_ms.p99 = 48.0194
    runs.main.steps.runs[3].latency_ms.p99 = 529.74
    runs.before.sustained.runs[0].dian.error_seconds = 1.4125
    runs.before.sustained.others = { count: 5, memory_peak: 134397952, cpu_average: 0.19 }
    const [en, es] = [blocksOf(runs, 'en'), blocksOf(runs, 'es')]

    // A percentile is a value: rounded to the nearest, never put as a bound.
    assert.match(readmeOf(runs, 'en'), /none failed; the p99 of their response times was 48 ms, and 99 % of the documents/)
    assert.match(readmeOf(runs, 'es'), /ninguna falló; el p99 de su tiempo de respuesta fue de 48 ms, y el 99 % de los documentos/)
    assert.match(en.api, /against the objective's 99 %, and the p99 of their response times was 530 ms\./)
    assert.match(es.api, /frente al 99 % del objetivo, y el p99 de su tiempo de respuesta fue de 530 ms\./)
    assert.doesNotMatch(`${readmeOf(runs, 'en')} ${en.api}`, /within (48|530) ms/)
    // A bound is rounded up.
    assert.match(en.clock, /Each published time is within 1\.5 s\./)
    assert.match(es.clock, /Cada tiempo publicado tiene un margen de 1,5 s\./)
    assert.match(en.machine, /\| 5, with 129 MiB of memory at most and 0\.19 % of one processor on average \|/)
    assert.match(es.machine, /\| 5, con 129 MiB de memoria como mucho y el 0,19 % de un procesador en promedio \|/)
  })

  it('give each step\'s response times, which the latency chart draws, in a table of the steps', () => {
    const runs = chosen(RUNS_SAVED())
    runs.main.steps.runs[3].latency_ms = { p50: 41.4, p95: 380.2, p99: 529.74, max: 900 }

    assert.match(blocksOf(runs, 'en').steps, /\n\| Operations a second \| Median \| p95 \| p99 \|\n\| --- \| --- \| --- \| --- \|\n\| 4 \| 20 ms \| 40 ms \| 60 ms \|\n(\| (8|16) \| 20 ms \| 40 ms \| 60 ms \|\n){2}\| 32 \| 41 ms \| 380 ms \| 530 ms \|$/)
    assert.match(blocksOf(runs, 'es').steps, /\n\| Operaciones por segundo \| Mediana \| p95 \| p99 \|\n\| --- \| --- \| --- \| --- \|\n\| 4 \| 20 ms \| 40 ms \| 60 ms \|/)
  })
})

describe('the runs the document reads', () => {
  it('take the run before and the two after, the first after by date giving the figures and the second what repeats', () => {
    const runs = chosen(RUNS_SAVED())

    assert.deepEqual([runs.before.run, runs.main.run, runs.repeat.run, runs.problems], ['run-016', 'run-028', 'run-029', []])
    assert.match(chosen(RUNS_SAVED().slice(0, 2)).problems.join('\n'), /1 runs saved as after; the document publishes two/)
    assert.match(chosen([...RUNS_SAVED(), before()]).problems.join('\n'), /2 runs saved as before/)
  })

  it('hold what the text written by hand says of them', () => {
    assert.deepEqual(premises(chosen(RUNS_SAVED())), [])
  })

  it('say which sentence written by hand a saved run no longer bears out', () => {
    const problems = (change) => {
      const runs = chosen(RUNS_SAVED())
      change(runs)

      return premises(runs).join('\n')
    }

    // A scenario after the fixes that failed.
    assert.match(problems(({ repeat }) => (repeat.sustained.passed = false)), /run-029: a scenario failed/)
    // The chain kept up until the step that broke an objective: it did not give first.
    assert.match(
      problems(({ main }) => {
        main.steps.verdict.falling_behind = 'step-04'
        main.steps.verdict.keeping_up = 'step-03'
      }),
      /run-028: the chain does not fall behind at a step that held every objective/,
    )
    // The step that broke an objective did not break the DIAN's by its estimate, or a document of it waited too long.
    assert.match(problems(({ main }) => (main.steps.runs[3].dian_signal.holds = true)), /run-028: the step that broke an objective did not break the DIAN's by the estimate at its end/)
    assert.match(problems(({ repeat }) => (repeat.steps.runs[3].dian.within -= 1)), /run-029: .*every document of the step had its response within the objective/)
    // The defects of the run before.
    assert.match(problems(({ before }) => (before.steps.runs[3].kinds.create.failed = {})), /run-016: its steps do not break availability with drafts that got 500/)
    assert.match(problems(({ before }) => (before.sustained.stopped = [])), /run-016: the local mailbox was not killed during its sustained load/)
    // A 5xx, or a container that stopped, after the fixes.
    assert.match(problems(({ repeat }) => (repeat.sustained.runs[0].requests.server_errors = 1)), /run-029: a request got a 5xx/)
    // A clock that did not hold.
    assert.match(problems(({ before }) => (before.steps.clock.verdict.holds = false)), /run-016: its clock did not hold in the steps/)
    // A sustained load that did not run at the rate the rule gives, in either run after.
    assert.match(problems(({ main }) => (main.steps.verdict.sustained_rate.by_rule = 16)), /run-028: the rate its steps give by the rule is not the rate its sustained load ran at/)
    assert.match(problems(({ repeat }) => (repeat.steps.verdict.sustained_rate.by_rule = null)), /run-029: the rate its steps give by the rule is not the rate its sustained load ran at/)
    // A queue that did not grow once the chain fell behind, in either run after.
    assert.match(problems(({ repeat }) => (repeat.steps.runs[3].queue.depth_peak = 1)), /run-029: the queue's peak did not grow at every step once the chain fell behind/)
    // The single queue: what the run before left when its load ended, and what the runs after finished.
    assert.match(problems(({ before }) => (before.sustained.end = { ...before.sustained.end, queue: 0 })), /run-016: its sustained load did not leave jobs in the queue, documents waiting for their delivery and the chain unfinished/)
    assert.match(problems(({ main }) => (main.sustained.end = { ...main.sustained.end, delivery_pending: 3 })), /run-028: the chain or the delivery had not finished when its sustained load ended/)
  })
})

describe('the check of make docs-check', () => {
  it('passes on what make load-report writes, and fails when a figure of the document or the README, or a byte of a chart, is changed by hand', () => {
    const root = repository()
    const written = run(root, 'write')

    assert.deepEqual(written.problems, [])
    assert.deepEqual(run(root, 'check').problems, [])
    assert.ok(blockIn(readFileSync(join(root, DOCUMENTS.es), 'utf8'), 'steps').includes('| 32 |'))

    const cases = [
      [DOCUMENTS.en, (text) => text.replace('| 32 |', '| 33 |'), /docs\/performance\.md: the block "steps" is not what make load-report writes/],
      [READMES.es, (text) => text.replace('600 peticiones', '601 peticiones'), /README\.es\.md: the block "load" is not what make load-report writes/],
      [`${ASSETS.en}/performance-chain.svg`, (text) => text.replace('class="s1"', 'class="s2"'), /docs\/assets\/performance-chain\.svg: not the chart make load-report draws/],
      [DOCUMENTS.es, (text) => text.replace('Text written by hand.', 'Text written by hand in 20 minutes.'), /docs\/es\/performance\.md: figures written by hand, outside the blocks make load-report writes: 20/],
    ]

    for (const [path, change, problem] of cases) {
      const back = changed(root, path, change)

      assert.match(run(root, 'check').problems.join('\n'), problem)
      back()
      assert.deepEqual(run(root, 'check').problems, [])
    }
  })

  it('writes nothing when a saved run no longer bears out the text written by hand', () => {
    const runs = RUNS_SAVED()
    runs[0].steps.passed = false
    const root = repository(runs)
    const document = readFileSync(join(root, DOCUMENTS.en), 'utf8')
    const { problems } = run(root, 'write')

    assert.match(problems.join('\n'), /run-029: a scenario failed; .* change the text written by hand in docs\/performance\.md and its pair/)
    assert.equal(readFileSync(join(root, DOCUMENTS.en), 'utf8'), document)
  })
})
