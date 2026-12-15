// The load test's summary (scripts/load.sh runs it in the browser tooling's image, with load-results/ at /results):
//
//   node load/summary.mjs plan <scenario folder> <scenario>   the drain's cap, the seconds of a run and its rates
//   node load/summary.mjs step <scenario folder> <step>       a step's verdict during the steps: exit 0 when it holds
//                                                             every objective, 1 when it breaks one or k6 could not send
//                                                             its rate, 2 when the load itself went wrong
//   node load/summary.mjs scenario <scenario folder>          summary.json, with the product check (check.mjs): exit 0
//                                                             when the scenario passed
//
// Its rules: percentiles by nearest rank over the requests k6 measured (its monotonic timings, so the clock does not
// touch them); the three objectives of docs/observability.md, with the figures config.json gives them: availability
// (a 5xx or no response is against it, a 4xx is not), latency (any response within the second; no response is late)
// and the time from issue to the DIAN's response (from the times the product stores, to the second, of every invoice
// the load created that the API lists as issued; a failed document is outside it, and one still on its way when read
// is outside it once the objective's time had passed since its issue, and unknown before; during the steps, the early
// signal at a step's end judges it too); at most one arrival in a thousand left unsent by k6 in any run, else the run
// measured less load than it says; at most one client error (4xx) in a thousand requests, else the API refused what
// the load sent; and the clock: Redis's clock against the time since the machine started, sampled each second, with
// its drift and its jumps. A jump that falls inside a document's wait is discounted from it; one at its edge widens its
// error, and the waits the samplers read from the wall clock take the jumps around a run as theirs. Each sampler's
// gaps are counted. A share is written whole, and printed cut, never rounded up past an objective it missed.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkProduct } from './check.mjs'

/** A step of the clock against the time since start, beyond what the readings' uncertainty explains, is a jump. */
export const JUMP_SECONDS = 0.1

/** /proc/uptime counts hundredths of a second. */
const UPTIME_RESOLUTION = 0.01

/** The product stores the moment of issue and of the DIAN's response to the second. */
export const TIMESTAMP_RESOLUTION = 1

/** A share at or above its objective, allowing for floating point. */
const atLeast = (share, objective) => share !== null && share >= objective - 1e-12

/** The value with at least that share of the sorted values at or below it (nearest rank); null when there is none. */
export function percentile(sorted, share) {
  if (sorted.length === 0) {
    return null
  }

  return sorted[Math.min(sorted.length, Math.max(1, Math.ceil(share * sorted.length - 1e-9))) - 1]
}

/** Count, median, 95th and 99th percentiles and maximum. */
export function distribution(values) {
  const sorted = [...values].sort((a, b) => a - b)

  return { count: sorted.length, p50: percentile(sorted, 0.5), p95: percentile(sorted, 0.95), p99: percentile(sorted, 0.99), max: sorted.length === 0 ? null : sorted[sorted.length - 1] }
}

/** The requests by kind, each failure under its status code (or "no response" and k6's error code), and the totals. */
export function requestFigures(lines, objectives) {
  const kinds = {}
  const total = { sent: 0, answered: 0, no_response: 0, server_errors: 0, client_errors: 0, too_many_requests: 0, within_latency: 0 }
  const durations = {}

  for (const line of lines) {
    const kind = (kinds[line.kind] ??= { sent: 0, answered: 0, failed: {} })
    durations[line.kind] ??= []
    kind.sent++
    total.sent++

    if (line.s === 0) {
      const code = `no response${line.e ? ` (k6 error ${line.e})` : ''}`
      kind.failed[code] = (kind.failed[code] ?? 0) + 1
      total.no_response++
      continue
    }

    kind.answered++
    total.answered++
    durations[line.kind].push(line.ms)

    if (line.ms <= objectives.latency.milliseconds) {
      total.within_latency++
    }

    if (line.s >= 400) {
      kind.failed[line.s] = (kind.failed[line.s] ?? 0) + 1
    }

    if (line.s >= 500) {
      total.server_errors++
    } else if (line.s >= 400) {
      total.client_errors++

      if (line.s === 429) {
        total.too_many_requests++
      }
    }
  }

  for (const [name, kind] of Object.entries(kinds)) {
    const { p50, p95, p99, max } = distribution(durations[name])
    Object.assign(kind, { p50, p95, p99, max })
  }

  return { kinds, total }
}

/** The two objectives of the API over the requests' totals. */
export function objectiveFigures(total, objectives) {
  const share = (count) => (total.sent === 0 ? null : count / total.sent)
  const available = share(total.sent - total.server_errors - total.no_response)
  const fast = share(total.within_latency)

  return {
    availability: { share: available, holds: atLeast(available, objectives.availability.share) },
    latency: { share: fast, holds: atLeast(fast, objectives.latency.share) },
  }
}

/** What k6 left unsent: the arrivals it dropped for want of a free virtual user, against its limit. */
export function unsentFigures(k6, limit) {
  const arrivals = k6.iterations + k6.unsent
  const share = arrivals === 0 ? null : k6.unsent / arrivals

  return { arrivals, unsent: k6.unsent, share, holds: share !== null && share <= limit + 1e-12 }
}

