// The setup of the load test, in k6 (scripts/load.sh runs it once a scenario, before the measurement): everything the
// load needs, created over HTTP with what the product already offers, as a new customer of the product would do it.
//
// With the web app's session (Sanctum, from the origin the API accepts for sign-in): it registers a synthetic company
// set in Medellín and its owner, saves the DIAN settings of the test environment, generates a test certificate, adds an
// invoice numbering range of its own, and creates the API keys, each with the highest limit the API allows. With a key,
// as the load does: the customers, the items, and the invoices the payments go to, issued so the chain can take them
// to the simulator before the measurement starts. Every name says it is synthetic.
//
// It writes the setup to /work/setup.json, in a volume of the load's compose project that goes away with it: the keys
// never reach the repository's folder. The run's folder gets setup.json without the keys.
import http from 'k6/http'
import { fail } from 'k6'

const config = JSON.parse(open('/load/config.json'))
const OUT = __ENV.LOAD_OUT
const API = 'http://api:8000'
// The origin of the web app, which the API accepts for session sign-in (SANCTUM_STATEFUL_DOMAINS).
const ORIGIN = 'http://localhost:8601'
const NIT = '981234567'

export const options = {
  scenarios: { setup: { executor: 'shared-iterations', vus: 1, iterations: 1 } },
  setupTimeout: '20m',
  summaryTrendStats: ['count'],
}

/** The response when its status is one of those expected; otherwise the run stops with both. */
function expect(response, expected, what) {
  const statuses = [expected].flat()

  if (!statuses.includes(response.status)) {
    fail(`${what}: expected ${statuses.join(' or ')}, got ${response.status}: ${String(response.body ?? '').slice(0, 500)}`)
  }

  return response
}

/** Hexadecimal digits from random bytes, new on each run: the owner's password and the range's technical key. */
function randomHex(bytes) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The date in Colombia (UTC-5, no daylight saving time), plus some days. */
function colombianDate(days = 0) {
  return new Date(Date.now() - 5 * 3600 * 1000 + days * 86400 * 1000).toISOString().slice(0, 10)
}

const pad = (number) => String(number).padStart(2, '0')

