// The load test's summary (summary.mjs) on samples written here: its percentiles, the objectives of
// docs/observability.md (the same figures as config.json, read from both), the rule that k6 sends what it says (at most
// one arrival in a thousand left unsent) and that the API refused almost nothing (client errors), the clock against the
// time since the machine started, the kernel's brake on its clock, the clock's limits and its line, the time to the
// DIAN's response with the jumps of the clock discounted (and of the documents still on their way when read, which
// count as unknown until the objective's time has passed), the early signal of the DIAN objective at the end of a step,
// whether the chain kept up during a step, the containers' figures, the containers of the stack that stopped, the
// verdict of the steps with the sustained rate its rule gives, what the steps print at their end, and the exit code.
// make test-tools runs it, with the repository mounted read-only at /repo.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import {
  NOMINAL_TICK,
  brakeFigures,
  brakeOf,
  chainFigures,
  clientErrorFigures,
  clockFigures,
  clockLine,
  clockVerdict,
  containerFigures,
  dianFigures,
  dianSignal,
  distribution,
  documentsOf,
  gapsOf,
  objectiveFigures,
  percent,
  percentile,
  plan,
  queueFigures,
  databaseFigures,
  readingMoment,
  requestFigures,
  rounded,
  runVerdict,
  scenarioCode,
  scenarioReasons,
  stepCode,
  stepsLines,
  stepsVerdict,
  stoppedContainers,
  stoppedText,
  toUptime,
  unsentFigures,
  wallClockError,
} from './summary.mjs'

const REPOSITORY = process.env.REPOSITORY ?? '/repo'
const CONFIG = JSON.parse(readFileSync(join(REPOSITORY, 'scripts/load/config.json'), 'utf8'))
const OBJECTIVES = CONFIG.objectives

/** n request lines of one kind, answered in ms milliseconds with status s. */
const lines = (n, kind, ms, s = 200) => Array.from({ length: n }, (_, index) => ({ kind, t: 1_000_000 + index, ms, s }))

describe('percentiles', () => {
  it('are the nearest rank: the smallest value with at least that share of the values at or below it', () => {
    const values = Array.from({ length: 100 }, (_, index) => index + 1)

    assert.equal(percentile(values, 0.5), 50)
    assert.equal(percentile(values, 0.95), 95)
    assert.equal(percentile(values, 0.99), 99)
    assert.equal(percentile([10, 20, 30], 0.5), 20)
    assert.equal(percentile([10, 20, 30], 0.99), 30)
    assert.equal(percentile([], 0.5), null)
  })

  it('sort the values first, and give the count and the maximum', () => {
    assert.deepEqual(distribution([5, 1, 4, 2, 3]), { count: 5, p50: 3, p95: 5, p99: 5, max: 5 })
    assert.deepEqual(distribution([]), { count: 0, p50: null, p95: null, p99: null, max: null })
  })
})

describe('the requests', () => {
  it('are counted by kind, with each failure under its code and the percentiles of the answered ones only', () => {
    const figures = requestFigures([
      ...lines(97, 'read', 10),
      { kind: 'read', t: 1, ms: 2000, s: 500 },
      { kind: 'read', t: 2, ms: 10000, s: 0, e: 1050 },
      { kind: 'read', t: 3, ms: 30, s: 429 },
      ...lines(2, 'create', 40, 201),
    ], OBJECTIVES)

    assert.equal(figures.kinds.read.sent, 100)
    assert.equal(figures.kinds.read.answered, 99)
    assert.deepEqual(figures.kinds.read.failed, { 500: 1, 'no response (k6 error 1050)': 1, 429: 1 })
    assert.equal(figures.kinds.read.max, 2000)
    assert.equal(figures.kinds.read.p50, 10)
    assert.deepEqual(figures.kinds.create.failed, {})
    assert.equal(figures.total.sent, 102)
    assert.equal(figures.total.answered, 101)
    assert.equal(figures.total.server_errors, 1)
    assert.equal(figures.total.no_response, 1)
    assert.equal(figures.total.client_errors, 1)
    // Any response counts for latency, a 429 or a 500 included; only the 500 took longer than the second.
    assert.equal(figures.total.within_latency, 100)
  })
})

describe('the API objectives of docs/observability.md', () => {
  it('are the figures of config.json', () => {
    const document = readFileSync(join(REPOSITORY, 'docs/observability.md'), 'utf8')
    const availability = document.match(/\| ([\d.]+)% of API requests return no 5xx/)
    const latency = document.match(/\| (\d+)% of API requests get a response within (\d+) seconds?/)
    const dian = document.match(/\| (\d+)% of the documents issued are accepted or rejected by the DIAN within (\d+) minutes of their issue/)

    assert.ok(availability && latency && dian, 'the three objectives are in docs/observability.md')
    // Percentages compared as such: 99.9 / 100 is not exactly 0.999 in floating point.
    assert.equal(OBJECTIVES.availability.share * 100, Number(availability[1]))
    assert.equal(OBJECTIVES.latency.share * 100, Number(latency[1]))
    assert.equal(OBJECTIVES.latency.milliseconds, Number(latency[2]) * 1000)
    assert.equal(OBJECTIVES.dian.share * 100, Number(dian[1]))
    assert.equal(OBJECTIVES.dian.seconds, Number(dian[2]) * 60)
  })

  it('hold availability at one 5xx or unanswered request in a thousand, and break it at two; a 4xx is not against it', () => {
    const holds = objectiveFigures(requestFigures([...lines(998, 'read', 10), { kind: 'read', t: 1, ms: 10, s: 503 }, { kind: 'read', t: 2, ms: 10, s: 404 }], OBJECTIVES).total, OBJECTIVES)
    assert.equal(holds.availability.holds, true)
    assert.equal(holds.availability.share, 0.999)

    const breaks = objectiveFigures(requestFigures([...lines(998, 'read', 10), { kind: 'read', t: 1, ms: 10, s: 500 }, { kind: 'read', t: 2, ms: 10000, s: 0, e: 1050 }], OBJECTIVES).total, OBJECTIVES)
    assert.equal(breaks.availability.holds, false)
    assert.equal(breaks.availability.share, 0.998)
  })

  it('hold latency when 99% get a response within the second, and count one with no response as late', () => {
    const holds = objectiveFigures(requestFigures([...lines(99, 'read', 1000), { kind: 'read', t: 1, ms: 1001, s: 200 }], OBJECTIVES).total, OBJECTIVES)
    assert.equal(holds.latency.holds, true)
    assert.equal(holds.latency.share, 0.99)

    const breaks = objectiveFigures(requestFigures([...lines(98, 'read', 20), { kind: 'read', t: 1, ms: 1001, s: 200 }, { kind: 'read', t: 2, ms: 0, s: 0, e: 1050 }], OBJECTIVES).total, OBJECTIVES)
    assert.equal(breaks.latency.holds, false)
    assert.equal(breaks.latency.share, 0.98)
  })
})