/** The requests the API refused (4xx), against their limit. */
export function clientErrorFigures(total, limit) {
  const share = total.sent === 0 ? null : total.client_errors / total.sent

  return { count: total.client_errors, too_many_requests: total.too_many_requests, share, holds: share !== null && share <= limit + 1e-12 }
}

/** The moment of a queue sample by Redis's clock, in seconds, relative to a base second to keep the precision. */
const realOf = (sample, base = 0) => sample.s - base + sample.us / 1e6

/** The middle of the two readings of the time since start around Redis's clock, and half their distance. */
const middleOf = (sample) => (sample.up + (sample.up_after ?? sample.up)) / 2
const uncertaintyOf = (sample) => ((sample.up_after ?? sample.up) - sample.up) / 2 + UPTIME_RESOLUTION

/** Redis's clock against the time since the machine started: its drift over the samples, and its jumps. */
export function clockFigures(samples) {
  if (samples.length === 0) {
    return { samples: 0, gaps: 0, start: null, real_seconds: null, uptime_seconds: null, drift_seconds: null, slew_seconds: null, jumped_seconds: 0, jumps: [] }
  }

  const base = samples[0].s
  const jumps = []
  let gaps = 0

  for (let index = 1; index < samples.length; index++) {
    const before = samples[index - 1]
    const after = samples[index]
    const elapsed = middleOf(after) - middleOf(before)
    const deviation = realOf(after, base) - realOf(before, base) - elapsed

    if (elapsed > 2) {
      gaps++
    }

    if (Math.abs(deviation) > JUMP_SECONDS + uncertaintyOf(before) + uncertaintyOf(after)) {
      jumps.push({ before: realOf(before), after: realOf(after), seconds: deviation })
    }
  }

  const first = samples[0]
  const last = samples[samples.length - 1]
  const real = realOf(last, base) - realOf(first, base)
  const uptime = middleOf(last) - middleOf(first)
  const jumped = jumps.reduce((sum, jump) => sum + jump.seconds, 0)

  return {
    samples: samples.length,
    gaps,
    start: new Date(realOf(first) * 1000).toISOString(),
    real_seconds: real,
    uptime_seconds: uptime,
    drift_seconds: real - uptime,
    slew_seconds: real - uptime - jumped,
    jumped_seconds: jumped,
    jumps,
  }
}

/** The time since start at a moment of the clock, through the sample nearest to it. */
export function toUptime(samples, real) {
  let nearest = null

  for (const sample of samples) {
    if (nearest === null || Math.abs(realOf(sample) - real) < Math.abs(realOf(nearest) - real)) {
      nearest = sample
    }
  }

  return nearest === null ? null : middleOf(nearest) + real - realOf(nearest)
}

/** The seconds a sampler left out: the times more than two seconds passed between two of its lines. */
export function gapsOf(samples) {
  let gaps = 0

  for (let index = 1; index < samples.length; index++) {
    if (samples[index].up - samples[index - 1].up > 2) {
      gaps++
    }
  }

  return gaps
}

/**
 * The error of the waits the samplers read from the wall clock between two moments of the clock (the oldest job's and
 * the oldest document's, and the early signal of the DIAN objective): the size of the clock's jumps among them.
 */
export function wallClockError(jumps, from, to) {
  return jumps.filter((jump) => jump.after > from && jump.before < to).reduce((sum, jump) => sum + Math.abs(jump.seconds), 0)
}

/**
 * The time from issue to the DIAN's response of the documents, in seconds: issued_at and responded_at in seconds of the
 * clock, status the electronic status. A jump of the clock inside a document's wait is taken off it; one at its edge,
 * where the stored second cannot say on which side it fell, adds its size to the error. A failed document is outside
 * the objective. One still on its way when read, readAt being the moment the reading began, is outside it once more than
 * the objective's time had passed since its issue, and unknown before, or when the moment of the reading is not known.
 * share takes the unknown documents as outside the objective and share_at_most as within it: the objective holds when
 * share reaches it, breaks when share_at_most does not, and is unknown (null) between the two.
 */
export function dianFigures(documents, jumps, objective, readAt = null) {
  const times = []
  let within = 0
  let notAnswered = 0
  let unknown = 0
  let discounted = 0
  let error = TIMESTAMP_RESOLUTION

  /** The wait from one moment to another, with the jumps inside it taken off, and the size of those at its edges. */
  const waitOf = (from, to) => {
    let wait = to - from
    let edge = 0

    for (const jump of jumps) {
      if (from <= jump.before && jump.after <= to) {
        wait -= jump.seconds
        discounted++
      } else if (jump.after > from && jump.before < to) {
        edge += Math.abs(jump.seconds)
      }
    }

    return { wait, edge }
  }

  for (const document of documents) {
    if (!['accepted', 'rejected'].includes(document.status) || document.responded_at === null) {
      notAnswered++

      if (document.status === 'failed') {
        continue
      }

      // Outside the objective only when even the shortest wait the stored second and the jumps allow exceeds it.
      const { wait, edge } = readAt === null ? { wait: null, edge: 0 } : waitOf(document.issued_at, readAt)

      if (wait === null || wait - edge <= objective.seconds + TIMESTAMP_RESOLUTION) {
        unknown++
      }

      continue
    }

    const { wait: time, edge } = waitOf(document.issued_at, document.responded_at)
    error = Math.max(error, TIMESTAMP_RESOLUTION + edge)
    times.push(time)

    if (time <= objective.seconds) {
      within++
    }
  }

  const share = documents.length === 0 ? null : within / documents.length
  const shareAtMost = documents.length === 0 ? null : (within + unknown) / documents.length
  const holds = documents.length === 0 ? null : atLeast(share, objective.share) ? true : atLeast(shareAtMost, objective.share) ? null : false
  const { p50, p95, p99, max } = distribution(times)

  return { documents: documents.length, answered: times.length, not_answered: notAnswered, unknown, within, share, share_at_most: shareAtMost, holds, p50, p95, p99, max, error_seconds: error, discounted }
}