export function setup() {
  const pageHeaders = { Origin: ORIGIN, Referer: `${ORIGIN}/`, Accept: 'application/json', 'Accept-Language': 'en' }
  expect(http.get(`${API}/sanctum/csrf-cookie`, { headers: pageHeaders }), 204, 'CSRF cookie')
  const jar = http.cookieJar()

  /** A request of the web app: the session's cookies, its CSRF token and, once known, the company. */
  const panel = (method, path, body, company) => http.request(method, `${API}/api/v1${path}`, body === null ? null : JSON.stringify(body), {
    headers: {
      ...pageHeaders,
      'Content-Type': 'application/json',
      'X-XSRF-TOKEN': decodeURIComponent((jar.cookiesForURL(API)['XSRF-TOKEN'] ?? [''])[0]),
      ...(company ? { 'X-Company-Id': company } : {}),
    },
    responseType: 'text',
  })

  const registered = expect(panel('POST', '/auth/register', {
    name: 'Load test owner (synthetic)',
    email: 'owner@load-test.example',
    password: randomHex(16),
    company: {
      name: 'Load test company (synthetic)',
      legal_name: 'Load Test Company S.A.S. (synthetic)',
      identification_number: NIT,
      organization_type: '1',
      tax_scheme: '01',
      fiscal_responsibilities: ['O-13'],
      email: 'billing@load-test.example',
      address: 'Carrera 43A # 1-50, El Poblado',
      municipality_code: '05001',
      document_language: 'en',
    },
  }), 201, 'register')
  const company = registered.json('data.companies.0.id')

  expect(panel('PATCH', '/dian-settings', {
    environment: 2,
    software_id: '5f2c9a6e-1b3d-4c7a-9e8f-0a1b2c3d4e5f',
    software_pin: '20261',
    test_set_id: '7d3e1f20-6a4b-4c8d-9e0f-1a2b3c4d5e6f',
  }, company), [200, 201], 'DIAN settings')
  expect(panel('POST', '/dian-settings/certificate/test', null, company), 201, 'test certificate')
  const numbering = expect(panel('POST', '/number-templates', {
    document_type: 'invoice',
    prefix: 'LOAD',
    from_number: 1,
    to_number: 99999999,
    next_number: 1,
    resolution_number: '18760000001',
    resolution_date: colombianDate(-30),
    valid_from: colombianDate(-30),
    valid_to: colombianDate(335),
    technical_key: randomHex(20),
    is_default: true,
  }, company), 201, 'numbering range')

  const keys = []
  for (let index = 1; index <= config.keys.count; index++) {
    const created = expect(panel('POST', '/api-keys', {
      name: `Load test key ${pad(index)}`,
      level: 'read_write',
      rate_limit_per_minute: config.keys.rate_limit_per_minute,
    }, company), 201, `API key ${index}`)
    keys.push(created.json('data.key'))
  }

  /** A request of the API with the first key. */
  const api = (method, path, body, status, what) => expect(http.request(method, `${API}/api/v1${path}`, body === null ? null : JSON.stringify(body), {
    headers: { Authorization: `Bearer ${keys[0]}`, Accept: 'application/json', 'Content-Type': 'application/json', 'Accept-Language': 'en' },
    responseType: 'text',
  }), status, what)

  const taxes = api('GET', '/taxes?per_page=100', null, 200, 'taxes').json('data')
  const vat = taxes.find((tax) => tax.dian_code === '01' && Number(tax.rate) === 19)

  if (vat === undefined) {
    fail('no VAT of 19% among the taxes of the new company')
  }

  const items = []
  for (let index = 1; index <= config.items; index++) {
    items.push(api('POST', '/items', {
      code: `LOAD-${pad(index)}`,
      name: `Monthly service ${pad(index)} (synthetic)`,
      type: 'service',
      unit_code: '94',
      unit_price: `${100000 * index}.00`,
      tax_id: vat.id,
    }, 201, `item ${index}`).json('data.id'))
  }

  const contacts = []
  for (let index = 1; index <= config.customers; index++) {
    contacts.push(api('POST', '/contacts', {
      organization_type: '1',
      identification_type: '31',
      identification_number: `9700000${pad(index)}`,
      legal_name: `Customer ${pad(index)} S.A.S. (synthetic)`,
      tax_scheme: '01',
      fiscal_responsibilities: ['R-99-PN'],
      email: `customer${pad(index)}@load-test.example`,
      address: `Calle 10 # ${index}-20, Medellín`,
      municipality_code: '05001',
    }, 201, `customer ${index}`).json('data.id'))
  }

  const pool = []
  for (let index = 0; index < config.pool.invoices; index++) {
    const contact = contacts[index % contacts.length]
    const draft = api('POST', '/invoices', {
      contact_id: contact,
      payment_form: '2',
      payment_means_code: '47',
      due_date: colombianDate(30),
      lines: [{ description: 'Annual service contract (synthetic)', quantity: '1', unit_price: config.pool.unit_price, tax_id: vat.id }],
    }, 201, `invoice ${index + 1} of the payments`).json('data.id')
    api('POST', `/invoices/${draft}/issue`, null, 200, `issue of invoice ${index + 1} of the payments`)
    pool.push({ id: draft, contact })
  }

  return {
    company: { id: company, nit: NIT },
    numbering: numbering.json('data.id'),
    keys,
    vat: vat.id,
    items,
    contacts,
    pool,
  }
}

export default function () {}

export function handleSummary(data) {
  const setup = data.setup_data

  // The setup stopped: k6 already printed why, and exits with an error.
  if (setup === undefined || setup === null) {
    return { stdout: 'load: the setup did not finish.\n' }
  }

  const shared = { ...setup, keys: setup.keys.length }

  return {
    '/work/setup.json': JSON.stringify(setup),
    [`${OUT}/setup.json`]: JSON.stringify({ ...shared, key_limit_per_minute: config.keys.rate_limit_per_minute }, null, 2),
    stdout: `load: the setup created company ${NIT}, ${setup.keys.length} keys, ${setup.items.length} items, ${setup.contacts.length} customers and ${setup.pool.length} invoices for the payments.\n`,
  }
}
