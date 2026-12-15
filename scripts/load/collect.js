// What the product check needs, in k6 (scripts/load.sh runs it once a scenario, after the chain has finished): every
// invoice and every payment of the load's company and its numbering ranges, read through the API with the setup's
// first key, page by page, and the documents the DIAN simulator holds for the company's NIT, read through the
// simulator's admin API. It keeps the fields the check reads, in collected.json in the run's folder.
import http from 'k6/http'
import { fail } from 'k6'

const prepared = JSON.parse(open('/work/setup.json'))
const OUT = __ENV.LOAD_OUT
const API = 'http://api:8000/api/v1'
const SIMULATOR = 'http://simulator:8602'

export const options = {
  scenarios: { collect: { executor: 'shared-iterations', vus: 1, iterations: 1 } },
  setupTimeout: '20m',
  summaryTrendStats: ['count'],
}

function get(url, headers, what) {
  const response = http.get(url, { headers, responseType: 'text', timeout: '60s' })

  if (response.status !== 200) {
    fail(`${what}: expected 200, got ${response.status}: ${String(response.body ?? '').slice(0, 500)}`)
  }

  return response.json()
}

/** Every row of a list of the API, 100 a page. */
function all(path, what) {
  const headers = { Authorization: `Bearer ${prepared.keys[0]}`, Accept: 'application/json' }
  const rows = []

  for (let page = 1; ; page++) {
    const body = get(`${API}${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`, headers, `${what}, page ${page}`)
    rows.push(...body.data)

    if (body.data.length < 100 || (body.meta?.last_page !== undefined && page >= body.meta.last_page)) {
      return rows
    }
  }
}

export function setup() {
  // The moment the reading began, in seconds of the clock: a document still on its way then is outside the DIAN
  // objective only when more than the objective's time had passed since its issue (e2e/load/summary.mjs).
  const readFrom = Date.now() / 1000
  const invoices = all('/invoices', 'invoices').map((invoice) => ({
    id: invoice.id,
    status: invoice.status,
    prefix: invoice.prefix,
    number: invoice.number,
    full_number: invoice.full_number,
    cufe: invoice.cufe,
    issued_at: invoice.issued_at,
    electronic: invoice.electronic === null ? null : {
      status: invoice.electronic.status,
      final: invoice.electronic.final,
      run: invoice.electronic.run,
      attempt: invoice.electronic.attempt,
      responded_at: invoice.electronic.result?.responded_at ?? null,
    },
    total: invoice.totals?.total ?? null,
    paid_amount: invoice.paid_amount,
    receivable_amount: invoice.receivable_amount,
  }))
  const payments = all('/payments', 'payments').map((payment) => ({
    id: payment.id,
    number: payment.number,
    full_number: payment.full_number,
    reference: payment.reference,
    amount: payment.amount,
    status: payment.status,
  }))
  const numberings = all('/number-templates', 'numbering ranges').map((numbering) => ({
    id: numbering.id,
    document_type: numbering.document_type,
    prefix: numbering.prefix,
    from_number: numbering.from_number,
    to_number: numbering.to_number,
    next_number: numbering.next_number,
  }))
  const simulator = get(`${SIMULATOR}/admin/documents?nit=${prepared.company.nit}`, { 'X-Simulator-Token': __ENV.SIMULATOR_TOKEN, Accept: 'application/json' }, 'the simulator\'s documents')
    .documents.map((document) => ({
      cufe: document.cufe,
      kind: document.kind ?? 'invoice',
      number: document.number,
      status: document.status,
      submissions: document.submissions,
      rules: document.rules,
    }))

  return { read_from: readFrom, invoices, payments, numberings, simulator }
}

export default function () {}

export function handleSummary(data) {
  const collected = data.setup_data

  // The reading stopped: k6 already printed why, and exits with an error.
  if (collected === undefined || collected === null) {
    return { stdout: 'load: what the product check reads could not be read.\n' }
  }

  return {
    [`${OUT}/collected.json`]: JSON.stringify(collected),
    stdout: `load: read ${collected.invoices.length} invoices, ${collected.payments.length} payments and ${collected.simulator.length} documents of the simulator.\n`,
  }
}