/**
 * The DIAN objective at the end of a step, from the database's samples during it: the documents still waiting and how
 * long the oldest has waited, and how long the chain would take to answer those waiting at the rate it answered during
 * the step. It breaks when the oldest has waited longer than the objective, or the estimate exceeds it, or nothing was
 * answered while documents wait.
 */
export function dianSignal(samples, objective) {
  if (samples.length < 2) {
    return { waiting: null, oldest_waiting_seconds: null, answered: null, rate: null, estimate_seconds: null, holds: null }
  }

  const first = samples[0]
  const last = samples[samples.length - 1]
  const answered = last.answered - first.answered
  const rate = answered / (last.up - first.up)
  const waiting = last.waiting
  const oldest = last.oldest_waiting ?? 0
  const estimate = waiting === 0 ? 0 : rate > 0 ? waiting / rate : null

  return { waiting, oldest_waiting_seconds: oldest, answered, rate, estimate_seconds: estimate, holds: oldest <= objective.seconds && estimate !== null && estimate <= objective.seconds }
}

/**
 * Each container of the load's project, the others together, and the machine, over the host sampler's lines. The
 * kernel counts a container's highest memory (memory.peak), the times it reached its limit and its kills for memory
 * since the container started, its setup included: peak_since_start and the counts *_since_start are those, and
 * limit_hits and oom_kills what the counts added during the window. The others' CPU is taken only between two samples
 * that count the same containers.
 */
export function containerFigures(samples) {
  const containers = {}
  const first = {}
  const busy = {}
  const others = { count: 0, memory_peak: 0, cpu_average: null }
  let othersBusy = 0
  let othersSeconds = 0
  const machine = { cpu_busy_average: null, cpu_busy_peak: null, memory_available_low_kb: null, load_peak: null }
  let machineBusy = 0
  let machineTicks = 0

  for (let index = 0; index < samples.length; index++) {
    const sample = samples[index]
    const previous = index > 0 ? samples[index - 1] : null
    const seconds = previous === null ? 0 : sample.up - previous.up

    for (const container of sample.containers) {
      const figures = (containers[container.name] ??= { memory_peak: 0, working_set_peak: 0, anon_peak: null, memory_limit: container.limit, peak_of_limit: null, peak_since_start: null, limit_hits: 0, limit_hits_since_start: 0, oom_kills: 0, oom_kills_since_start: 0, cpu_average: null, cpu_peak: null, pids_peak: null })
      first[container.name] ??= { limit_hits: container.limit_hits, oom_kills: container.oom_kills }
      busy[container.name] ??= { microseconds: 0, seconds: 0 }
      figures.memory_peak = Math.max(figures.memory_peak, container.memory)
      figures.working_set_peak = Math.max(figures.working_set_peak, container.memory - container.inactive_file)
      figures.anon_peak = container.anon === undefined || container.anon === null ? figures.anon_peak : Math.max(figures.anon_peak ?? 0, container.anon)
      figures.memory_limit = container.limit ?? figures.memory_limit
      figures.peak_since_start = container.peak === null ? figures.peak_since_start : Math.max(figures.peak_since_start ?? 0, container.peak)
      figures.limit_hits_since_start = Math.max(figures.limit_hits_since_start, container.limit_hits)
      figures.oom_kills_since_start = Math.max(figures.oom_kills_since_start, container.oom_kills)
      figures.pids_peak = container.pids === null ? figures.pids_peak : Math.max(figures.pids_peak ?? 0, container.pids)
      // The same container, not only the same name: each k6 run is a new container named k6-1.
      const before = previous?.containers.find((other) => other.name === container.name && other.id === container.id)

      if (before !== undefined && seconds > 0 && container.cpu_us >= before.cpu_us) {
        const used = container.cpu_us - before.cpu_us
        figures.cpu_peak = Math.max(figures.cpu_peak ?? 0, (used / (seconds * 1e6)) * 100)
        busy[container.name].microseconds += used
        busy[container.name].seconds += seconds
      }
    }

    others.count = Math.max(others.count, sample.others.count)
    others.memory_peak = Math.max(others.memory_peak, sample.others.memory)

    if (previous !== null && seconds > 0 && previous.others.count === sample.others.count && sample.others.cpu_us >= previous.others.cpu_us) {
      othersBusy += sample.others.cpu_us - previous.others.cpu_us
      othersSeconds += seconds
    }

    machine.memory_available_low_kb = Math.min(machine.memory_available_low_kb ?? Infinity, sample.machine.memory_available_kb)
    machine.load_peak = Math.max(machine.load_peak ?? 0, sample.machine.load[0])

    if (previous !== null) {
      const deltas = sample.machine.cpu_ticks.map((ticks, field) => ticks - previous.machine.cpu_ticks[field])
      const total = deltas.reduce((sum, ticks) => sum + ticks, 0)
      const idle = deltas[3] + deltas[4]

      if (total > 0) {
        machine.cpu_busy_peak = Math.max(machine.cpu_busy_peak ?? 0, (total - idle) / total)
        machineBusy += total - idle
        machineTicks += total
      }
    }
  }

  for (const [name, figures] of Object.entries(containers)) {
    figures.limit_hits = figures.limit_hits_since_start - first[name].limit_hits
    figures.oom_kills = figures.oom_kills_since_start - first[name].oom_kills
    figures.peak_of_limit = figures.memory_limit ? figures.memory_peak / figures.memory_limit : null
    figures.cpu_average = busy[name].seconds > 0 ? (busy[name].microseconds / (busy[name].seconds * 1e6)) * 100 : null
  }

  others.cpu_average = othersSeconds > 0 ? (othersBusy / (othersSeconds * 1e6)) * 100 : null
  machine.cpu_busy_average = machineTicks > 0 ? machineBusy / machineTicks : null

  return { containers, others, machine }
}