describe('what k6 sent', () => {
  it('holds at one arrival in a thousand left unsent, and fails above it, or when nothing arrived', () => {
    assert.equal(unsentFigures({ iterations: 999, unsent: 1 }, CONFIG.unsent_limit).holds, true)
    assert.equal(unsentFigures({ iterations: 998, unsent: 2 }, CONFIG.unsent_limit).holds, false)
    assert.equal(unsentFigures({ iterations: 998, unsent: 2 }, CONFIG.unsent_limit).share, 0.002)
    assert.equal(unsentFigures({ iterations: 0, unsent: 0 }, CONFIG.unsent_limit).holds, false)
  })

  it('holds at one client error in a thousand requests, and fails above it', () => {
    const one = requestFigures([...lines(999, 'read', 10), { kind: 'read', t: 1, ms: 10, s: 422 }], OBJECTIVES)
    const two = requestFigures([...lines(998, 'read', 10), { kind: 'read', t: 1, ms: 10, s: 422 }, { kind: 'read', t: 2, ms: 10, s: 429 }], OBJECTIVES)

    assert.equal(clientErrorFigures(one.total, CONFIG.client_error_limit).holds, true)
    assert.equal(clientErrorFigures(two.total, CONFIG.client_error_limit).holds, false)
  })
})

/** Queue samples a second apart: Redis's clock and the time since start, with the clock moved by step(i) seconds. */
function clockSamples(count, step = () => 0, uncertain = () => 0) {
  return Array.from({ length: count }, (_, index) => {
    const real = 1_797_000_000 + index + step(index)
    const up = 5000 + index

    return { up, up_after: up + uncertain(index), s: Math.floor(real), us: Math.round((real - Math.floor(real)) * 1e6) }
  })
}

describe('the clock', () => {
  it('finds no jump and no drift when both clocks advance together', () => {
    const clock = clockFigures(clockSamples(300))

    assert.equal(clock.samples, 300)
    assert.equal(clock.jumps.length, 0)
    assert.ok(Math.abs(clock.drift_seconds) < 1e-6)
  })

  it('finds a jump of the clock with its size and the moment it happened', () => {
    const clock = clockFigures(clockSamples(300, (index) => (index >= 120 ? 2 : 0)))

    assert.equal(clock.jumps.length, 1)
    assert.ok(Math.abs(clock.jumps[0].seconds - 2) < 1e-6)
    assert.equal(clock.jumps[0].before, 1_797_000_119)
    assert.equal(clock.jumps[0].after, 1_797_000_122)
    assert.ok(Math.abs(clock.drift_seconds - 2) < 1e-6)
    assert.ok(Math.abs(clock.slew_seconds) < 1e-6)
  })

  it('counts a slow drift in the drift and not as a jump', () => {
    const clock = clockFigures(clockSamples(600, (index) => index * 0.0005))

    assert.equal(clock.jumps.length, 0)
    assert.ok(Math.abs(clock.drift_seconds - 0.2995) < 1e-6)
    assert.ok(Math.abs(clock.slew_seconds - 0.2995) < 1e-6)
  })

  it('does not call a jump what the uncertainty of a slow reading explains', () => {
    // Redis read its clock 0.4 seconds after the first reading of the time since start, at the end of a slow reading.
    const clock = clockFigures(clockSamples(10, (index) => (index === 5 ? 0.4 : 0), (index) => (index === 5 ? 0.4 : 0)))

    assert.equal(clock.jumps.length, 0)
  })

  it('maps a moment of the clock to the time since start through the nearest sample', () => {
    const samples = clockSamples(300, (index) => (index >= 120 ? 2 : 0))

    assert.ok(Math.abs(toUptime(samples, 1_797_000_010.5) - 5010.5) < 1e-6)
    assert.ok(Math.abs(toUptime(samples, 1_797_000_200) - 5198) < 1e-6)
  })

  it('counts the seconds a sampler left out: a gap is more than two seconds between two of its lines', () => {
    assert.equal(gapsOf([{ up: 1 }, { up: 2 }, { up: 5 }, { up: 6 }, { up: 8.5 }]), 2)
    assert.equal(gapsOf([]), 0)
  })

  it('gives the waits read from the wall clock around a run the size of the jumps among them as their error', () => {
    const jumps = [{ before: 100, after: 101, seconds: 3 }, { before: 500, after: 501, seconds: -2 }]

    assert.equal(wallClockError(jumps, 50, 200), 3)
    assert.equal(wallClockError(jumps, 50, 600), 5)
    assert.equal(wallClockError(jumps, 200, 400), 0)
  })
})

/** Queue samples a second apart with the kernel's tick and frequency (adjtimex's units) of each, as queue.sh writes them. */
function kernelSamples(count, tick = () => NOMINAL_TICK, frequency = () => 0) {
  return clockSamples(count).map((sample, index) => ({ ...sample, tick: tick(index), freq: frequency(index) }))
}

describe('the kernel\'s brake on its clock', () => {
  it('is how much slower or faster than its counter the kernel runs its clock: its tick against a hundredth of a second, plus its frequency', () => {
    assert.equal(NOMINAL_TICK, 10000)
    assert.equal(brakeOf({ tick: 10000, freq: 0 }), 0)
    assert.ok(Math.abs(brakeOf({ tick: 9167, freq: 0 }) + 0.0833) < 1e-12)
    // adjtimex gives the frequency in parts per million times 65536.
    assert.ok(Math.abs(brakeOf({ tick: 10000, freq: 65536 }) - 1e-6) < 1e-15)
    assert.ok(Math.abs(brakeOf({ tick: 10001, freq: -100 * 65536 })) < 1e-15)
    assert.equal(brakeOf({ up: 1, s: 1, us: 0 }), null)
  })

  it('weighs each reading by the time until the next one, and gives its largest and the range of the tick and the frequency', () => {
    const half = brakeFigures(kernelSamples(201, (index) => (index < 100 ? 9167 : 10000)))
    const healthy = brakeFigures(kernelSamples(300, () => 10000, () => -9894))

    assert.equal(half.read, true)
    assert.equal(half.readings, 201)
    assert.ok(Math.abs(half.share - 0.0833 / 2) < 1e-9)
    assert.ok(half.signed_share < 0)
    assert.ok(Math.abs(half.peak + 0.0833) < 1e-12)
    assert.deepEqual([half.tick_low, half.tick_high], [9167, 10000])
    assert.ok(healthy.share > 0 && healthy.share < 2e-7)
    assert.ok(Math.abs(healthy.frequency_ppm_low + 9894 / 65536) < 1e-9)
  })

  it('leaves out the samples without a reading, and is not read when none has one: a machine whose image has no adjtimex, or a run older than the reading', () => {
    const none = brakeFigures(clockSamples(60))
    const some = brakeFigures([...clockSamples(60), ...kernelSamples(121).slice(60).map((sample) => ({ ...sample, tick: 9500 }))])

    assert.equal(none.read, false)
    assert.equal(none.readings, 0)
    assert.equal(none.share, null)
    assert.equal(some.readings, 61)
    assert.ok(Math.abs(some.share - 0.05) < 1e-9)
  })
})

