// The measured load of the load test, in k6 (scripts/load.sh runs it once for each step, or once for a scenario):
// operations of the mix of config.json at a constant arrival rate, LOAD_RATE a second for LOAD_SECONDS seconds. k6's
// constant-arrival-rate executor starts each operation on time whether or not the earlier ones have finished, so a slow
// response does not slow the load down; when every one of its virtual users is busy it leaves the arrival unsent and
// counts it, and e2e/load/summary.mjs holds that count to its limit.
//
// Each operation uses the next of the setup's keys in turn. Every request writes one line of JSON to k6's console
// output, which scripts/load.sh sends to requests.ndjson in the run's folder: what it was, when it started (Date.now(),
// in milliseconds), how long k6 measured it (its monotonic timings.duration: sending, waiting and receiving), its
// status (0 when no response came, with k6's error code), and what the product check needs: the invoice's id, and the
// payment's reference and the invoice it pays.
import http from 'k6/http'
import exec from 'k6/execution'

const config = JSON.parse(open('/load/config.json'))
const setup = JSON.parse(open('/work/setup.json'))
const RATE = Number(__ENV.LOAD_RATE)
const SECONDS = Number(__ENV.LOAD_SECONDS)
// The run's label, such as steps-03: it makes every idempotency key and payment reference of the scenario unique.
const LABEL = __ENV.LOAD_LABEL
const OUT = __ENV.LOAD_OUT
const API = 'http://api:8000/api/v1'
const PATTERN = config.mix.pattern
const PAYMENTS = PATTERN.filter((operation) => operation === 'pay').length
const TIMEOUT = `${config.request_timeout_seconds}s`

if (!(RATE > 0) || !(SECONDS > 0) || !LABEL || !OUT) {
  throw new Error('LOAD_RATE, LOAD_SECONDS, LOAD_LABEL and LOAD_OUT are required')
}

// Enough virtual users for operations that take up to ten seconds on average at the rate, and no more than k6 holds in
// its memory limit; preallocated, so none is created during the measurement unless responses slow down.
const VUS = Math.min(1000, Math.max(20, Math.ceil(RATE * 10)))

export const options = {
  discardResponseBodies: true,
  scenarios: {
    load: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      timeUnit: '1s',
      duration: `${SECONDS}s`,
      preAllocatedVUs: Math.min(VUS, Math.max(10, Math.ceil(RATE * 2))),
      maxVUs: VUS,
      gracefulStop: `${config.request_timeout_seconds * 2 + 5}s`,
    },
  },
  summaryTrendStats: ['count'],
  userAgent: 'dian-einvoice-load',
}

/** The date in Colombia (UTC-5, no daylight saving time), plus some days. */
function colombianDate(days = 0) {
  return new Date(Date.now() - 5 * 3600 * 1000 + days * 86400 * 1000).toISOString().slice(0, 10)
}

/** One request, and its line of the requests file. */
function send(kind, method, path, body, key, idempotencyKey, extra, keepBody = false) {
  const headers = { Authorization: `Bearer ${key}`, Accept: 'application/json', 'Accept-Language': 'en' }

  if (body !== null) {
    headers['Content-Type'] = 'application/json'
  }

  if (idempotencyKey !== null) {
    headers['Idempotency-Key'] = idempotencyKey
  }

  const started = Date.now()
  const response = http.request(method, `${API}${path}`, body === null ? null : JSON.stringify(body), {
    headers,
    timeout: TIMEOUT,
    tags: { kind },
    responseType: keepBody ? 'text' : 'none',
  })
  const line = { kind, t: started, ms: response.timings.duration, s: response.status, ...extra }

  if (response.status === 0) {
    line.e = response.error_code
  }

  if (kind === 'create' && response.status === 201) {
    line.id = response.json('data.id')
  }

  console.log(JSON.stringify(line))

  return { response, line }
}

// The invoice this virtual user issued last: the read operation reads it, as a client checks its status.
let lastInvoice = null

export default function () {
  const iteration = exec.scenario.iterationInTest
  const position = iteration % PATTERN.length
  const operation = PATTERN[position]
  const key = setup.keys[iteration % setup.keys.length]
  const tag = `${LABEL}-${iteration}`

  if (operation === 'issue') {
    const contact = setup.contacts[iteration % setup.contacts.length]
    const first = iteration % setup.items.length
    const { line } = send('create', 'POST', '/invoices', {
      contact_id: contact,
      payment_form: '2',
      payment_means_code: '47',
      due_date: colombianDate(30),
      lines: [
        { item_id: setup.items[first], quantity: String(1 + (iteration % 3)) },
        { item_id: setup.items[(first + 1) % setup.items.length], quantity: '1' },
      ],
    }, key, `${tag}-create`, { i: iteration }, true)

    if (line.id !== undefined) {
      lastInvoice = line.id
      send('issue', 'POST', `/invoices/${line.id}/issue`, null, key, `${tag}-issue`, { i: iteration, id: line.id })
    }

    return
  }

  if (operation === 'read') {
    const id = lastInvoice ?? setup.pool[iteration % setup.pool.length].id
    send('read', 'GET', `/invoices/${id}`, null, key, null, { i: iteration })

    return
  }

  if (operation === 'list') {
    send('list', 'GET', '/invoices?per_page=25', null, key, null, { i: iteration })

    return
  }

  // A payment: the payments go to the setup's invoices in turn, one after another across the pattern's payment slots.
  const ordinal = Math.floor(iteration / PATTERN.length) * PAYMENTS + PATTERN.slice(0, position).filter((name) => name === 'pay').length
  const invoice = setup.pool[ordinal % setup.pool.length]
  send('payment', 'POST', '/payments', {
    contact_id: invoice.contact,
    payment_date: colombianDate(),
    payment_means_code: '47',
    reference: tag,
    amount: config.payment_amount,
    allocations: [{ document_id: invoice.id, amount: config.payment_amount }],
  }, key, `${tag}-payment`, { i: iteration, ref: tag, doc: invoice.id })
}

export function handleSummary(data) {
  const count = (name) => data.metrics[name]?.values?.count ?? 0

  return {
    [`${OUT}/k6.json`]: JSON.stringify({
      label: LABEL,
      rate: RATE,
      seconds: SECONDS,
      iterations: count('iterations'),
      unsent: count('dropped_iterations'),
      requests: count('http_reqs'),
      vus_max: data.metrics.vus_max?.values?.max ?? null,
      duration_ms: data.state.testRunDurationMs,
    }, null, 2),
    stdout: `load: ${LABEL}: ${count('iterations')} operations sent at ${RATE} a second, ${count('dropped_iterations')} left unsent, ${count('http_reqs')} requests.\n`,
  }
}