/** The containers that runs of k6, of the summary and of the storage's setup start and end: they are not the stack. */
const ONE_OFF = /^(k6|e2e|init)-/

/**
 * The containers of the stack that stopped by a moment (the time since start): each one of the first host sample that
 * is not in the last sample at or before that moment, with the last moment it was seen.
 */
export function stoppedContainers(samples, upTo) {
  const until = samples.filter((sample) => sample.up <= upTo)

  if (until.length === 0) {
    return []
  }

  const names = (sample) => new Set(sample.containers.map((container) => container.name))
  const now = names(until.at(-1))

  return [...names(until[0])].filter((name) => !ONE_OFF.test(name) && !now.has(name)).sort().map((name) => ({
    name,
    last_seen: until.filter((sample) => names(sample).has(name)).at(-1).up,
  }))
}

/** Why a container stopped, from its state at the end of the scenario (states.json, from docker inspect). */
export function stoppedText(stopped, states) {
  const state = states.find((each) => each.name === stopped.name)

  if (state === undefined) {
    return `${stopped.name} stopped, and no state of it was read`
  }

  return state.oom_killed ? `${stopped.name} stopped: the kernel killed it for memory (exit code ${state.exit_code})` : `${stopped.name} stopped with exit code ${state.exit_code}`
}

const peak = (samples, value) => (samples.length === 0 ? null : Math.max(...samples.map(value)))

/** The queue's peaks: its depth (ready, delayed and reserved), each part, the oldest ready job's wait and the memory. */
export function queueFigures(samples) {
  return {
    depth_peak: peak(samples, (sample) => sample.ready + sample.delayed + sample.reserved),
    ready_peak: peak(samples, (sample) => sample.ready),
    delayed_peak: peak(samples, (sample) => sample.delayed),
    reserved_peak: peak(samples, (sample) => sample.reserved),
    oldest_peak_seconds: peak(samples, (sample) => sample.oldest),
    memory_peak: peak(samples, (sample) => sample.memory),
  }
}

/** The database's peaks, and what its counters added between the first and the last sample. */
export function databaseFigures(samples) {
  if (samples.length === 0) {
    return {}
  }

  const first = samples[0]
  const last = samples[samples.length - 1]
  const seconds = last.up - first.up
  const known = (value) => value !== undefined && value !== null
  const added = (name) => (known(last[name]) && known(first[name]) ? last[name] - first[name] : null)
  const perSecond = (name) => (seconds > 0 && added(name) !== null ? added(name) / seconds : null)

  return {
    connections_peak: peak(samples, (sample) => sample.connections),
    running_peak: peak(samples, (sample) => sample.running),
    lock_waits_now_peak: peak(samples, (sample) => sample.lock_waits_now),
    lock_waits: added('lock_waits'),
    lock_wait_ms: added('lock_wait_ms'),
    deadlocks: added('deadlocks'),
    lock_timeouts: added('lock_timeouts'),
    slow_queries: added('slow_queries'),
    queries_per_second: perSecond('questions'),
    accepted_per_second: perSecond('accepted'),
    payments_per_second: perSecond('payments'),
    waiting_peak: peak(samples, (sample) => sample.waiting),
    oldest_waiting_peak_seconds: peak(samples, (sample) => sample.oldest_waiting ?? 0),
    delivered_per_second: perSecond('delivered'),
    delivery_pending_peak: peak(samples, (sample) => sample.delivery_pending ?? 0),
    delivery_failed: added('delivery_failed'),
  }
}

/**
 * Whether the first step held every objective: false when it broke one or k6 could not send its rate, and null when it
 * broke none but a container of the stack stopped during it, or its DIAN objective is unknown.
 */