describe('the clock\'s limits', () => {
  const LIMITS = CONFIG.clock
  /** The clock of a scenario of `seconds` with jumps of these sizes, as clockFigures gives it. */
  const clockOf = (seconds, sizes) => ({ uptime_seconds: seconds, jumps: sizes.map((size, index) => ({ before: index, after: index + 1, seconds: size })) })
  const brake = (where, share, signed = -share) => ({ where, read: true, share, signed_share: signed })
  const unread = (where) => ({ where, read: false, share: null, signed_share: null })

  it('are those of config.json: the jumps and the brake each at most 2.5% of the time', () => {
    assert.deepEqual([LIMITS.jumps, LIMITS.brake], [0.025, 0.025])
  })

  it('hold the jumps to their limit: their seconds, whatever their direction, against the scenario\'s time', () => {
    const within = clockVerdict({ clock: clockOf(200, [2, -2, 1]), brakes: [unread('scenario')], limits: LIMITS })
    const past = clockVerdict({ clock: clockOf(200, [3, -2.5]), brakes: [unread('scenario')], limits: LIMITS })

    assert.deepEqual(within.jumps, { count: 3, seconds: 5, share: 0.025, holds: true })
    assert.equal(within.holds, true)
    assert.equal(past.jumps.holds, false)
    assert.equal(past.holds, false)
    // A clock a time sync keeps on time jumps a few tenths of a percent; one that follows a braked kernel, nearly a tenth.
    assert.equal(clockVerdict({ clock: clockOf(1000, [6.8]), brakes: [unread('scenario')], limits: LIMITS }).holds, true)
    assert.equal(clockVerdict({ clock: clockOf(1000, Array(31).fill(2.96)), brakes: [unread('scenario')], limits: LIMITS }).holds, false)
  })

  it('hold the brake to its limit over the scenario and during each of its runs, and name where it was largest', () => {
    const steady = clockVerdict({ clock: clockOf(800, []), brakes: [brake('scenario', 0.0833), brake('step-01', 0.0833), brake('step-02', 0.0833)], limits: LIMITS })
    const short = clockVerdict({ clock: clockOf(800, []), brakes: [brake('scenario', 0.012), brake('step-01', 0), brake('step-02', 0.0833)], limits: LIMITS })
    const healthy = clockVerdict({ clock: clockOf(800, []), brakes: [brake('scenario', 1.5e-7, -1.5e-7), brake('run', 1.5e-7)], limits: LIMITS })

    assert.deepEqual({ ...steady.brake, share: Math.round(steady.brake.share * 1e4) / 1e4 }, { read: true, share: 0.0833, signed_share: -0.0833, where: 'scenario', holds: false })
    assert.equal(steady.holds, false)
    assert.equal(short.brake.where, 'step-02')
    assert.equal(short.brake.holds, false)
    assert.equal(healthy.brake.holds, true)
    assert.equal(healthy.holds, true)
  })

  it('judge by the jumps alone when the brake was not read, and by nothing when the run\'s config has no clock limit', () => {
    const unreadBrake = clockVerdict({ clock: clockOf(300, [0.5]), brakes: [unread('scenario'), unread('run')], limits: LIMITS })
    const older = clockVerdict({ clock: clockOf(300, [30]), brakes: [unread('scenario')], limits: undefined })

    assert.deepEqual(unreadBrake.brake, { read: false, share: null, signed_share: null, where: null, holds: null })
    assert.equal(unreadBrake.holds, true)
    assert.equal(older.limits, null)
    assert.equal(older.jumps.holds, null)
    assert.equal(older.holds, null)
  })
})

describe('the time to the DIAN response', () => {
  const at = (seconds) => 1_797_000_000 + seconds
  const answered = (issued, seconds, status = 'accepted') => ({ issued_at: at(issued), responded_at: at(issued + seconds), status })

  it('counts the documents answered within the objective, and one not answered as outside it', () => {
    const documents = [...Array.from({ length: 98 }, (_, index) => answered(index, 3)), answered(0, 301), { issued_at: at(5), responded_at: null, status: 'failed' }]
    const dian = dianFigures(documents, [], OBJECTIVES.dian)

    assert.equal(dian.documents, 100)
    assert.equal(dian.within, 98)
    assert.equal(dian.not_answered, 1)
    assert.equal(dian.share, 0.98)
    assert.equal(dian.holds, false)
    assert.equal(dian.p50, 3)
    assert.equal(dian.max, 301)
    assert.equal(dian.error_seconds, 1)
  })

  it('holds at 99% of the documents within the objective, rejections included', () => {
    const documents = [...Array.from({ length: 98 }, (_, index) => answered(index, 3)), answered(1, 4, 'rejected'), answered(0, 400)]
    const dian = dianFigures(documents, [], OBJECTIVES.dian)

    assert.equal(dian.share, 0.99)
    assert.equal(dian.holds, true)
  })

  it('discounts a jump of the clock that falls inside a document\'s wait, and states the error of one at its edge', () => {
    const jump = { before: at(100), after: at(101), seconds: 5 }
    const inside = dianFigures([answered(50, 100)], [jump], OBJECTIVES.dian)
    const edge = dianFigures([answered(100.5, 10)], [jump], OBJECTIVES.dian)

    assert.equal(inside.max, 95)
    assert.equal(inside.discounted, 1)
    assert.equal(edge.max, 10)
    assert.equal(edge.error_seconds, 6)
  })

  const onItsWay = (issued, status = 'sending') => ({ issued_at: at(issued), responded_at: null, status })

  it('takes a document still on its way when read as unknown when it was issued less than the objective before the reading, or when the moment of the reading is not known, and the objective as unknown when those documents could tip it', () => {
    const documents = [...Array.from({ length: 98 }, (_, index) => answered(index, 3)), onItsWay(990), onItsWay(995, 'pending')]

    for (const dian of [dianFigures(documents, [], OBJECTIVES.dian, at(1000)), dianFigures(documents, [], OBJECTIVES.dian)]) {
      assert.equal(dian.within, 98)
      assert.equal(dian.not_answered, 2)
      assert.equal(dian.unknown, 2)
      assert.equal(dian.share, 0.98)
      assert.equal(dian.share_at_most, 1)
      assert.equal(dian.holds, null)
    }
  })

  it('counts a document still on its way as outside the objective when it was issued more than the objective before the reading, and a failed one whenever it was issued', () => {
    const documents = [...Array.from({ length: 98 }, (_, index) => answered(index, 3)), onItsWay(600, 'pending'), onItsWay(995, 'failed')]
    const dian = dianFigures(documents, [], OBJECTIVES.dian, at(1000))

    assert.equal(dian.unknown, 0)
    assert.equal(dian.share, 0.98)
    assert.equal(dian.share_at_most, 0.98)
    assert.equal(dian.holds, false)
  })

  it('discounts a jump of the clock inside the wait of a document still on its way', () => {
    const jump = { before: at(700), after: at(701), seconds: 60 }
    const dian = dianFigures([onItsWay(650)], [jump], OBJECTIVES.dian, at(1000))

    assert.equal(dian.unknown, 1)
    assert.equal(dian.discounted, 1)
  })

  it('takes the documents of a run from the invoices it created that the API lists as issued, whatever the response to their issue', () => {
    const requests = [
      { kind: 'create', s: 201, id: 'A' },
      { kind: 'issue', s: 200, id: 'A' },
      { kind: 'create', s: 201, id: 'B' },
      { kind: 'issue', s: 0, id: 'B' },
      { kind: 'create', s: 201, id: 'C' },
      { kind: 'issue', s: 500, id: 'C' },
      { kind: 'create', s: 500 },
    ]
    const listed = (id, issued) => ({ id, issued_at: issued ? '2026-12-15T15:00:00.000000Z' : null, electronic: issued ? { status: 'accepted', responded_at: '2026-12-15T15:00:02.000000Z' } : null })
    const documents = documentsOf(requests, [listed('A', true), listed('B', true), listed('C', false), listed('Z', true)])

    assert.deepEqual(documents.map((document) => document.id), ['A', 'B'])
    assert.equal(documents[0].responded_at - documents[0].issued_at, 2)
  })

  it('reads the documents as of the moment collect.js began to read them, or else the end of the load, which came before it', () => {
    const requests = [{ t: 1_797_000_000_000, ms: 50 }, { t: 1_797_000_010_000, ms: 250 }]

    assert.equal(readingMoment({ read_from: 1_797_000_100.5 }, requests), 1_797_000_100.5)
    assert.equal(readingMoment({}, requests), 1_797_000_010.25)
    assert.equal(readingMoment({}, []), null)
  })
})