function firstHolds(steps) {
  const first = steps[0]

  if (first === undefined || first.breaks.length > 0 || !first.measured) {
    return false
  }

  return (first.stopped ?? []).length > 0 || (first.unknown ?? []).length > 0 ? null : true
}

/**
 * The steps' verdict: the last step that held every objective; the first that broke one (also when k6 could not send
 * all its arrivals: the objective broke at less than its rate); the first during which a container of the stack
 * stopped, after which the stack is no longer the one measured, so the steps end there even when every objective held;
 * the first that k6 could not send while every objective held, where the load, not the product, reached its limit; and
 * the steps whose DIAN objective is unknown, which showed neither that they held every objective nor that they broke one.
 */
export function stepsVerdict(steps) {
  const first = firstHolds(steps)
  const unknown = []
  let lastHolding = null

  for (const step of steps) {
    const stopped = (step.stopped ?? []).length > 0

    if (step.breaks.length > 0 || stopped) {
      return { first_holds: first, last_holding: lastHolding, breaking: step.breaks.length > 0 ? step : null, stopped: stopped ? step : null, unknown, not_measured: null }
    }

    if (!step.measured) {
      return { first_holds: first, last_holding: lastHolding, breaking: null, stopped: null, unknown, not_measured: step }
    }

    if ((step.unknown ?? []).length > 0) {
      unknown.push(step)
      continue
    }

    lastHolding = step
  }

  return { first_holds: first, last_holding: lastHolding, breaking: null, stopped: null, unknown, not_measured: null }
}

/**
 * A run's verdict from its figures: the objectives it broke, the DIAN objective when the documents still on their way
 * when read could tip it, and whether k6 sent its rate. The early signal at a step's end judges the DIAN objective only
 * during the steps (bySignal), where the next step's load would lengthen the stored times of this one's documents; a
 * scenario that runs once is judged by the times the product stored, read after the chain finished.
 */
export function runVerdict({ availability, latency, signal, dian, unsent, bySignal }) {
  const breaks = [
    ...(availability.holds ? [] : ['availability']),
    ...(latency.holds ? [] : ['latency']),
    ...((bySignal && signal?.holds === false) || dian?.holds === false ? ['dian'] : []),
  ]
  const unknown = dian !== null && dian !== undefined && dian.documents > 0 && dian.holds === null && !breaks.includes('dian') ? ['dian'] : []

  return { breaks, unknown, measured: unsent.holds }
}

/**
 * The exit code of a step during the steps: 0 when it held every objective with the rate k6 sent and no container
 * stopped, 1 when it broke an objective, k6 could not send its rate or a container stopped, and 2 when the API refused
 * what the load sent (4xx), since the load then measured less work than it says.
 */
export function stepCode(run) {
  if (!run.client_errors.holds) {
    return 2
  }

  return run.measured && run.breaks.length === 0 && run.stopped.length === 0 ? 0 : 1
}

/**
 * Why a scenario failed; none when it passed. Any scenario: the product check, a container of the stack that stopped,
 * and more client errors than their limit. The steps: any step k6 could not send, a step whose DIAN objective is
 * unknown, and a first step that broke an objective. The others: k6 not sending the rate, and, when the scenario is
 * held to the objectives (the smoke scenario is not), an objective that broke or is unknown.
 */
export function scenarioReasons({ scenario, held, config, check, stopped, whole, runs, steps }) {
  const reasons = []
  const unsentText = (run, at) => `k6 left ${run.unsent.unsent} of ${run.unsent.arrivals} arrivals unsent${at}: more than ${config.unsent_limit * 1000} in a thousand, so it measured less load than it says`

  if (!check.passed) {
    reasons.push(`the product check failed: ${check.problems.join('; ')}`)
  }

  reasons.push(...stopped.map((container) => container.why))

  if (!whole.client_errors.holds) {
    reasons.push(`${whole.client_errors.count} client errors: more than ${config.client_error_limit * 1000} in a thousand requests`)
  }

  if (scenario === 'steps') {
    if (steps.first_holds === false) {
      reasons.push('the first step did not hold every objective: the list of steps starts too high')
    }

    reasons.push(...steps.unknown.map((step) => `the DIAN objective of ${step.label} is unknown: ${step.objectives.dian.unknown} of its documents were still on their way when read`))
    reasons.push(...runs.filter((run) => !run.unsent.holds).map((run) => unsentText(run, ` at ${run.label}`)))

    return reasons
  }

  if (!whole.unsent.holds) {
    reasons.push(unsentText(whole, ''))
  }

  if (held) {
    reasons.push(...whole.breaks.map((objective) => `the ${objective} objective broke`))

    if (whole.unknown.length > 0) {
      reasons.push(`the dian objective is unknown: ${whole.objectives.dian.unknown} documents were still on their way when read`)
    }
  }

  return reasons
}

/** A figure for summary.json: rounded to four decimals, except for a share, which stays whole next to its verdict. */
export function rounded(key, value) {
  if (typeof value !== 'number' || Number.isInteger(value) || key === 'share' || key === 'share_at_most') {
    return value
  }

  return Math.round(value * 1e4) / 1e4
}

/** A share as a percentage cut to two decimals: never rounded up past an objective it missed. */
export function percent(share) {
  return share === null || share === undefined ? 'n/a' : `${(Math.floor(share * 1e4 + 1e-9) / 100).toFixed(2)}%`
}

/** The numbers scripts/load.sh needs for a scenario: the drain's cap, the seconds of a run, then its rate or rates. */
export function plan(config, scenario) {
  const settings = config.scenarios[scenario]

  if (settings === undefined || !['steps', 'sustained', 'smoke'].includes(scenario)) {
    throw new Error(`no scenario ${scenario} in config.json`)
  }

  return [config.drain_seconds, settings.seconds, ...(scenario === 'steps' ? settings.rates : [settings.rate])]
}

// What follows reads and writes the run's files.

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))

/** The lines of a JSON Lines file that parse; a line cut short by an interruption is left out. */
function readLines(file) {
  if (!existsSync(file)) {
    return []
  }

  return readFileSync(file, 'utf8').split('\n').flatMap((line) => {
    try {
      return line.trim() === '' ? [] : [JSON.parse(line)]
    } catch {
      return []
    }
  })
}

/** The samples whose time since start falls in a window, with the one just before it as the baseline of counters. */
function within(samples, from, to) {
  const inside = samples.filter((sample) => sample.up >= from && sample.up <= to)
  const before = samples.filter((sample) => sample.up < from).at(-1)

  return before === undefined ? inside : [before, ...inside]
}

/** A run's window in seconds of the clock: from its first request's start to its last request's end. */
function windowOf(requests) {
  if (requests.length === 0) {
    return null
  }

  return { from: Math.min(...requests.map((line) => line.t)) / 1000, to: Math.max(...requests.map((line) => line.t + line.ms)) / 1000 }
}

/** Seconds of the clock of a time the API gives, such as 2026-12-15T15:00:02.000000Z; null for none. */
const secondsOf = (time) => (time === null || time === undefined ? null : Date.parse(time) / 1000)

/**
 * The documents of some requests: the invoices they created that the API lists as issued, whatever the response to
 * their issue, since the product may issue one while its client waits in vain. Their times as the API gives them.
 */
export function documentsOf(requests, invoices) {
  const ids = new Set(requests.filter((line) => line.kind === 'create' && line.s === 201 && line.id).map((line) => line.id))

  return invoices.filter((invoice) => ids.has(invoice.id) && invoice.issued_at !== null && invoice.issued_at !== undefined).map((invoice) => ({
    id: invoice.id,
    issued_at: secondsOf(invoice.issued_at),
    responded_at: secondsOf(invoice.electronic?.responded_at),
    status: invoice.electronic?.status ?? null,
  }))
}

/**
 * The moment the documents were read: when collect.js began to read them, or, for a run that did not keep it, the end
 * of the load, which came before the reading, so that a document still on its way is never taken as late too soon.
 */
export function readingMoment(collected, requests) {
  return collected.read_from ?? windowOf(requests)?.to ?? null
}

/**
 * Everything about one run of k6 (a step, or a scenario's only run), or about several together. bySignal: the early
 * signal at the run's end judges the DIAN objective, as it does during the steps.
 */
function runFigures({ config, label, rate, seconds, requests, k6, samples, jumps, invoices, readAt = null, bySignal = false }) {
  const objectives = config.objectives
  const window = windowOf(requests)
  const from = window === null ? 0 : toUptime(samples.queue, window.from)
  const to = window === null ? 0 : toUptime(samples.queue, window.to)
  const figures = requestFigures(requests, objectives)
  const unsent = unsentFigures(k6, config.unsent_limit)
  const clientErrors = clientErrorFigures(figures.total, config.client_error_limit)
  const api = objectiveFigures(figures.total, objectives)
  const signal = dianSignal(within(samples.database, from, to), objectives.dian)
  const dian = invoices === null ? null : dianFigures(documentsOf(requests, invoices), jumps, objectives.dian, readAt)
  const { breaks, unknown, measured } = runVerdict({ availability: api.availability, latency: api.latency, signal, dian, unsent, bySignal })
  const queue = queueFigures(within(samples.queue, from, to))
  const database = databaseFigures(within(samples.database, from, to))
  // The waits read from the wall clock reach back from the run's end to the oldest job's and document's start.
  const reach = Math.max(queue.oldest_peak_seconds ?? 0, database.oldest_waiting_peak_seconds ?? 0)
  const clockError = window === null ? 0 : wallClockError(jumps, window.from - reach, window.to)

  return {
    label,
    rate,
    seconds,
    window: window === null ? null : { from: new Date(window.from * 1000).toISOString(), to: new Date(window.to * 1000).toISOString(), uptime_from: from, uptime_to: to },
    k6,
    unsent,
    client_errors: clientErrors,
    requests: {
      kinds: figures.kinds,
      total: figures.total,
      sent_per_second: figures.total.sent / seconds,
      answered_per_second: figures.total.answered / seconds,
    },
    objectives: { availability: api.availability, latency: api.latency, dian, dian_signal: signal },
    measured,
    breaks,
    unknown,
    // The containers of the stack that had stopped by the end of the run, since the scenario started.
    stopped: stoppedContainers(samples.containers, to),
    containers: containerFigures(within(samples.containers, from, to)),
    queue,
    database,
    // The error of the early DIAN signal and of the oldest job's and document's waits: the clock's jumps among them.
    wall_clock_error_seconds: clockError,
  }
}