describe('the verdict of a run', () => {
  const holding = { holds: true }
  const figures = (overrides) => ({ availability: holding, latency: holding, signal: holding, dian: null, unsent: holding, bySignal: false, ...overrides })

  it('breaks the DIAN objective by the early signal only during the steps, and by the stored times in every scenario', () => {
    assert.deepEqual(runVerdict(figures({ signal: { holds: false }, bySignal: true })).breaks, ['dian'])
    assert.deepEqual(runVerdict(figures({ signal: { holds: false }, dian: { documents: 10, holds: true } })).breaks, [])
    assert.deepEqual(runVerdict(figures({ dian: { documents: 10, holds: false } })).breaks, ['dian'])
  })

  it('names the API objectives a run broke, the DIAN objective it could not tell, and whether k6 sent its rate', () => {
    const verdict = runVerdict(figures({ availability: { holds: false }, latency: { holds: false }, dian: { documents: 10, holds: null }, unsent: { holds: false } }))

    assert.deepEqual(verdict.breaks, ['availability', 'latency'])
    assert.deepEqual(verdict.unknown, ['dian'])
    assert.equal(verdict.measured, false)
    assert.deepEqual(runVerdict(figures({ dian: { documents: 0, holds: null } })).unknown, [])
  })

  it('ends a step with 0 when it held every objective; 1 when it broke one, k6 could not send its rate or a container stopped; and 2 when the API refused the load', () => {
    const run = (overrides) => ({ measured: true, breaks: [], stopped: [], client_errors: { holds: true }, ...overrides })

    assert.equal(stepCode(run({})), 0)
    assert.equal(stepCode(run({ breaks: ['latency'] })), 1)
    assert.equal(stepCode(run({ measured: false })), 1)
    assert.equal(stepCode(run({ stopped: [{ name: 'mail-1' }] })), 1)
    assert.equal(stepCode(run({ breaks: ['latency'], client_errors: { holds: false } })), 2)
  })

  it('does not end the steps when the chain falls behind: they go on to the first step that breaks an objective', () => {
    const run = { measured: true, breaks: [], stopped: [], client_errors: { holds: true }, chain: { issued: 473, accepted: 328, keeps_up: false } }

    assert.equal(stepCode(run), 0)
  })
})

/** A scenario whose wall clock jumped 24 times by 2.98942 s in 780 s, and one whose kernel braked its clock during a step. */
const JUMPED = clockVerdict({ clock: { uptime_seconds: 780, jumps: Array.from({ length: 24 }, (_, index) => ({ before: index, after: index + 1, seconds: 2.98942 })) }, brakes: [{ where: 'scenario', read: false, share: null, signed_share: null }], limits: CONFIG.clock })
const BRAKED = clockVerdict({ clock: { uptime_seconds: 320, jumps: [] }, brakes: [{ where: 'scenario', read: true, share: 0.01, signed_share: -0.01 }, { where: 'step-03', read: true, share: 0.0833, signed_share: -0.0833 }], limits: CONFIG.clock })