/** The labels of a scenario's runs of k6: step-01, step-02... or run. */
const runsOf = (folder) => readdirSync(folder).filter((name) => /^(step-\d+|run)$/.test(name) && existsSync(join(folder, name, 'k6.json'))).sort()

/** The samplers' lines of a scenario. */
function samplesOf(folder) {
  return {
    queue: readLines(join(folder, 'queue.ndjson')).sort((a, b) => a.up - b.up),
    database: readLines(join(folder, 'database.ndjson')).sort((a, b) => a.up - b.up),
    containers: readLines(join(folder, 'containers.ndjson')).sort((a, b) => a.up - b.up),
  }
}

/**
 * One line about a run: what k6 sent and, for a scenario held to the objectives, the objectives' shares. The smoke
 * scenario of CI is held to none: its line gives counts, and no share that would read as a measure.
 */
function describe(run, held = true) {
  const { availability, latency, dian, dian_signal: signal } = run.objectives
  const estimate = signal.estimate_seconds === null ? 'never at the step\'s rate' : `in about ${Math.round(signal.estimate_seconds)} s`
  const jumped = run.wall_clock_error_seconds > 0 ? `, the clock jumped ${run.wall_clock_error_seconds.toFixed(3)} s around it` : ''
  const stopped = `${run.stopped.map((container) => `, ${container.name} stopped`).join('')}${jumped}`

  if (!held) {
    const { sent, server_errors: serverErrors, no_response: noResponse, client_errors: clientErrors } = run.requests.total

    return `${run.label}: ${sent} requests, ${serverErrors} 5xx, ${noResponse} without a response, ${clientErrors} 4xx, ${run.unsent.unsent} of ${run.unsent.arrivals} arrivals unsent${stopped}`
  }

  const parts = [
    `${run.label} at ${run.rate} a second: ${run.requests.total.sent} requests`,
    `no 5xx ${percent(availability.share)}`,
    `within 1 s ${percent(latency.share)}`,
    dian === null
      ? `${signal.waiting ?? 'n/a'} documents waiting for the DIAN, answered ${estimate}`
      : dian.unknown > 0
        ? `answered by the DIAN within 5 minutes ${percent(dian.share)} to ${percent(dian.share_at_most)} (${dian.unknown} still on their way when read)`
        : `answered by the DIAN within 5 minutes ${percent(dian.share)}`,
    `${run.unsent.unsent} of ${run.unsent.arrivals} arrivals unsent`,
  ]

  const verdict = run.breaks.length > 0 ? `breaks ${run.breaks.join(' and ')}` : run.unknown.length > 0 ? `the ${run.unknown.join(' and ')} objective is unknown` : run.measured ? 'holds' : 'holds what k6 could send'
  const unsent = run.measured ? '' : ', and k6 could not send the rate'

  return `${parts.join(', ')}: ${verdict}${unsent}${stopped}`
}

/** The verdict of one step, during the steps, with the clock's jumps so far. */
function stepCommand(folder, label) {
  const config = readJson(join(folder, '..', 'config.json'))
  const k6 = readJson(join(folder, label, 'k6.json'))
  const samples = samplesOf(folder)
  const run = runFigures({ config, label, rate: k6.rate, seconds: k6.seconds, requests: readLines(join(folder, label, 'requests.ndjson')), k6, samples, jumps: clockFigures(samples.queue).jumps, invoices: null, bySignal: true })
  console.log(`load: ${describe(run)}`)

  if (!run.client_errors.holds) {
    console.error(`load: ${run.client_errors.count} requests answered 4xx (${run.client_errors.too_many_requests} of them 429): the API refused what the load sent, so it measured less work than it says.`)
  }

  return stepCode(run)
}

/** summary.json of a scenario, with the product check, and its verdict. */
function scenarioCommand(folder) {
  const scenario = folder.split('/').filter(Boolean).at(-1)
  const config = readJson(join(folder, '..', 'config.json'))
  const samples = samplesOf(folder)
  const clock = clockFigures(samples.queue)
  const collected = readJson(join(folder, 'collected.json'))
  const setup = readJson(join(folder, 'setup.json'))
  const labels = runsOf(folder)
  const requests = labels.flatMap((label) => readLines(join(folder, label, 'requests.ndjson')))
  const readAt = readingMoment(collected, requests)
  // During the steps, the early signal at each step's end judges its DIAN objective too; the whole is judged by the
  // stored times alone.
  const runs = labels.map((label) => {
    const k6 = readJson(join(folder, label, 'k6.json'))

    return runFigures({ config, label, rate: k6.rate, seconds: k6.seconds, requests: readLines(join(folder, label, 'requests.ndjson')), k6, samples, jumps: clock.jumps, invoices: collected.invoices, readAt, bySignal: scenario === 'steps' })
  })
  const k6 = runs.reduce((sum, run) => ({ iterations: sum.iterations + run.k6.iterations, unsent: sum.unsent + run.k6.unsent }), { iterations: 0, unsent: 0 })
  const whole = runFigures({ config, label: 'whole', rate: null, seconds: runs.reduce((sum, run) => sum + run.seconds, 0), requests, k6, samples, jumps: clock.jumps, invoices: collected.invoices, readAt })
  const check = checkProduct({ setup, paymentAmount: config.payment_amount, requests, collected, database: samples.database.at(-1) ?? {}, queue: samples.queue.at(-1) ?? {} })
  const held = config.scenarios[scenario].objectives !== false
  // The containers of the stack that stopped during the scenario, and why (docker inspect at its end).
  const states = existsSync(join(folder, 'states.json')) ? readJson(join(folder, 'states.json')) : []
  const stopped = stoppedContainers(samples.containers, Infinity).map((container) => ({ ...container, why: stoppedText(container, states) }))
  const steps = scenario === 'steps' ? stepsVerdict(runs) : null
  const reasons = scenarioReasons({ scenario, held, config, check, stopped, whole, runs, steps })
  // The seconds each sampler left out.
  const samplers = Object.fromEntries(Object.entries(samples).map(([name, lines]) => [name, { samples: lines.length, gaps: gapsOf(lines) }]))

  const run = existsSync(join(folder, '..', 'run.json')) ? readJson(join(folder, '..', 'run.json')) : {}
  const summary = {
    scenario,
    commit: run.commit ?? null,
    uncommitted_changes: run.uncommitted_changes ?? null,
    date: clock.start,
    machine: readJson(join(folder, 'machine.json')),
    limits: readJson(join(folder, 'limits.json')),
    settings: readJson(join(folder, 'settings.json')),
    setup,
    config: { mix: config.mix, keys: config.keys, objectives: config.objectives, scenario: config.scenarios[scenario], unsent_limit: config.unsent_limit, client_error_limit: config.client_error_limit },
    clock,
    samplers,
    runs,
    whole,
    steps: steps === null ? null : { first_holds: steps.first_holds, last_holding: steps.last_holding?.label ?? null, breaking: steps.breaking?.label ?? null, breaks: steps.breaking?.breaks ?? [], stopped: steps.stopped?.label ?? null, unknown: steps.unknown.map((step) => step.label), not_measured: steps.not_measured?.label ?? null },
    read_at: readAt === null ? null : new Date(readAt * 1000).toISOString(),
    stopped,
    states,
    check,
    passed: reasons.length === 0,
    reasons,
  }
  writeFileSync(join(folder, 'summary.json'), `${JSON.stringify(summary, rounded, 2)}\n`)

  for (const each of runs) {
    console.log(`load: ${describe(each, held)}`)
  }

  if (steps !== null) {
    const during = steps.stopped === null ? '' : `, during which ${steps.stopped.stopped.map((container) => container.name).join(' and ')} stopped`
    const end = steps.breaking !== null
      ? `the first that broke one: ${steps.breaking.label} (${steps.breaking.breaks.join(' and ')})${during}`
      : steps.stopped !== null
        ? `no step broke an objective before a container of the stack stopped: the steps ended at ${steps.stopped.label}${during}`
        : steps.not_measured !== null
          ? `no step broke an objective with what k6 could send: it could not send ${steps.not_measured.label}'s rate`
          : 'no step broke an objective'
    const unknown = steps.unknown.length === 0 ? '' : `; the DIAN objective is unknown at ${steps.unknown.map((step) => step.label).join(' and ')}`
    console.log(`load: steps: the last step that held every objective: ${steps.last_holding?.label ?? 'none'}${unknown}; ${end}`)
  }

  for (const container of stopped) {
    console.log(`load: ${container.why}`)
  }

  console.log(`load: clock: ${clock.jumps.length} jumps (${clock.jumped_seconds.toFixed(3)} s), drift ${clock.drift_seconds?.toFixed(3)} s over ${Math.round(clock.uptime_seconds ?? 0)} s; gaps in the samples: ${Object.entries(samplers).map(([name, { gaps }]) => `${name} ${gaps}`).join(', ')}`)
  console.log(`load: product check: ${check.passed ? 'passed' : 'FAILED'}: ${check.figures.invoices_accepted} of ${check.figures.invoices_issued} invoices accepted, ${check.figures.payments_recorded} payments, ${check.figures.resubmissions} resubmissions, ${check.figures.drafts} drafts`)
  console.log(`load: ${scenario}: ${summary.passed ? 'passed' : `FAILED: ${reasons.join('; ')}`}`)

  return summary.passed ? 0 : 1
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, folder, argument] = process.argv.slice(2)

  try {
    if (command === 'plan' && folder && argument) {
      console.log(plan(readJson(join(folder, '..', 'config.json')), argument).join(' '))
    } else if (command === 'step' && folder && argument) {
      process.exitCode = stepCommand(folder, argument)
    } else if (command === 'scenario' && folder) {
      process.exitCode = scenarioCommand(folder)
    } else {
      console.error('usage: node load/summary.mjs plan <scenario folder> <scenario> | step <scenario folder> <step> | scenario <scenario folder>')
      process.exitCode = 2
    }
  } catch (error) {
    console.error(`load: the summary failed: ${error.message}`)
    process.exitCode = 2
  }
}