describe('the clock\'s line', () => {
  const clock = (jumps, drift, uptime) => ({ jumps: jumps.map((seconds) => ({ seconds })), drift_seconds: drift, uptime_seconds: uptime })
  const read = { read: true, readings: 300, share: 1.5e-7, signed_share: -1.5e-7, peak: -1.5e-7, tick_low: 10000, tick_high: 10000, frequency_ppm_low: -0.151, frequency_ppm_high: -0.1162 }
  const unread = { read: false, readings: 0, share: null, signed_share: null, peak: null, tick_low: null, tick_high: null, frequency_ppm_low: null, frequency_ppm_high: null }

  it('gives the jumps and the brake against the clock\'s limit, with the kernel\'s tick and frequency', () => {
    const verdict = clockVerdict({ clock: clock([], 0.002, 30.08), brakes: [{ where: 'scenario', ...read }], limits: CONFIG.clock })

    assert.equal(clockLine({ clock: clock([], 0.002, 30.08), brake: read, verdict, held: true }), 'clock: 0 jumps of the wall clock (0.000 s, 0.00% of 30 s), drift 0.002 s; the kernel\'s brake: at most 0.01%, over the scenario (tick 10000, frequency -0.151 to -0.116 ppm); the clock\'s limit, 2.5% for each: held')
  })

  it('says when the brake was not read, and that a run whose clock passed a limit is not a measurement, or, in the smoke scenario, only reported', () => {
    const jumps = clock(Array(24).fill(2.98942), 71.75, 780)
    const verdict = clockVerdict({ clock: jumps, brakes: [{ where: 'scenario', ...unread }], limits: CONFIG.clock })
    const older = clockVerdict({ clock: clock([0.398], 0.401, 718), brakes: [{ where: 'scenario', ...unread }], limits: undefined })

    assert.equal(clockLine({ clock: jumps, brake: unread, verdict, held: true }), 'clock: 24 jumps of the wall clock (71.746 s, 9.20% of 780 s), drift 71.750 s; the kernel\'s brake: not read, no sample carries the kernel\'s tick; the clock\'s limit, 2.5% for each: passed, so this run is not a measurement')
    assert.match(clockLine({ clock: jumps, brake: unread, verdict, held: false }), /: passed, which the smoke scenario only reports$/)
    assert.match(clockLine({ clock: clock([0.398], 0.401, 718), brake: unread, verdict: older, held: true }), /^clock: 1 jump of the wall clock \(0\.398 s, 0\.06% of 718 s\), drift 0\.401 s; the kernel's brake: not read, no sample carries the kernel's tick; no clock limit in the run's config\.json$/)
  })
})

describe('the reasons a scenario fails', () => {
  const passing = { passed: true, problems: [] }
  const run = (label, overrides = {}) => ({ label, measured: true, breaks: [], unknown: [], stopped: [], unsent: { holds: true, unsent: 0, arrivals: 1000 }, client_errors: { holds: true, count: 0 }, objectives: { dian: { unknown: 0 } }, ...overrides })
  const reasons = (overrides) => scenarioReasons({ scenario: 'sustained', held: true, config: CONFIG, check: passing, stopped: [], whole: run('whole'), steps: null, runs: [run('run')], ...overrides })

  it('are none when the product check passed, no container stopped and every objective held', () => {
    assert.deepEqual(reasons({}), [])
  })

  it('are the product check, a container that stopped, the API refusing the load, and an objective that broke or is unknown', () => {
    const found = reasons({
      check: { passed: false, problems: ['1 failed job'] },
      stopped: [{ name: 'mail-1', why: 'mail-1 stopped: the kernel killed it for memory (exit code 137)' }],
      whole: run('whole', { breaks: ['latency'], unknown: ['dian'], client_errors: { holds: false, count: 9 }, objectives: { dian: { unknown: 3 } } }),
    })

    assert.equal(found.length, 5)
    assert.match(found[0], /product check failed: 1 failed job/)
    assert.match(found[1], /^mail-1 stopped/)
    assert.match(found[2], /^9 client errors/)
    assert.match(found[3], /latency objective broke/)
    assert.match(found[4], /dian objective is unknown: 3 documents/)
  })

  it('hold the smoke scenario to no objective, and still to the arrivals k6 sent', () => {
    const found = reasons({ held: false, whole: run('whole', { breaks: ['latency'], unsent: { holds: false, unsent: 5, arrivals: 100 } }) })

    assert.equal(found.length, 1)
    assert.match(found[0], /^k6 left 5 of 100 arrivals unsent/)
  })

  it('fail the steps at a step that held every objective but that k6 could not send, at a step whose DIAN objective is unknown, and when the first step broke an objective', () => {
    const steps = [run('step-01'), run('step-02', { unknown: ['dian'], objectives: { dian: { unknown: 4 } } }), run('step-03', { measured: false, unsent: { holds: false, unsent: 9, arrivals: 3000 } })]
    const found = reasons({ scenario: 'steps', runs: steps, steps: stepsVerdict(steps) })
    const tooHigh = [run('step-01', { breaks: ['availability'] })]

    assert.equal(found.length, 2)
    assert.match(found[0], /DIAN objective of step-02 is unknown: 4 of its documents/)
    assert.match(found[1], /^k6 left 9 of 3000 arrivals unsent at step-03/)
    assert.deepEqual(reasons({ scenario: 'steps', runs: tooHigh, steps: stepsVerdict(tooHigh) }), ['the first step did not hold every objective: the list of steps starts too high'])
  })

  it('do not fail the steps for the arrivals k6 could not send at the step that breaks an objective: the objective broke at less than its rate', () => {
    const steps = [run('step-01'), run('step-02'), run('step-03', { breaks: ['latency', 'dian'], measured: false, unsent: { holds: false, unsent: 143, arrivals: 7680 } })]

    assert.deepEqual(reasons({ scenario: 'steps', runs: steps, steps: stepsVerdict(steps) }), [])
  })

  it('fail the steps when no step broke an objective: the list of steps ends too low', () => {
    const steps = [run('step-01'), run('step-02')]

    assert.deepEqual(reasons({ scenario: 'steps', runs: steps, steps: stepsVerdict(steps) }), ['no step broke an objective: the list of steps ends too low'])
  })

  it('fail the steps and the sustained load whose clock passed a limit, saying by how much and that the run is not a measurement, so that make load does not end with 0', () => {
    const steps = [run('step-01'), run('step-02', { breaks: ['latency'] })]
    const found = reasons({ scenario: 'steps', runs: steps, steps: stepsVerdict(steps), clock: JUMPED })
    const braked = reasons({ clock: BRAKED })

    assert.deepEqual(found, ['the wall clock jumped 71.746 s in all, 9.20% of the scenario\'s 780 s: more than the clock\'s limit of 2.5%, so this run is not a measurement'])
    assert.deepEqual(braked, ['the kernel ran its clock 8.33% slower than its counter during step-03: more than the clock\'s limit of 2.5%, so this run is not a measurement'])
    assert.equal(scenarioCode(found), 1)
    assert.equal(scenarioCode(braked), 1)
    assert.deepEqual(reasons({ scenario: 'steps', runs: steps, steps: stepsVerdict(steps), clock: clockVerdict({ clock: { uptime_seconds: 780, jumps: [] }, brakes: [{ where: 'scenario', read: false, share: null, signed_share: null }], limits: CONFIG.clock }) }), [])
  })

  it('only report the clock of the smoke scenario, which CI runs on machines of its own', () => {
    assert.equal(reasons({ clock: BRAKED }).length, 1)
    assert.deepEqual(reasons({ held: false, clock: BRAKED }), [])
    assert.deepEqual(reasons({ held: false, clock: JUMPED }), [])
  })

  it('end a scenario with 0 only when it has no reason to fail, so that make load ends with 0 only when both scenarios did what they are for', () => {
    const reached = [run('step-01'), run('step-02', { breaks: ['latency'], measured: false, unsent: { holds: false, unsent: 143, arrivals: 7680 } })]
    const short = [run('step-01'), run('step-02')]
    const unsent = [run('step-01', { measured: false, unsent: { holds: false, unsent: 9, arrivals: 3000 } }), run('step-02', { breaks: ['latency'] })]

    assert.equal(scenarioCode(reasons({ scenario: 'steps', runs: reached, steps: stepsVerdict(reached) })), 0)
    assert.equal(scenarioCode(reasons({ scenario: 'steps', runs: short, steps: stepsVerdict(short) })), 1)
    assert.equal(scenarioCode(reasons({ scenario: 'steps', runs: unsent, steps: stepsVerdict(unsent) })), 1)
    assert.equal(scenarioCode(reasons({ scenario: 'steps', runs: reached, steps: stepsVerdict(reached), check: { passed: false, problems: ['1 failed job'] } })), 1)
    assert.equal(scenarioCode(reasons({})), 0)
    assert.equal(scenarioCode(reasons({ whole: run('whole', { breaks: ['dian'] }) })), 1)
  })
})

describe('the figures written', () => {
  it('keep each share whole, so that none reads as reaching an objective it missed, and round the rest to four decimals', () => {
    assert.equal(rounded('share', 0.99895), 0.99895)
    assert.equal(rounded('share_at_most', 0.989951), 0.989951)
    assert.equal(rounded('signed_share', -1.5e-7), -1.5e-7)
    assert.equal(rounded('p50', 1.234567), 1.2346)
    assert.equal(rounded('count', 7), 7)
  })

  it('print a share as a percentage cut to two decimals, never rounded up', () => {
    assert.equal(percent(0.99895), '99.89%')
    assert.equal(percent(0.999), '99.90%')
    assert.equal(percent(1), '100.00%')
    assert.equal(percent(null), 'n/a')
  })
})

/** Database samples a second apart: documents waiting and answered so far. */
const databaseSamples = (rows) => rows.map(([waiting, answered, oldest], index) => ({ up: 5000 + index, waiting, answered, oldest_waiting: oldest }))

describe('the early signal of the DIAN objective at the end of a step', () => {
  it('holds while the documents waiting would be answered within the objective at the step\'s rate', () => {
    const signal = dianSignal(databaseSamples([[10, 0, 2], [20, 300, 3], [20, 600, 2]]), OBJECTIVES.dian)

    assert.equal(signal.rate, 300)
    assert.ok(Math.abs(signal.estimate_seconds - 20 / 300) < 1e-9)
    assert.equal(signal.holds, true)
  })

  it('breaks when the documents waiting would need more than the objective at the step\'s rate', () => {
    const signal = dianSignal(databaseSamples([[0, 0, 0], [1000, 1, 60], [1001, 2, 120]]), OBJECTIVES.dian)

    assert.equal(signal.estimate_seconds, 1001)
    assert.equal(signal.holds, false)
  })

  it('breaks when the oldest document waiting is older than the objective, or nothing was answered while some wait', () => {
    assert.equal(dianSignal(databaseSamples([[5, 0, 10], [5, 100, 301]]), OBJECTIVES.dian).holds, false)

    const stuck = dianSignal(databaseSamples([[5, 0, 10], [5, 0, 11]]), OBJECTIVES.dian)
    assert.equal(stuck.holds, false)
    assert.equal(stuck.estimate_seconds, null)
  })
})

/** Database samples a second apart: documents waiting, answered (accepted, rejected or failed) and accepted so far. */
const chainSamples = (rows) => rows.map(([waiting, answered, accepted], index) => ({ up: 6000 + index, waiting, answered, accepted }))

describe('whether the chain kept up during a step', () => {
  it('holds when the DIAN accepted at least the share of config.json, nine in ten, of the documents the step issued, and fails below it', () => {
    assert.equal(CONFIG.chain.share, 0.9)
    assert.equal(chainFigures(chainSamples([[0, 0, 0], [10, 90, 90]]), CONFIG.chain).keeps_up, true)
    assert.equal(chainFigures(chainSamples([[0, 0, 0], [11, 89, 89]]), CONFIG.chain).keeps_up, false)
  })

  it('counts as issued the documents that entered the chain during the step, and as accepted only those the DIAN accepted', () => {
    // 238 entered the chain: 4 more wait than at the start, and 234 more were answered, 4 of them rejected or failed.
    const chain = chainFigures(chainSamples([[2, 100, 100], [5, 210, 208], [6, 334, 330]]), CONFIG.chain)

    assert.equal(chain.issued, 238)
    assert.equal(chain.accepted, 230)
    assert.equal(chain.share, 230 / 238)
    assert.equal(chain.waiting, 6)
    assert.equal(chain.keeps_up, true)
  })

  it('is unknown when the step issued no document, or its samples do not cover it', () => {
    assert.equal(chainFigures(chainSamples([[0, 50, 50], [0, 50, 50]]), CONFIG.chain).keeps_up, null)
    assert.equal(chainFigures(chainSamples([[3, 50, 50]]), CONFIG.chain).keeps_up, null)
  })
})

describe('the containers', () => {
  const sample = (index, api, others) => ({
    up: 5000 + index,
    containers: [{ name: 'api-1', memory: api.memory, inactive_file: api.inactive, peak: api.peak, limit: 512 * 2 ** 20, limit_hits: 0, oom_kills: api.kills ?? 0, cpu_us: api.cpu, pids: 30 }],
    others: { count: others.count, memory: others.memory, cpu_us: others.cpu },
    machine: { cpu_ticks: [index * 100, 0, 0, index * 300, 0, 0, 0, 0], memory_available_kb: 1000 - index, load: [1, 1, 1] },
  })

  it('give each container its memory peak against its limit, its working set, its CPU and its kills for memory', () => {
    const figures = containerFigures([
      sample(0, { memory: 100 * 2 ** 20, inactive: 10 * 2 ** 20, peak: 120 * 2 ** 20, cpu: 0 }, { count: 5, memory: 1000, cpu: 0 }),
      sample(1, { memory: 256 * 2 ** 20, inactive: 6 * 2 ** 20, peak: 260 * 2 ** 20, cpu: 1_500_000 }, { count: 5, memory: 1200, cpu: 200_000 }),
      sample(2, { memory: 200 * 2 ** 20, inactive: 50 * 2 ** 20, peak: 260 * 2 ** 20, cpu: 2_000_000, kills: 1 }, { count: 5, memory: 1100, cpu: 400_000 }),
    ])
    const api = figures.containers['api-1']

    assert.equal(api.memory_peak, 256 * 2 ** 20)
    assert.equal(api.working_set_peak, 250 * 2 ** 20)
    assert.equal(api.memory_limit, 512 * 2 ** 20)
    assert.equal(api.peak_of_limit, 0.5)
    assert.equal(api.peak_since_start, 260 * 2 ** 20)
    assert.equal(api.cpu_average, 100)
    assert.equal(api.cpu_peak, 150)
    assert.equal(api.oom_kills, 1)
    assert.deepEqual(Object.keys(figures.others).sort(), ['count', 'cpu_average', 'memory_peak'])
    assert.equal(figures.others.count, 5)
    assert.equal(figures.others.memory_peak, 1200)
    assert.equal(figures.others.cpu_average, 20)
    assert.equal(figures.machine.cpu_busy_average, 0.25)
    assert.equal(figures.machine.memory_available_low_kb, 998)
  })

  it('count the times a container reached its limit during the window, beside its count since it started, and the others\' CPU only between samples of the same count', () => {
    const hits = (index, count, othersCpu) => ({ ...sample(index, { memory: 1, inactive: 0, peak: 1, cpu: 0 }, { count, memory: 1, cpu: othersCpu }), containers: [{ name: 'mail-1', id: 'm', memory: 1, inactive_file: 0, peak: 1, limit: 1, limit_hits: [3, 4, 9][index], oom_kills: 0, cpu_us: 0, pids: 1 }] })
    const figures = containerFigures([hits(0, 5, 0), hits(1, 6, 900_000), hits(2, 6, 1_000_000)])

    assert.equal(figures.containers['mail-1'].limit_hits, 6)
    assert.equal(figures.containers['mail-1'].limit_hits_since_start, 9)
    assert.equal(figures.others.cpu_average, 10)
  })

  it('never take the CPU between two containers of the same name: each k6 run is a container of its own named k6-1', () => {
    const k6 = (index, id, cpu) => ({ ...sample(index, { memory: 1, inactive: 0, peak: 1, cpu: 0 }, { count: 5, memory: 1, cpu: 0 }), containers: [{ id, name: 'k6-1', memory: 1, inactive_file: 0, peak: 1, limit: 1, limit_hits: 0, oom_kills: 0, cpu_us: cpu, pids: 1 }] })
    const figures = containerFigures([k6(0, 'aaaaaaaaaaaa', 100_000), k6(1, 'bbbbbbbbbbbb', 3_000_000), k6(2, 'bbbbbbbbbbbb', 3_500_000)])

    assert.equal(figures.containers['k6-1'].cpu_peak, 50)
    assert.equal(figures.containers['k6-1'].cpu_average, 50)
  })

  it('give each container its peak of anonymous memory, which the kernel cannot reclaim as it does the file pages', () => {
    const anon = (index, bytes) => ({ ...sample(index, { memory: 2 * bytes, inactive: 0, peak: 2 * bytes, cpu: index }, { count: 5, memory: 1, cpu: 0 }), containers: [{ name: 'mail-1', memory: 2 * bytes, anon: bytes, inactive_file: 0, peak: 2 * bytes, limit: 128 * 2 ** 20, limit_hits: 0, oom_kills: 0, cpu_us: index, pids: 1 }] })
    const figures = containerFigures([anon(0, 40 * 2 ** 20), anon(1, 121 * 2 ** 20), anon(2, 90 * 2 ** 20)])

    assert.equal(figures.containers['mail-1'].anon_peak, 121 * 2 ** 20)
  })

  it('name each container of the stack that stopped, with the last moment it was seen; a k6, e2e or init run that ends is not one', () => {
    const at = (up, names) => ({ up, containers: names.map((name) => ({ name, id: name })), others: { count: 0, memory: 0, cpu_us: 0 }, machine: { cpu_ticks: [0, 0, 0, 0, 0, 0, 0, 0], memory_available_kb: 1, load: [0, 0, 0] } })
    const samples = [
      at(100, ['api-1', 'mail-1', 'worker-1', 'init-1', 'e2e-1']),
      at(101, ['api-1', 'mail-1', 'worker-1', 'k6-1']),
      at(102, ['api-1', 'mail-1', 'worker-1', 'k6-1']),
      at(103, ['api-1', 'worker-1', 'k6-1']),
      at(104, ['api-1', 'worker-1']),
    ]

    assert.deepEqual(stoppedContainers(samples, 102), [])
    assert.deepEqual(stoppedContainers(samples, 103), [{ name: 'mail-1', last_seen: 102 }])
    assert.deepEqual(stoppedContainers(samples, 110), [{ name: 'mail-1', last_seen: 102 }])
  })

  it('say why a container stopped from its state: killed for memory, or its exit code', () => {
    const states = [
      { name: 'mail-1', status: 'exited', exit_code: 137, oom_killed: true, restarts: 0 },
      { name: 'relay-1', status: 'exited', exit_code: 1, oom_killed: false, restarts: 0 },
    ]

    assert.equal(stoppedText({ name: 'mail-1' }, states), 'mail-1 stopped: the kernel killed it for memory (exit code 137)')
    assert.equal(stoppedText({ name: 'relay-1' }, states), 'relay-1 stopped with exit code 1')
    assert.equal(stoppedText({ name: 'db-1' }, states), 'db-1 stopped, and no state of it was read')
  })

  it('give the queue\'s and the database\'s peaks, and what the counters added in the window', () => {
    const queue = queueFigures([
      { up: 1, ready: 3, delayed: 1, reserved: 2, oldest: 4, memory: 10 },
      { up: 2, ready: 9, delayed: 0, reserved: 2, oldest: 7, memory: 12 },
    ])
    assert.deepEqual(queue, { depth_peak: 11, ready_peak: 9, delayed_peak: 1, reserved_peak: 2, oldest_peak_seconds: 7, memory_peak: 12 })

    const database = databaseFigures([
      { up: 1, connections: 8, running: 2, lock_waits_now: 0, lock_waits: 10, lock_wait_ms: 100, deadlocks: 0, lock_timeouts: 0, questions: 1000, slow_queries: 0, waiting: 3, oldest_waiting: 1, accepted: 5, payments: 1 },
      { up: 3, connections: 12, running: 5, lock_waits_now: 3, lock_waits: 14, lock_wait_ms: 180, deadlocks: 1, lock_timeouts: 0, questions: 3000, slow_queries: 0, waiting: 9, oldest_waiting: 4, accepted: 25, payments: 3 },
    ])
    assert.equal(database.connections_peak, 12)
    assert.equal(database.lock_waits, 4)
    assert.equal(database.lock_wait_ms, 80)
    assert.equal(database.deadlocks, 1)
    assert.equal(database.queries_per_second, 1000)
    assert.equal(database.accepted_per_second, 10)
    assert.equal(database.waiting_peak, 9)
  })

  it('give the deliveries: those delivered a second, the peak of those pending, and those that failed in the window', () => {
    const database = databaseFigures([
      { up: 10, delivered: 100, delivery_pending: 4, delivery_failed: 0 },
      { up: 12, delivered: 110, delivery_pending: 40, delivery_failed: 1 },
      { up: 14, delivered: 130, delivery_pending: 12, delivery_failed: 3 },
    ])

    assert.equal(database.delivered_per_second, 7.5)
    assert.equal(database.delivery_pending_peak, 40)
    assert.equal(database.delivery_failed, 3)
  })
})

describe('the steps', () => {
  const step = (label, rate, breaks, measured = true, stopped = [], unknown = []) => ({ label, rate, measured, breaks, stopped, unknown })

  it('do not take a step whose DIAN objective is unknown for one that held them, and go on to the step that breaks one', () => {
    const verdict = stepsVerdict([step('step-01', 4, []), step('step-02', 8, []), step('step-03', 16, [], true, [], ['dian']), step('step-04', 32, ['availability'], true, [], ['dian'])])

    assert.equal(verdict.last_holding.label, 'step-02')
    assert.deepEqual(verdict.unknown.map((each) => each.label), ['step-03'])
    assert.equal(verdict.breaking.label, 'step-04')
    assert.equal(verdict.first_holds, true)
  })

  it('tell nothing of the first step when it did not break an objective but a container stopped during it, or its DIAN objective is unknown', () => {
    assert.equal(stepsVerdict([step('step-01', 4, [], true, [{ name: 'mail-1', last_seen: 60 }])]).first_holds, null)
    assert.equal(stepsVerdict([step('step-01', 4, [], true, [], ['dian'])]).first_holds, null)
  })

  it('end at a step during which a container of the stack stopped, even when every objective held: the stack is no longer the one measured', () => {
    const verdict = stepsVerdict([step('step-01', 4, []), step('step-02', 8, []), step('step-03', 16, [], true, [{ name: 'mail-1', last_seen: 300 }]), step('step-04', 32, ['dian'])])

    assert.equal(verdict.last_holding.label, 'step-02')
    assert.equal(verdict.breaking, null)
    assert.equal(verdict.stopped.label, 'step-03')
    assert.equal(verdict.first_holds, true)
  })

  it('end at the first step that breaks an objective, after the last one that held them all', () => {
    const verdict = stepsVerdict([step('step-01', 5, []), step('step-02', 10, []), step('step-03', 20, ['latency', 'dian'])])

    assert.equal(verdict.last_holding.label, 'step-02')
    assert.equal(verdict.breaking.label, 'step-03')
    assert.deepEqual(verdict.breaking.breaks, ['latency', 'dian'])
    assert.equal(verdict.first_holds, true)
  })

  it('say when no step broke an objective with what k6 could send', () => {
    const verdict = stepsVerdict([step('step-01', 5, []), step('step-02', 10, [], false)])

    assert.equal(verdict.last_holding.label, 'step-01')
    assert.equal(verdict.breaking, null)
    assert.equal(verdict.not_measured.label, 'step-02')
  })

  it('call a step that broke an objective the breaking one, even when k6 could not send all its arrivals', () => {
    const verdict = stepsVerdict([step('step-01', 5, []), step('step-02', 10, ['latency'], false)])

    assert.equal(verdict.last_holding.label, 'step-01')
    assert.equal(verdict.breaking.label, 'step-02')
    assert.equal(verdict.not_measured, null)
  })

  it('fail the list of steps when its first step does not hold', () => {
    assert.equal(stepsVerdict([step('step-01', 5, ['availability'])]).first_holds, false)
  })

  /** A step whose chain kept up (true), fell behind (false) or is unknown (null). */
  const paced = (label, rate, keepsUp, overrides = {}) => ({ ...step(label, rate, []), chain: { keeps_up: keepsUp }, ...overrides })

  it('give the last step at which the chain kept up and the first at which it fell behind, and go on to the step that breaks an objective', () => {
    const verdict = stepsVerdict([
      paced('step-01', 4, true),
      paced('step-02', 8, true),
      paced('step-03', 16, true),
      paced('step-04', 32, false),
      paced('step-05', 64, false),
      paced('step-06', 128, false, { breaks: ['latency', 'dian'], measured: false }),
    ])

    assert.equal(verdict.keeping_up.label, 'step-03')
    assert.equal(verdict.falling_behind.label, 'step-04')
    assert.equal(verdict.last_holding.label, 'step-05')
    assert.equal(verdict.breaking.label, 'step-06')
  })

  it('give as the sustained rate\'s step the last at which the chain kept up and every objective held', () => {
    const verdict = stepsVerdict([paced('step-01', 4, true), paced('step-02', 8, true), paced('step-03', 16, true), paced('step-04', 32, false), paced('step-05', 64, false, { breaks: ['dian'] })])
    // The objectives broke before the chain fell behind: the step that broke one is not it, though the chain kept up.
    const early = stepsVerdict([paced('step-01', 4, true), paced('step-02', 8, true, { breaks: ['availability'] })])
    // A step whose DIAN objective is unknown is not it, nor one whose chain is unknown; the steps after them can be.
    const unknown = stepsVerdict([paced('step-01', 4, true), paced('step-02', 8, true, { unknown: ['dian'] }), paced('step-03', 16, null), paced('step-04', 32, true), paced('step-05', 64, false, { breaks: ['dian'] })])

    assert.equal(verdict.steady.label, 'step-03')
    assert.equal(early.steady.label, 'step-01')
    assert.equal(early.keeping_up.label, 'step-02')
    assert.equal(unknown.steady.label, 'step-04')
    assert.equal(unknown.keeping_up.label, 'step-04')
    assert.equal(unknown.falling_behind.label, 'step-05')
    assert.equal(stepsVerdict([paced('step-01', 4, false, { breaks: ['dian'] })]).steady, null)
  })

  it('take a step k6 could not send as one at which the chain fell behind when it did, never as one at which it kept up, and leave out the chain of a step during which a container stopped', () => {
    const behind = stepsVerdict([paced('step-01', 4, true), paced('step-02', 8, false, { measured: false })])
    const unsent = stepsVerdict([paced('step-01', 4, true), paced('step-02', 8, true, { breaks: ['latency'], measured: false })])
    const stopped = stepsVerdict([paced('step-01', 4, true), paced('step-02', 8, false, { stopped: [{ name: 'mail-1', last_seen: 120 }] })])

    assert.equal(behind.keeping_up.label, 'step-01')
    assert.equal(behind.falling_behind.label, 'step-02')
    assert.equal(unsent.keeping_up.label, 'step-01')
    assert.equal(unsent.falling_behind, null)
    assert.equal(stopped.keeping_up.label, 'step-01')
    assert.equal(stopped.falling_behind, null)
  })
})

describe('what the steps print at their end', () => {
  /** A step of 60 seconds at a rate, every arrival sent, whose chain kept up with 2 documents on their way at its end. */
  const run = (label, rate, overrides = {}) => ({
    label,
    rate,
    seconds: 60,
    measured: true,
    breaks: [],
    unknown: [],
    stopped: [],
    k6: { iterations: rate * 60, unsent: 0 },
    unsent: { holds: true, unsent: 0, arrivals: rate * 60 },
    chain: { issued: rate * 15, accepted: rate * 15 - 2, share: (rate * 15 - 2) / (rate * 15), waiting: 2, keeps_up: true },
    ...overrides,
  })
  const behind = (issued, accepted, waiting) => ({ chain: { issued, accepted, share: accepted / issued, waiting, keeps_up: false } })
  const steps = [
    run('step-01', 4),
    run('step-02', 8),
    run('step-03', 16),
    run('step-04', 32, behind(473, 328, 153)),
    run('step-05', 64, behind(944, 274, 820)),
    run('step-06', 128, { ...behind(1878, 249, 2455), breaks: ['latency', 'dian'], measured: false, k6: { iterations: 7537, unsent: 143 }, unsent: { holds: false, unsent: 143, arrivals: 7680 } }),
  ]
  const printed = stepsLines(stepsVerdict(steps), CONFIG)

  it('name the step that broke an objective with the rate k6 sent, when it could not send all its arrivals', () => {
    assert.equal(printed[0], 'steps: the last step that held every objective: step-05; the first that broke one: step-06 (latency and dian), at which k6 sent 7537 of its 7680 arrivals, 125.6 a second')
    assert.equal(stepsLines(stepsVerdict(steps.slice(0, 3).concat(run('step-04', 32, { breaks: ['availability'] }))), CONFIG)[0], 'steps: the last step that held every objective: step-03; the first that broke one: step-04 (availability)')
  })

  it('say up to which step the chain kept up and at which it fell behind, with what the DIAN accepted of what was issued and what waited at its end', () => {
    assert.equal(printed[1], 'steps: the chain kept up to step-03, 16 a second; it fell behind at step-04, 32 a second: the DIAN accepted 328 of the 473 documents issued during it (69.34%), and 153 were waiting at its end')
    assert.equal(stepsLines(stepsVerdict(steps.slice(0, 3).concat(run('step-04', 32, { breaks: ['latency'] }))), CONFIG)[1], 'steps: the chain kept up to step-04, 32 a second, and fell behind at no step')
    assert.equal(stepsLines(stepsVerdict([run('step-01', 4, { ...behind(60, 20, 40), breaks: ['dian'] })]), CONFIG)[1], 'steps: the chain kept up at no step; it fell behind at step-01, 4 a second: the DIAN accepted 20 of the 60 documents issued during it (33.33%), and 40 were waiting at its end')
  })

  it('give the sustained rate by its rule, beside the rate config.json runs it at', () => {
    const other = { ...CONFIG, scenarios: { ...CONFIG.scenarios, sustained: { ...CONFIG.scenarios.sustained, rate: 32 } } }

    assert.equal(printed[2], 'steps: the last step at which the chain kept up and every objective held: step-03, so the sustained rate by its rule is 16 a second; config.json runs the sustained scenario at that rate')
    assert.equal(stepsLines(stepsVerdict(steps), other)[2], 'steps: the last step at which the chain kept up and every objective held: step-03, so the sustained rate by its rule is 16 a second; config.json runs the sustained scenario at 32 a second, not at that rate')
    assert.equal(stepsLines(stepsVerdict([run('step-01', 4, { ...behind(60, 20, 40), breaks: ['dian'] })]), CONFIG)[2], 'steps: no step held every objective with the chain keeping up, so the rule gives no sustained rate; config.json runs the sustained scenario at 16 a second')
  })
})

describe('the plan', () => {
  it('gives the wait\'s cap, the seconds of a run and its rates', () => {
    assert.deepEqual(plan(CONFIG, 'steps'), [CONFIG.drain_seconds, CONFIG.scenarios.steps.seconds, ...CONFIG.scenarios.steps.rates])
    assert.deepEqual(plan(CONFIG, 'sustained'), [CONFIG.drain_seconds, CONFIG.scenarios.sustained.seconds, CONFIG.scenarios.sustained.rate])
    assert.deepEqual(plan(CONFIG, 'smoke'), [CONFIG.drain_seconds, CONFIG.scenarios.smoke.seconds, CONFIG.scenarios.smoke.rate])
    assert.throws(() => plan(CONFIG, 'other'))
  })
})
