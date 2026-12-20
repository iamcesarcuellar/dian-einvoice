// docs/performance.md and its Spanish pair, their charts, and the README's sentence on the load test, from the runs
// make load-save keeps in scripts/load/runs (make load-report), and compared with them (make docs-check).
//
//   node load/report.mjs [--check] <root of the repository>
//
// The document's text is written by hand and carries no figure: every figure is in a block this script writes
// between its marks, from the saved runs, in both languages, and in the charts it draws (charts.mjs). It reads three
// runs: one saved as before, and two saved as after, the first of which by date gives the figures, and the second
// what repeats. Before it writes, it checks what the hand-written text says against the saved runs: where the chain
// falls behind, which step breaks which objective, and what the run before showed. When a saved run no longer bears
// that out, it writes nothing. With --check it writes nothing, and fails when a block, a chart or the README's sentence
// is not what it would write, when the text outside the blocks carries a figure, or when the hand-written text no
// longer holds.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chartsOf } from './charts.mjs'

/** Where the saved runs are. */
export const RUNS = 'scripts/load/runs'

/** The files this script writes, in each language. */
export const DOCUMENTS = { en: 'docs/performance.md', es: 'docs/es/performance.md' }
export const READMES = { en: 'README.md', es: 'README.es.md' }
export const ASSETS = { en: 'docs/assets', es: 'docs/assets/es' }

/** The blocks of the document, in their order, and the README's. */
export const BLOCKS = ['runs', 'setup', 'sustained', 'steps', 'chain', 'api', 'containers', 'before', 'repeat', 'clock', 'time', 'machine']
export const README_BLOCK = 'load'

/** The marks around a block. */
export const marksOf = (name) => ({
  start: `<!-- make load-report writes "${name}" from here: do not edit by hand -->`,
  end: `<!-- make load-report writes "${name}" up to here -->`,
})

/** Where a block's marks are in a text, when it holds each once and in order. */
function marksIn(text, name) {
  const { start, end } = marksOf(name)
  const once = (mark) => text.split(mark).length === 2
  const from = text.indexOf(start)
  const to = text.indexOf(end)

  return once(start) && once(end) && from < to ? { from: from + start.length, to } : null
}

/** The block a text holds between a name's marks, or null. */
export function blockIn(text, name) {
  const marks = marksIn(text, name)

  return marks === null ? null : text.slice(marks.from, marks.to).trim()
}

/** A text with a block written between its marks, or null when it does not hold them once each and in order. */
export function between(text, name, block) {
  const marks = marksIn(text, name)

  return marks === null ? null : `${text.slice(0, marks.from)}\n\n${block}\n\n${text.slice(marks.to)}`
}

/**
 * The figures of a document's text written by hand: outside its blocks, its comments, its language line, its code and
 * its links' targets. The same figures as the translations check reads: a number that does not touch a letter.
 */
export function strayFigures(text) {
  let rest = text

  for (const name of BLOCKS) {
    const marks = marksIn(rest, name)

    if (marks !== null) {
      rest = `${rest.slice(0, marks.from)}${rest.slice(marks.to)}`
    }
  }

  rest = rest
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/\]\([^)\s]*\)/g, '] ')
    .split('\n')
    .filter((line) => !/^(\*\*English\*\* · |\[English\])/.test(line))
    .join('\n')

  return [...rest.matchAll(/(?<![\p{L}\p{N}_.,])\d+(?:[.,]\d+)*(?![\p{L}\p{N}_])/gu)].map((match) => match[0])
}

// ---------------------------------------------------------------------------------------------------------------
// Figures in each language's notation.
// ---------------------------------------------------------------------------------------------------------------

const SEPARATORS = { en: [',', '.'], es: ['.', ','] }
const MONTHS = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
}

/** A number in a language's notation, rounded to at most a number of decimals, without trailing zeros. */
export function figure(value, language, decimals = 0) {
  const [thousands, decimal] = SEPARATORS[language]
  const [whole, part = ''] = (Math.round(value * 10 ** decimals) / 10 ** decimals).toFixed(decimals).split('.')
  const kept = part.replace(/0+$/, '')

  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, thousands)}${kept === '' ? '' : `${decimal}${kept}`}`
}

/** A share as a percentage with two decimals at most, rounded down: never more than was measured. */
export const percent = (share, language) => `${figure(Math.floor(share * 10000 + 1e-6) / 100, language, 2)} %`

/** Seconds, with one decimal at most. */
const seconds = (value, language) => `${figure(value, language, 1)} s`

/** Seconds rounded up to one decimal, for a bound: "within", "at most". */
const secondsUp = (value, language) => seconds(Math.ceil(value * 10 - 1e-9) / 10, language)

/** Milliseconds, as seconds from one second up. */
const milliseconds = (value, language) => (value >= 1000 ? seconds(value / 1000, language) : `${figure(value, language)} ms`)

/** Bytes in MiB, GiB and MB. */
const mebibytes = (bytes, language) => `${figure(bytes / 2 ** 20, language)} MiB`
const mebibytesUp = (bytes, language) => `${figure(Math.ceil(bytes / 2 ** 20 - 1e-9), language)} MiB`
const gibibytes = (bytes, language) => `${figure(bytes / 2 ** 30, language, 1)} GiB`
const megabytes = (bytes, language) => `${figure(bytes / 1e6, language, 1)} MB`

/** A CPU percentage of one processor as processors. */
const processors = (cpu, language) => (cpu === null ? '—' : figure(cpu / 100, language, 1))

/** A run's length in minutes and seconds. */
const minutes = (total) => `${Math.floor(total / 60)} min ${total % 60} s`

/** The day of a moment in Colombia (UTC−5, without daylight saving time). */
export function dateOf(iso, language) {
  const moment = new Date(Date.parse(iso) - 5 * 3600 * 1000)
  const [day, month, year] = [moment.getUTCDate(), MONTHS[language][moment.getUTCMonth()], moment.getUTCFullYear()]

  return language === 'en' ? `${day} ${month} ${year}` : `${day} de ${month} de ${year}`
}

/** A list in a language: a, b and c. */
function list(items, language) {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} ${language === 'en' ? 'and' : 'y'} ${items.at(-1)}`
}

/** The first letter in capitals. */
const capital = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

// ---------------------------------------------------------------------------------------------------------------
// The words of each language.
// ---------------------------------------------------------------------------------------------------------------

const WORDS = {
  en: {
    rate: (rate) => `${figure(rate, 'en')} operations a second`,
    objective: { availability: 'the availability objective', latency: 'the latency objective', dian: 'the DIAN objective' },
    short: { availability: 'availability', latency: 'latency', dian: 'DIAN' },
    kinds: { create: 'Create a draft', issue: 'Issue it', read: 'Read a document', list: 'List documents', payment: 'Record a payment' },
    containers: { 'api-1': 'the API\'s', 'db-1': 'the database\'s', 'mail-1': 'the local mailbox\'s', 'redis-1': 'Redis\'s', 'relay-1': 'the relay\'s', 'simulator-1': 'the simulator\'s', 'worker-1': 'the first worker\'s', 'worker-2': 'the second worker\'s', 'k6-1': 'k6\'s' },
    roles: { before: 'Before the fixes', main: 'After them: the figures on this page', repeat: 'After them: what repeats' },
    passed: 'Passed',
    failed: (reasons) => `Failed: ${list(reasons, 'en')}`,
    reasons: {
      breaks: (breaks) => `broke ${list(breaks, 'en')}`,
      stopped: (names) => `${list(names, 'en')} stopped`,
      check: 'the product check failed',
      ends: 'no step broke an objective',
      notMeasured: (rate) => `k6 could not send the step at ${rate}`,
    },
  },
  es: {
    rate: (rate) => `${figure(rate, 'es')} operaciones por segundo`,
    objective: { availability: 'el objetivo de disponibilidad', latency: 'el objetivo de latencia', dian: 'el objetivo de la DIAN' },
    short: { availability: 'disponibilidad', latency: 'latencia', dian: 'DIAN' },
    kinds: { create: 'Crear el borrador', issue: 'Emitirlo', read: 'Leer un documento', list: 'Listar documentos', payment: 'Registrar un pago' },
    containers: { 'api-1': 'el de la API', 'db-1': 'el de la base de datos', 'mail-1': 'el del buzón local', 'redis-1': 'el de Redis', 'relay-1': 'el del relay', 'simulator-1': 'el del simulador', 'worker-1': 'el del primer worker', 'worker-2': 'el del segundo worker', 'k6-1': 'el de k6' },
    roles: { before: 'Antes de los arreglos', main: 'Después: las cifras de esta página', repeat: 'Después: lo que se repite' },
    passed: 'Pasó',
    failed: (reasons) => `Falló: ${list(reasons, 'es')}`,
    reasons: {
      breaks: (breaks) => `rompió ${list(breaks, 'es')}`,
      stopped: (names) => `se detuvo ${list(names, 'es')}`,
      check: 'falló la revisión del producto',
      ends: 'ningún paso rompió un objetivo',
      notMeasured: (rate) => `k6 no alcanzó a enviar el paso de ${rate}`,
    },
  },
}

/** The objectives a step broke, in a language. */
const brokenOf = (breaks, language) => breaks.map((key) => WORDS[language].objective[key])

/** Why a scenario of a saved run failed, in a language, from its figures. */
function reasonsOf(scenario, language) {
  const words = WORDS[language].reasons
  const reasons = []
  const verdict = scenario.verdict

  if (verdict === null) {
    const breaks = scenario.runs.flatMap((run) => run.breaks)

    if (breaks.length > 0) {
      reasons.push(words.breaks(brokenOf([...new Set(breaks)], language)))
    }
  } else if (verdict.breaking === null && verdict.stopped === null && verdict.not_measured === null) {
    reasons.push(words.ends)
  } else if (verdict.not_measured !== null) {
    reasons.push(words.notMeasured(WORDS[language].rate(scenario.runs.find((run) => run.label === verdict.not_measured).rate)))
  }

  if (scenario.stopped.length > 0) {
    reasons.push(words.stopped(scenario.stopped.map((container) => container.name)))
  }

  if (!scenario.check.passed) {
    reasons.push(words.check)
  }

  return reasons
}

/** A scenario's verdict, in a language. */
const verdictOf = (scenario, language) => (scenario.passed ? WORDS[language].passed : WORDS[language].failed(reasonsOf(scenario, language)))

/** A step by its label. */
const stepOf = (run, label) => run.steps.runs.find((step) => step.label === label) ?? null

/** The failed requests of a run: a 5xx, or no response. */
const failedOf = (step) => step.requests.server_errors + step.requests.no_response

/** The workers of a run. */
const workersOf = (run) => Object.keys(run.limits).filter((name) => /^worker-\d+$/.test(name)).length

/** The other containers of the machine's Docker during a run: the most of each figure over both scenarios. */
const othersOf = (run) => ({
  count: Math.max(run.steps.others.count, run.sustained.others.count),
  memory_peak: Math.max(run.steps.others.memory_peak, run.sustained.others.memory_peak),
  cpu_average: Math.max(run.steps.others.cpu_average ?? 0, run.sustained.others.cpu_average ?? 0),
})

/** A clock's share as a percentage rounded up, as its limit judges it, and under 0.01 % when smaller than that. */
function clockShare(share, language) {
  if (share === 0) {
    return `${figure(0, language)} %`
  }

  return share < 0.0001 ? `< ${figure(0.01, language, 2)} %` : `${figure(Math.ceil(share * 10000 - 1e-9) / 100, language, 2)} %`
}

// ---------------------------------------------------------------------------------------------------------------
// The runs, and what the hand-written text says of them.
// ---------------------------------------------------------------------------------------------------------------

/** The saved runs the document reads: the one before, and the two after by date. */
export function chosen(runs) {
  const before = runs.filter((run) => run.role === 'before')
  const after = runs.filter((run) => run.role === 'after').sort((one, other) => one.steps.date.localeCompare(other.steps.date))
  const problems = []

  if (before.length !== 1) {
    problems.push(`${RUNS}: ${before.length} runs saved as before; the document compares one with the runs after`)
  }

  if (after.length !== 2) {
    problems.push(`${RUNS}: ${after.length} runs saved as after; the document publishes two: the first by date gives the figures, and the second says what repeats`)
  }

  return { before: before[0] ?? null, main: after[0] ?? null, repeat: after[1] ?? null, problems }
}

/**
 * What the hand-written text of the document says of the saved runs, checked against them: the problems, one for each
 * sentence they no longer bear out.
 */
export function premises({ before, main, repeat }) {
  const problems = []
  const claim = (holds, problem) => {
    if (!holds) {
      problems.push(problem)
    }
  }

  for (const run of [before, main, repeat]) {
    for (const scenario of ['steps', 'sustained']) {
      claim(run[scenario].clock?.verdict?.holds === true, `${run.run}: its clock did not hold in the ${scenario}; "The clock" says the clock of every published run held`)
    }
  }

  for (const run of [main, repeat]) {
    const steps = run.steps.runs
    const verdict = run.steps.verdict
    const at = (label) => steps.findIndex((step) => step.label === label)
    const behind = at(verdict.falling_behind)
    const breaking = at(verdict.breaking)
    const top = steps[breaking] ?? null

    claim(run.steps.passed && run.sustained.passed, `${run.run}: a scenario failed; the document says both did what they must`)
    claim(behind !== -1 && breaking !== -1 && behind < breaking && steps.slice(behind, breaking).every((step) => step.breaks.length === 0 && step.unknown.length === 0), `${run.run}: the chain does not fall behind at a step that held every objective, before the step that breaks one, as "What gives first" says`)
    claim(top !== null && top.breaks.includes('dian') && top.dian_signal.holds === false, `${run.run}: the step that broke an objective did not break the DIAN's by the estimate at its end, as "What gives first" says`)
    claim((top?.dian?.documents ?? 0) > 0 && top.dian.within === top.dian.documents, `${run.run}: a document of the step that broke an objective waited longer than the objective for the DIAN's response; "What gives first" says every document of the step had its response within the objective`)
    claim([...steps, ...run.sustained.runs].every((step) => step.requests.server_errors === 0), `${run.run}: a request got a 5xx; "Before and after" says none did after the fixes`)
    claim(run.steps.stopped.length === 0 && run.sustained.stopped.length === 0, `${run.run}: a container stopped; "Before and after" says the local mailbox ran to the end after its fix`)

    const rule = run.steps.verdict.sustained_rate
    claim(rule.by_rule !== null && rule.by_rule === run.sustained.runs[0]?.rate, `${run.run}: the rate its steps give by the rule is not the rate its sustained load ran at; "What gives first" says the sustained load ran at the rate the rule gives`)

    const fell = behind === -1 ? [] : steps.slice(behind)
    claim(fell.length > 0 && fell.every((step, index) => index === 0 || step.queue.depth_peak > fell[index - 1].queue.depth_peak), `${run.run}: the queue's peak did not grow at every step once the chain fell behind; "What gives first" says it grew with the load`)

    const end = run.sustained.end
    claim(run.sustained.check.passed && end.queue === 0 && end.delivery_pending === 0 && end.waiting === 0 && end.outbox === 0, `${run.run}: the chain or the delivery had not finished when its sustained load ended; "The limits of the measure" says both finished after the local mailbox's fix`)
  }

  const breaking = stepOf(before, before.steps.verdict.breaking)
  claim(breaking !== null && breaking.breaks.includes('availability') && (breaking.kinds.create?.failed?.['500'] ?? 0) > 0, `${before.run}: its steps do not break availability with drafts that got 500, as "Before and after" says`)
  claim(before.sustained.stopped.some((container) => container.name === 'mail-1' && container.exit_code === 137) && !before.sustained.check.passed, `${before.run}: the local mailbox was not killed during its sustained load, or its product check passed, unlike what "Before and after" says`)

  const left = before.sustained.end
  const figures = before.sustained.check.figures
  claim(left.queue > 0 && left.delivery_pending > 0 && figures.invoices_accepted < figures.invoices_issued, `${before.run}: its sustained load did not leave jobs in the queue, documents waiting for their delivery and the chain unfinished, as "The limits of the measure" says`)

  return problems
}

// ---------------------------------------------------------------------------------------------------------------
// The blocks.
// ---------------------------------------------------------------------------------------------------------------

/** A Markdown table. */
const table = (header, rows) => [`| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${row.join(' | ')} |`)].join('\n')

/** The block "runs": the saved runs, their commits, dates and verdicts, and by which rules they were summarized. */
function runsBlock({ before, main, repeat }, language) {
  const words = WORDS[language]
  const rows = [
    [before, words.roles.before],
    [main, words.roles.main],
    [repeat, words.roles.repeat],
  ].map(([run, role]) => [run.run, role, `\`${run.commit.slice(0, 7)}\``, dateOf(run.steps.date, language), verdictOf(run.steps, language), verdictOf(run.sustained, language)])
  const older = [before, main, repeat].filter((run) => !run.rules_of_the_run)
  const header = language === 'en' ? ['Run', 'Role', 'Commit', 'Measured on', 'Steps', 'Sustained load'] : ['Ejecución', 'Papel', 'Commit', 'Medida el', 'Pasos', 'Carga sostenida']
  const same = (run) => run.own_verdicts !== null && run.own_verdicts.steps === run.steps.passed && run.own_verdicts.sustained === run.sustained.passed
  const notes = older.map((run) =>
    language === 'en'
      ? `${run.run} ran under older rules, without the chain's measure or the kernel's tick${run.own_verdicts === null ? '' : same(run) ? ', and its own summary gave the same verdicts' : ', and its own summary gave other verdicts'}.`
      : `${run.run} corrió con reglas anteriores, sin la medida de la cadena ni el tick del núcleo${run.own_verdicts === null ? '' : same(run) ? ', y su propio resumen dio los mismos veredictos' : ', y su propio resumen dio otros veredictos'}.`,
  )
  const text =
    language === 'en'
      ? `Each run in the table was summarized again from its raw data by the rules of [scripts/load/config.json](../scripts/load/config.json).${notes.length > 0 ? ` ${notes.join(' ')}` : ''}`
      : `Cada ejecución de la tabla se resumió otra vez desde sus datos crudos con las reglas de [scripts/load/config.json](../../scripts/load/config.json).${notes.length > 0 ? ` ${notes.join(' ')}` : ''}`

  return `${table(header, rows)}\n\n${text}`
}

/** The block "setup": the stack, the mix, the objectives and the scenarios. */
function setupBlock({ main }, language) {
  const { config } = main
  const words = WORDS[language]
  const mix = config.mix
  const requests = (mix.issue * 2 + mix.read + mix.list + mix.pay) / mix.operations
  const rates = config.steps.rates.map((rate) => figure(rate, language))
  const dianMinutes = config.objectives.dian_seconds / 60
  const workers = workersOf(main)

  if (language === 'en') {
    return [
      `- **The stack:** the local stack as \`make up\` starts it, without the web app: the API, ${workers} workers, the relay, MySQL, Redis, the local mailbox and the simulator, with their limits, in a compose project of its own with data of its own.`,
      `- **The mix:** of every ${mix.operations} operations, ${mix.issue} issue an invoice with 2 requests, its draft and then its issue; ${mix.read} read a document, ${mix.list} list documents and ${mix.pay} record a payment. That is ${figure(requests, 'en', 2)} requests an operation.`,
      `- **The objectives,** those of [docs/observability.md](observability.md): ${percent(config.objectives.availability, 'en')} of the requests without a 5xx; ${percent(config.objectives.latency, 'en')} with a response within ${milliseconds(config.objectives.latency_milliseconds, 'en')}; and ${percent(config.objectives.dian, 'en')} of the documents issued with the DIAN's response within ${figure(dianMinutes, 'en')} minutes.`,
      `- **The scenarios:** steps of ${config.steps.seconds} s at ${list(rates, 'en')} operations a second, one after the other, up to the first step that breaks an objective; then, in a stack of its own, ${config.sustained.seconds} s at ${words.rate(config.sustained.rate)}.`,
    ].join('\n')
  }

  return [
    `- **El stack:** el stack local como lo levanta \`make up\`, sin la aplicación web: la API, ${workers} workers, el relay, MySQL, Redis, el buzón local y el simulador, con sus límites, en un proyecto de compose propio y con datos propios.`,
    `- **La mezcla:** de cada ${mix.operations} operaciones, ${mix.issue} emiten una factura con 2 peticiones, su borrador y luego su emisión; ${mix.read} leen un documento, ${mix.list} listan documentos y ${mix.pay} registran un pago. Son ${figure(requests, 'es', 2)} peticiones por operación.`,
    `- **Los objetivos,** los de [docs/es/observability.md](observability.md): el ${percent(config.objectives.availability, 'es')} de las peticiones sin un 5xx; el ${percent(config.objectives.latency, 'es')} con respuesta en ${milliseconds(config.objectives.latency_milliseconds, 'es')} o menos; y el ${percent(config.objectives.dian, 'es')} de los documentos emitidos con la respuesta de la DIAN en ${figure(dianMinutes, 'es')} minutos o menos.`,
    `- **Los escenarios:** pasos de ${config.steps.seconds} s a ${list(rates, 'es')} operaciones por segundo, uno tras otro, hasta el primer paso que rompe un objetivo; después, en un stack propio, ${config.sustained.seconds} s a ${words.rate(config.sustained.rate)}.`,
  ].join('\n')
}

/** The block "sustained": the sustained load of the run the page gives, and each operation's response times. */
function sustainedBlock({ main }, language) {
  const run = main.sustained.runs[0]
  const words = WORDS[language]
  const failed = failedOf(run)
  const dian = run.dian
  const kinds = Object.keys(words.kinds).filter((kind) => run.kinds[kind] !== undefined)
  const failures = (figures) => Object.entries(figures.failed).filter(([status]) => !/^4/.test(status)).reduce((sum, [, count]) => sum + count, 0)
  const rows = kinds.map((kind) => [words.kinds[kind], figure(run.kinds[kind].sent, language), figure(failures(run.kinds[kind]), language), milliseconds(run.kinds[kind].p50, language), milliseconds(run.kinds[kind].p95, language), milliseconds(run.kinds[kind].p99, language)])
  const all = language === 'en' ? 'All' : 'Todas'
  rows.push([all, figure(run.requests.sent, language), figure(failed, language), milliseconds(run.latency_ms.p50, language), milliseconds(run.latency_ms.p95, language), milliseconds(run.latency_ms.p99, language)])
  const check = main.sustained.check.figures
  const header = language === 'en' ? ['Operation', 'Requests', 'Failed', 'Median', 'p95', 'p99'] : ['Operación', 'Peticiones', 'Fallidas', 'Mediana', 'p95', 'p99']

  const text =
    language === 'en'
      ? [
          `In ${main.run}, the sustained load ran ${run.seconds} s at ${words.rate(run.rate)}.`,
          `k6 sent ${figure(run.requests.sent, 'en')} requests, ${figure(run.requests.per_second, 'en', 1)} a second, and ${failed === 0 ? 'none failed: no 5xx, and none without a response' : `${figure(failed, 'en')} failed: ${figure(run.requests.server_errors, 'en')} with a 5xx and ${figure(run.requests.no_response, 'en')} without a response`}.`,
          `${percent(run.latency, 'en')} had a response within ${milliseconds(main.config.objectives.latency_milliseconds, 'en')}.`,
          `Of the ${figure(dian.documents, 'en')} documents issued, ${percent(dian.share, 'en')} had the DIAN's response within the objective's ${figure(main.config.objectives.dian_seconds / 60, 'en')} minutes. ${percent(0.99, 'en')} had it within ${secondsUp(dian.p99, 'en')}, half within ${secondsUp(dian.p50, 'en')}, and the slowest within ${secondsUp(dian.max, 'en')}.`,
          `The DIAN accepted ${figure(run.database.accepted_per_second, 'en', 2)} documents a second, and the queue peaked at ${figure(run.queue.depth_peak, 'en')} jobs.`,
          `The product check ${main.sustained.check.passed ? 'passed' : 'failed'}: of the ${figure(check.invoices_issued, 'en')} invoices the setup and the load issued, ${figure(check.invoices_accepted, 'en')} ended accepted, and ${figure(check.payments_recorded, 'en')} payments were recorded.`,
        ].join(' ')
      : [
          `En ${main.run}, la carga sostenida corrió ${run.seconds} s a ${words.rate(run.rate)}.`,
          `k6 envió ${figure(run.requests.sent, 'es')} peticiones, ${figure(run.requests.per_second, 'es', 1)} por segundo, y ${failed === 0 ? 'ninguna falló: ningún 5xx y ninguna sin respuesta' : `fallaron ${figure(failed, 'es')}: ${figure(run.requests.server_errors, 'es')} con un 5xx y ${figure(run.requests.no_response, 'es')} sin respuesta`}.`,
          `El ${percent(run.latency, 'es')} tuvo respuesta en ${milliseconds(main.config.objectives.latency_milliseconds, 'es')} o menos.`,
          `De los ${figure(dian.documents, 'es')} documentos emitidos, el ${percent(dian.share, 'es')} tuvo la respuesta de la DIAN dentro de los ${figure(main.config.objectives.dian_seconds / 60, 'es')} minutos del objetivo. El ${percent(0.99, 'es')} la tuvo en ${secondsUp(dian.p99, 'es')} o menos, la mitad en ${secondsUp(dian.p50, 'es')} o menos, y el más lento en ${secondsUp(dian.max, 'es')}.`,
          `La DIAN aceptó ${figure(run.database.accepted_per_second, 'es', 2)} documentos por segundo, y la cola llegó a ${figure(run.queue.depth_peak, 'es')} trabajos.`,
          `La revisión del producto ${main.sustained.check.passed ? 'pasó' : 'falló'}: de las ${figure(check.invoices_issued, 'es')} facturas que emitieron la preparación y la carga, ${figure(check.invoices_accepted, 'es')} terminaron aceptadas, y se registraron ${figure(check.payments_recorded, 'es')} pagos.`,
        ].join(' ')
  const note =
    language === 'en'
      ? 'The response times are those of the requests that got a response, as k6 measured them; a failed request is one that got a 5xx or no response.'
      : 'Los tiempos de respuesta son los de las peticiones que tuvieron respuesta, como los midió k6; una petición fallida es una que recibió un 5xx o ninguna respuesta.'

  return `${text}\n\n${table(header, rows)}\n\n${note}`
}

/** Whether a step broke the DIAN objective by the estimate at its end alone, its documents' own times within it. */
const byEstimate = (step) => step.breaks.includes('dian') && step.dian?.holds !== false && step.dian_signal?.holds === false

/** A step's verdict on the objectives, in a language. */
function objectivesOf(step, language) {
  const short = (keys) => list(keys.map((key) => WORDS[language].short[key]), language)
  const estimate = byEstimate(step) ? (language === 'en' ? ' (estimate)' : ' (estimación)') : ''

  if (step.breaks.length > 0) {
    return language === 'en' ? `Broke ${short(step.breaks)}${estimate}` : `Rompió ${short(step.breaks)}${estimate}`
  }

  if (step.unknown.length > 0) {
    return language === 'en' ? `Unknown: ${short(step.unknown)}` : `Sin saber: ${short(step.unknown)}`
  }

  if (!step.measured) {
    return language === 'en' ? 'Not measured' : 'Sin medir'
  }

  return language === 'en' ? 'Held all three' : 'Cumplió los tres'
}

/** Whether the chain kept up during a step, in a language. */
function chainOf(step, language) {
  if (step.chain === null) {
    return '—'
  }

  return step.chain.keeps_up ? (language === 'en' ? 'Kept up' : 'Dio abasto') : language === 'en' ? 'Fell behind' : 'No dio abasto'
}

/** The block "steps": the verdict of the steps, a row for each, and what its columns hold. */
function stepsBlock({ main }, language) {
  const words = WORDS[language]
  const verdict = main.steps.verdict
  const steps = main.steps.runs
  const holding = stepOf(main, verdict.last_holding)
  const breaking = stepOf(main, verdict.breaking)
  const keeping = stepOf(main, verdict.keeping_up)
  const behind = stepOf(main, verdict.falling_behind)
  const rule = verdict.sustained_rate
  const latency = milliseconds(main.config.objectives.latency_milliseconds, language)
  const rows = steps.map((step) => [
    figure(step.rate, language),
    figure(step.requests.per_second, language, 1),
    figure(failedOf(step), language),
    percent(step.latency, language),
    figure(step.chain?.issued ?? 0, language),
    figure(step.chain?.accepted ?? 0, language),
    figure(step.chain?.waiting ?? 0, language),
    step.dian === null || step.dian.p99 === null ? '—' : seconds(step.dian.p99, language),
    chainOf(step, language),
    objectivesOf(step, language),
  ])
  const header =
    language === 'en'
      ? ['Operations a second', 'Requests a second', 'Failed', `Within ${latency}`, 'Issued', 'Accepted', 'Waiting at the end', 'DIAN p99', 'Chain', 'Objectives']
      : ['Operaciones por segundo', 'Peticiones por segundo', 'Fallidas', `En ${latency}`, 'Emitidos', 'Aceptados', 'En espera al final', 'p99 de la DIAN', 'Cadena', 'Objetivos']
  const sent = breaking === null ? null : { sent: breaking.k6.iterations, arrivals: breaking.k6.arrivals, rate: breaking.k6.iterations / breaking.seconds }
  const byRule = rule.by_rule === null ? null : words.rate(rule.by_rule)

  const text =
    language === 'en'
      ? [
          `In ${main.run}'s steps, every objective held up to ${words.rate(holding.rate)}.`,
          `The first step to break one was ${figure(breaking.rate, 'en')}: it broke ${list(brokenOf(breaking.breaks, 'en'), 'en')}.`,
          sent.sent < sent.arrivals ? `There k6 sent ${figure(sent.sent, 'en')} of its ${figure(sent.arrivals, 'en')} arrivals, ${figure(sent.rate, 'en', 1)} a second: what k6 could not send at the step that breaks an objective does not fail the steps.` : `There k6 sent all its ${figure(sent.arrivals, 'en')} arrivals.`,
          `The chain kept up to ${words.rate(keeping.rate)}, and fell behind at ${figure(behind.rate, 'en')}.`,
          `The sustained rate's rule, in [scripts/load/config.json](../scripts/load/config.json), is the rate of the last step at which the chain kept up and every objective held: ${byRule}${rule.by_rule === rule.configured ? ', the rate the sustained load ran at' : `; the sustained load ran at ${words.rate(rule.configured)}`}.`,
        ].join(' ')
      : [
          `En los pasos de ${main.run}, todos los objetivos se cumplieron hasta ${words.rate(holding.rate)}.`,
          `El primer paso que rompió uno fue el de ${figure(breaking.rate, 'es')}: rompió ${list(brokenOf(breaking.breaks, 'es'), 'es')}.`,
          sent.sent < sent.arrivals ? `Allí k6 envió ${figure(sent.sent, 'es')} de sus ${figure(sent.arrivals, 'es')} llegadas, ${figure(sent.rate, 'es', 1)} por segundo: lo que k6 no alcanza a enviar en el paso que rompe un objetivo no hace fallar los pasos.` : `Allí k6 envió todas sus ${figure(sent.arrivals, 'es')} llegadas.`,
          `La cadena dio abasto hasta ${words.rate(keeping.rate)}, y dejó de dar abasto en ${figure(behind.rate, 'es')}.`,
          `La regla de la tasa sostenida, en [scripts/load/config.json](../../scripts/load/config.json), es la tasa del último paso en que la cadena dio abasto y se cumplieron todos los objetivos: ${byRule}${rule.by_rule === rule.configured ? ', la tasa a la que corrió la carga sostenida' : `; la carga sostenida corrió a ${words.rate(rule.configured)}`}.`,
        ].join(' ')
  const note =
    language === 'en'
      ? `Issued and accepted: the documents issued during the step, and those the DIAN accepted during it; waiting at the end: those still on their way when it ended. The chain kept up when the DIAN accepted at least ${percent(main.config.chain, 'en')} of the documents issued. DIAN p99: the time within which ${percent(0.99, 'en')} of the step's documents had the DIAN's response, from what the product stored once the chain had finished. DIAN (estimate): the step broke the DIAN objective by the estimate at its end: at the pace the DIAN answered during the step, the documents still waiting would have taken longer than the objective's ${figure(main.config.objectives.dian_seconds / 60, 'en')} minutes.`
      : `Emitidos y aceptados: los documentos emitidos durante el paso y los que la DIAN aceptó durante él; en espera al final: los que seguían en camino cuando terminó. La cadena dio abasto cuando la DIAN aceptó al menos el ${percent(main.config.chain, 'es')} de los documentos emitidos. p99 de la DIAN: el tiempo en que el ${percent(0.99, 'es')} de los documentos del paso tuvo la respuesta de la DIAN, según lo que guardó el producto cuando la cadena terminó. DIAN (estimación): el paso rompió el objetivo de la DIAN por la estimación al final: al ritmo con que respondió la DIAN durante el paso, los documentos que seguían esperando habrían tardado más que los ${figure(main.config.objectives.dian_seconds / 60, 'es')} minutos del objetivo.`
  // Each step's response times: the values the latency chart draws.
  const time = (value) => (value === null || value === undefined ? '—' : milliseconds(value, language))
  const times = steps.map((step) => [figure(step.rate, language), time(step.latency_ms.p50), time(step.latency_ms.p95), time(step.latency_ms.p99)])
  const timesHeader = language === 'en' ? ['Operations a second', 'Median', 'p95', 'p99'] : ['Operaciones por segundo', 'Mediana', 'p95', 'p99']
  const timesText =
    language === 'en'
      ? 'The response times of each step\'s requests that got a response, as k6 measured them. The first chart draws them against the latency objective.'
      : 'Los tiempos de respuesta de las peticiones de cada paso que tuvieron respuesta, como los midió k6. El primer gráfico los dibuja frente al objetivo de latencia.'

  return `${text}\n\n${table(header, rows)}\n\n${note}\n\n${timesText}\n\n${table(timesHeader, times)}`
}

/** The block "chain": where the chain stops keeping up, with its figures. */
function chainBlock({ main }, language) {
  const words = WORDS[language]
  const steps = main.steps.runs
  const verdict = main.steps.verdict
  const keeping = stepOf(main, verdict.keeping_up)
  const behind = stepOf(main, verdict.falling_behind)
  const from = steps.indexOf(behind)
  const to = steps.findIndex((step) => step.label === verdict.breaking)
  const held = steps.slice(from, to)
  const after = steps.slice(from)
  const most = steps.reduce((best, step) => ((step.database.accepted_per_second ?? 0) > (best.database.accepted_per_second ?? 0) ? step : best))
  const peaks = after.map((step, at) =>
    language === 'en'
      ? `${figure(step.queue.depth_peak, 'en')}${at === 0 ? ' jobs' : ''} at ${figure(step.rate, 'en')}`
      : `${figure(step.queue.depth_peak, 'es')}${at === 0 ? ' trabajos' : ''} en ${figure(step.rate, 'es')}`,
  )
  const p99s = held.map((step) => secondsUp(step.dian.p99, language))
  const workers = workersOf(main)
  const dianMinutes = figure(main.config.objectives.dian_seconds / 60, language)

  if (language === 'en') {
    return [
      `With ${workers} workers, the chain kept up to ${words.rate(keeping.rate)}: during that step the DIAN accepted ${figure(keeping.chain.accepted, 'en')} of the ${figure(keeping.chain.issued, 'en')} documents issued, ${percent(keeping.chain.share, 'en')}.`,
      `At ${figure(behind.rate, 'en')} it fell behind: it accepted ${figure(behind.chain.accepted, 'en')} of the ${figure(behind.chain.issued, 'en')} issued, ${percent(behind.chain.share, 'en')}, and ${figure(behind.chain.waiting, 'en')} were waiting at the step's end.`,
      `The most the DIAN accepted in a step was ${figure(most.database.accepted_per_second, 'en', 2)} documents a second, at ${figure(most.rate, 'en')}.`,
      `From then on the queue grew with the load: its peak was ${list(peaks, 'en')}.`,
      `No objective broke at ${list(held.map((step) => figure(step.rate, 'en')), 'en')}: ${percent(0.99, 'en')} of the documents of ${held.length === 1 ? 'that step' : 'those steps'} had the DIAN's response within ${list(p99s, 'en')}, under the objective's ${dianMinutes} minutes.`,
    ].join(' ')
  }

  return [
    `Con ${workers} workers, la cadena dio abasto hasta ${words.rate(keeping.rate)}: durante ese paso la DIAN aceptó ${figure(keeping.chain.accepted, 'es')} de los ${figure(keeping.chain.issued, 'es')} documentos emitidos, el ${percent(keeping.chain.share, 'es')}.`,
    `En ${figure(behind.rate, 'es')} dejó de dar abasto: aceptó ${figure(behind.chain.accepted, 'es')} de los ${figure(behind.chain.issued, 'es')} emitidos, el ${percent(behind.chain.share, 'es')}, y ${figure(behind.chain.waiting, 'es')} esperaban al final del paso.`,
    `Lo más que la DIAN aceptó en un paso fueron ${figure(most.database.accepted_per_second, 'es', 2)} documentos por segundo, en ${figure(most.rate, 'es')}.`,
    `Desde ahí la cola creció con la carga: su pico fue de ${list(peaks, 'es')}.`,
    `Ningún objetivo se rompió en ${list(held.map((step) => figure(step.rate, 'es')), 'es')}: el ${percent(0.99, 'es')} de los documentos de ${held.length === 1 ? 'ese paso' : 'esos pasos'} tuvo la respuesta de la DIAN en ${list(p99s, 'es')} o menos, por debajo de los ${dianMinutes} minutos del objetivo.`,
  ].join(' ')
}

/**
 * The block "api": the step that broke an objective, the last of the steps, in the run the page gives: what k6 sent,
 * what the API answered within the latency objective, what the stack's containers used, how the DIAN objective broke
 * there, and what the same step gave in the run that repeats.
 */
function apiBlock({ main, repeat }, language) {
  const words = WORDS[language]
  const en = language === 'en'
  const breaking = stepOf(main, main.steps.verdict.breaking)
  const containers = Object.entries(breaking.containers).filter(([name]) => name in main.limits)
  const busiest = containers.reduce((best, entry) => ((entry[1].cpu_average ?? 0) > (best[1].cpu_average ?? 0) ? entry : best))
  const fullest = containers.filter(([, figures]) => figures.memory_limit > 0).reduce((best, entry) => (entry[1].memory_peak / entry[1].memory_limit > best[1].memory_peak / best[1].memory_limit ? entry : best))
  const api = breaking.containers['api-1']
  const latency = milliseconds(main.config.objectives.latency_milliseconds, language)
  const objective = percent(main.config.objectives.latency, language)
  const unlimited = Object.values(main.limits).every((limit) => limit.processors === null)
  const sent = breaking.k6
  const signal = breaking.dian_signal
  const dian = breaking.dian
  const minutes = figure(main.config.objectives.dian_seconds / 60, language)
  const other = stepOf(repeat, repeat.steps.verdict.breaking)
  const same = other !== null && other.rate === breaking.rate
  const all = dian.within === dian.documents
  const broke = (step) => list(brokenOf(step.breaks, language), language)
  const unsent = (step) => (en ? `k6 sent ${figure(step.k6.iterations, 'en')} of its ${figure(step.k6.arrivals, 'en')} arrivals, ${figure(step.k6.iterations / step.seconds, 'en', 1)} a second` : `k6 envió ${figure(step.k6.iterations, 'es')} de sus ${figure(step.k6.arrivals, 'es')} llegadas, ${figure(step.k6.iterations / step.seconds, 'es', 1)} por segundo`)

  if (en) {
    return [
      `In ${main.run}, the steps stopped at ${words.rate(breaking.rate)}, the first step to break an objective: it broke ${broke(breaking)}.`,
      sent.unsent > 0 ? `${unsent(breaking)}.` : `k6 sent all its ${figure(sent.arrivals, 'en')} arrivals.`,
      `${percent(breaking.latency, 'en')} of the requests had a response within ${latency}, against the objective's ${objective}, and the p99 of their response times was ${milliseconds(breaking.latency_ms.p99, 'en')}.`,
      `The API's container used ${processors(api.cpu_average, 'en')} processors on average and ${processors(api.cpu_peak, 'en')} at its peak${busiest[0] === 'api-1' ? ', more than any other container of the stack' : ''}.`,
      `${capital(words.containers[fullest[0]])} container came closest to its memory limit: ${mebibytes(fullest[1].memory_peak, 'en')} of ${mebibytes(fullest[1].memory_limit, 'en')}.`,
      unlimited ? `No container of the load has a processor limit, and the machine has ${main.machine.processor.count}.` : '',
      byEstimate(breaking)
        ? `The DIAN objective broke by the estimate at the step's end: ${figure(signal.waiting, 'en')} documents were waiting, and at the ${figure(signal.rate, 'en', 2)} a second the DIAN answered during the step, the chain would have taken ${figure(signal.estimate_seconds / 60, 'en', 1)} minutes to answer them, more than the objective's ${minutes} minutes. With the load over, ${all ? `every document the step issued had its response within ${secondsUp(dian.max, 'en')}` : `${percent(dian.share, 'en')} of the documents the step issued had their response within the objective's ${minutes} minutes`}.`
        : '',
      other === null ? '' : `In ${repeat.run}, ${same ? 'the same step' : `the first step to break an objective, at ${words.rate(other.rate)},`} broke ${broke(other)}: ${percent(other.latency, 'en')} of its requests had a response within ${latency}${other.k6.unsent > 0 ? `, and ${unsent(other)}` : ''}.`,
    ]
      .filter((sentence) => sentence !== '')
      .join(' ')
  }

  return [
    `En ${main.run}, los pasos se detuvieron en ${words.rate(breaking.rate)}, el primer paso que rompió un objetivo: rompió ${broke(breaking)}.`,
    sent.unsent > 0 ? `${unsent(breaking)}.` : `k6 envió todas sus ${figure(sent.arrivals, 'es')} llegadas.`,
    `El ${percent(breaking.latency, 'es')} de las peticiones tuvo respuesta en ${latency} o menos, frente al ${objective} del objetivo, y el p99 de su tiempo de respuesta fue de ${milliseconds(breaking.latency_ms.p99, 'es')}.`,
    `El contenedor de la API usó ${processors(api.cpu_average, 'es')} procesadores en promedio y ${processors(api.cpu_peak, 'es')} en su pico${busiest[0] === 'api-1' ? ', más que cualquier otro contenedor del stack' : ''}.`,
    `${capital(words.containers[fullest[0]])} fue el contenedor que más se acercó a su límite de memoria: ${mebibytes(fullest[1].memory_peak, 'es')} de ${mebibytes(fullest[1].memory_limit, 'es')}.`,
    unlimited ? `Ningún contenedor de la carga tiene límite de procesador, y la máquina tiene ${main.machine.processor.count}.` : '',
    byEstimate(breaking)
      ? `El objetivo de la DIAN se rompió por la estimación al final del paso: esperaban ${figure(signal.waiting, 'es')} documentos y, al ritmo de ${figure(signal.rate, 'es', 2)} por segundo con que respondió la DIAN durante el paso, la cadena habría tardado ${figure(signal.estimate_seconds / 60, 'es', 1)} minutos en responderlos, más que los ${minutes} minutos del objetivo. Ya sin carga, ${all ? `cada documento que emitió el paso tuvo su respuesta en ${secondsUp(dian.max, 'es')} o menos` : `el ${percent(dian.share, 'es')} de los documentos que emitió el paso tuvo su respuesta dentro de los ${minutes} minutos del objetivo`}.`
      : '',
    other === null ? '' : `En ${repeat.run}, ${same ? 'el mismo paso' : `el primer paso que rompió un objetivo, el de ${words.rate(other.rate)},`} rompió ${broke(other)}: el ${percent(other.latency, 'es')} de sus peticiones tuvo respuesta en ${latency} o menos${other.k6.unsent > 0 ? `, y ${unsent(other)}` : ''}.`,
  ]
    .filter((sentence) => sentence !== '')
    .join(' ')
}

/** The block "containers": each container's memory against its limit and its processors, in both scenarios. */
function containersBlock({ main }, language) {
  const names = Object.keys(main.steps.containers).sort()
  const cell = (figures) => (figures === undefined ? '—' : mebibytes(figures.memory_peak, language))
  const cpu = (figures) => (figures === undefined ? '—' : `${processors(figures.cpu_average, language)} / ${processors(figures.cpu_peak, language)}`)
  const rows = names.map((name) => [name, mebibytes(main.steps.containers[name].memory_limit, language), cell(main.steps.containers[name]), cpu(main.steps.containers[name]), cell(main.sustained.containers[name]), cpu(main.sustained.containers[name])])
  const header =
    language === 'en'
      ? ['Container', 'Memory limit', 'Steps: memory', 'Steps: processors, average / peak', 'Sustained: memory', 'Sustained: processors, average / peak']
      : ['Contenedor', 'Límite de memoria', 'Pasos: memoria', 'Pasos: procesadores, promedio / pico', 'Sostenida: memoria', 'Sostenida: procesadores, promedio / pico']
  const others = othersOf(main)
  const busy = (scenario) => percent(main[scenario].machine.cpu_busy_average, language)
  const outside =
    others.count === 0
      ? language === 'en'
        ? 'No other container ran in the machine\'s Docker.'
        : 'En el Docker de la máquina no corría ningún otro contenedor.'
      : language === 'en'
        ? `Outside the load, ${figure(others.count, 'en')} other containers ran in the machine's Docker, with ${mebibytes(others.memory_peak, 'en')} of memory at most and ${percent(others.cpu_average / 100, 'en')} of one processor on average.`
        : `Fuera de la carga, en el Docker de la máquina corrían otros ${figure(others.count, 'es')} contenedores, con ${mebibytes(others.memory_peak, 'es')} de memoria como mucho y el ${percent(others.cpu_average / 100, 'es')} de un procesador en promedio.`
  const text =
    language === 'en'
      ? `In ${main.run}, each container's highest memory, against its limit, and the processors it used on average and at its peak, during the steps and during the sustained load. ${outside} The machine's processors were busy ${busy('steps')} of the time during the steps, and ${busy('sustained')} during the sustained load.`
      : `En ${main.run}, la memoria más alta de cada contenedor, frente a su límite, y los procesadores que usó en promedio y en su pico, durante los pasos y durante la carga sostenida. ${outside} Los procesadores de la máquina estuvieron ocupados el ${busy('steps')} del tiempo durante los pasos, y el ${busy('sustained')} durante la carga sostenida.`

  return `${text}\n\n${table(header, rows)}`
}

/** The block "before": the two defects of the run before, with its figures and what the runs after give. */
function beforeBlock({ before, main, repeat }, language) {
  const words = WORDS[language]
  const breaking = stepOf(before, before.steps.verdict.breaking)
  const creates = breaking.kinds.create
  const failed500 = creates.failed['500'] ?? 0
  const mail = before.sustained.stopped.find((container) => container.name === 'mail-1')
  const end = before.sustained.end
  const after = [main, repeat]
  const fiveXX = after.every((run) => [...run.steps.runs, ...run.sustained.runs].every((step) => step.requests.server_errors === 0))
  const deadlocks = (run) => Math.max(...[...run.steps.runs, ...run.sustained.runs].map((step) => step.database.deadlocks ?? 0))
  const none = after.every((run) => deadlocks(run) === 0)
  // The local mailbox's highest memory over both scenarios, against its limit.
  const mailbox = (run) => ({
    memory_peak: Math.max(...['steps', 'sustained'].map((scenario) => run[scenario].containers['mail-1']?.memory_peak ?? 0)),
    memory_limit: run.sustained.containers['mail-1']?.memory_limit ?? run.limits['mail-1'].memory_bytes,
  })
  const delivered = (run) => run.sustained.end.delivered
  const issued = (run) => run.sustained.check.figures.invoices_issued
  const commit = `\`${before.commit.slice(0, 7)}\``

  if (language === 'en') {
    return [
      `${before.run}, the first measurement, on commit ${commit} on ${dateOf(before.steps.date, 'en')}, found two defects:`,
      '',
      `- **Drafts created at the same time failed for a deadlock.** In ${before.run}'s steps, at ${words.rate(breaking.rate)}, ${figure(failed500, 'en')} of the ${figure(creates.sent, 'en')} draft creations got a 500, and the database counted ${figure(breaking.database.deadlocks, 'en')} deadlocks during the step. ${percent(breaking.availability, 'en')} of the step's requests went without a 5xx, against the objective's ${percent(before.config.objectives.availability, 'en')}. In the runs after, ${fiveXX ? 'no request got a 5xx, at any step or in the sustained load' : 'requests still got a 5xx'}. ${none ? 'The database counted no deadlock in them.' : `The database still counted deadlocks: at most ${figure(deadlocks(main), 'en')} in a step of ${main.run}, and ${figure(deadlocks(repeat), 'en')} in one of ${repeat.run}.`}`,
      `- **The local mailbox was killed for memory.** In ${before.run}'s sustained load, the kernel killed the local mailbox (exit code ${mail.exit_code}) once ${figure(mail.delivered_by_then, 'en')} documents had been delivered. When the load ended, ${figure(end.queue, 'en')} jobs were still in the queue that the chain and the delivery share, ${figure(end.outbox, 'en')} outbox events were still unpublished, ${figure(end.delivery_pending, 'en')} documents were still waiting for their delivery, and the product check failed: ${figure(before.sustained.check.figures.invoices_accepted, 'en')} of ${figure(before.sustained.check.figures.invoices_issued, 'en')} invoices accepted. In the runs after, the mailbox ran to the end, ${figure(delivered(main), 'en')} of ${figure(issued(main), 'en')} documents were delivered in ${main.run}'s sustained load and ${figure(delivered(repeat), 'en')} of ${figure(issued(repeat), 'en')} in ${repeat.run}'s, and the product check passed in both scenarios of both. Its memory peaked at ${mebibytes(mailbox(main).memory_peak, 'en')} and ${mebibytes(mailbox(repeat).memory_peak, 'en')} of its ${mebibytes(mailbox(main).memory_limit, 'en')}; its limit had been ${mebibytes(mailbox(before).memory_limit, 'en')}.`,
    ].join('\n')
  }

  return [
    `${before.run}, la primera medición, sobre el commit ${commit} el ${dateOf(before.steps.date, 'es')}, encontró dos defectos:`,
    '',
    `- **Los borradores creados al mismo tiempo fallaban por un deadlock.** En los pasos de ${before.run}, a ${words.rate(breaking.rate)}, ${figure(failed500, 'es')} de las ${figure(creates.sent, 'es')} creaciones de borrador recibieron un 500, y la base de datos contó ${figure(breaking.database.deadlocks, 'es')} deadlocks durante el paso. El ${percent(breaking.availability, 'es')} de las peticiones del paso no recibió un 5xx, frente al ${percent(before.config.objectives.availability, 'es')} del objetivo. En las ejecuciones de después, ${fiveXX ? 'ninguna petición recibió un 5xx, en ningún paso ni en la carga sostenida' : 'todavía hubo peticiones con un 5xx'}. ${none ? 'La base de datos no contó ningún deadlock en ellas.' : `La base de datos todavía contó deadlocks: como mucho ${figure(deadlocks(main), 'es')} en un paso de ${main.run}, y ${figure(deadlocks(repeat), 'es')} en uno de ${repeat.run}.`}`,
    `- **El buzón local moría por falta de memoria.** En la carga sostenida de ${before.run}, el núcleo mató el buzón local (código de salida ${mail.exit_code}) cuando ya se habían entregado ${figure(mail.delivered_by_then, 'es')} documentos. Al terminar la carga, seguían ${figure(end.queue, 'es')} trabajos en la cola que comparten la cadena y la entrega, ${figure(end.outbox, 'es')} eventos del outbox sin publicar y ${figure(end.delivery_pending, 'es')} documentos esperando su entrega, y la revisión del producto falló: ${figure(before.sustained.check.figures.invoices_accepted, 'es')} de ${figure(before.sustained.check.figures.invoices_issued, 'es')} facturas aceptadas. En las ejecuciones de después, el buzón siguió vivo hasta el final, se entregaron ${figure(delivered(main), 'es')} de ${figure(issued(main), 'es')} documentos en la carga sostenida de ${main.run} y ${figure(delivered(repeat), 'es')} de ${figure(issued(repeat), 'es')} en la de ${repeat.run}, y la revisión del producto pasó en los dos escenarios de las dos. Su memoria llegó a ${mebibytes(mailbox(main).memory_peak, 'es')} y a ${mebibytes(mailbox(repeat).memory_peak, 'es')} de sus ${mebibytes(mailbox(main).memory_limit, 'es')}; su límite había sido de ${mebibytes(mailbox(before).memory_limit, 'es')}.`,
  ].join('\n')
}

/** The rows of the block "repeat": a figure of both runs after, and whether it varied by more than a tenth. */
function repeatRows({ main, repeat }, language) {
  const words = WORDS[language]
  const en = language === 'en'
  const step = (run, rate) => run.steps.runs.find((each) => each.rate === rate)
  const rates = main.steps.runs.map((each) => each.rate)
  const top = rates.at(-1)
  const label = (run, key) => {
    const found = stepOf(run, run.steps.verdict[key])

    return found === null ? '—' : figure(found.rate, language)
  }
  const sustained = (run) => run.sustained.runs[0]
  const rows = [
    { name: en ? 'Steps: the last step that held every objective' : 'Pasos: el último paso que cumplió todos los objetivos', values: [main, repeat].map((run) => label(run, 'last_holding')), exact: true },
    { name: en ? 'Steps: the first step to break one' : 'Pasos: el primer paso que rompió uno', values: [main, repeat].map((run) => label(run, 'breaking')), exact: true },
    { name: en ? 'Steps: the objectives that step broke' : 'Pasos: los objetivos que rompió ese paso', values: [main, repeat].map((run) => capital(list(run.steps.verdict.breaks.map((key) => WORDS[language].short[key]), language))), exact: true },
    { name: en ? 'Steps: the last step at which the chain kept up' : 'Pasos: el último paso en que la cadena dio abasto', values: [main, repeat].map((run) => label(run, 'keeping_up')), exact: true },
    ...rates
      .filter((rate) => rate >= stepOf(main, main.steps.verdict.falling_behind).rate)
      .map((rate) => ({ name: en ? `Documents accepted a second, at ${figure(rate, 'en')}` : `Documentos aceptados por segundo, en ${figure(rate, 'es')}`, numbers: [main, repeat].map((run) => step(run, rate).database.accepted_per_second), format: (value) => figure(value, language, 2) })),
    ...rates
      .filter((rate) => rate >= stepOf(main, main.steps.verdict.falling_behind).rate)
      .map((rate) => ({ name: en ? `The queue's peak, at ${figure(rate, 'en')}` : `El pico de la cola, en ${figure(rate, 'es')}`, numbers: [main, repeat].map((run) => step(run, rate).queue.depth_peak), format: (value) => figure(value, language) })),
    ...rates
      .filter((rate) => rate >= stepOf(main, main.steps.verdict.falling_behind).rate)
      .map((rate) => ({ name: en ? `DIAN p99, at ${figure(rate, 'en')}` : `p99 de la DIAN, en ${figure(rate, 'es')}`, numbers: [main, repeat].map((run) => step(run, rate).dian.p99), format: (value) => seconds(value, language) })),
    { name: en ? `Within ${milliseconds(main.config.objectives.latency_milliseconds, 'en')}, at ${figure(top, 'en')}` : `En ${milliseconds(main.config.objectives.latency_milliseconds, 'es')}, en ${figure(top, 'es')}`, numbers: [main, repeat].map((run) => step(run, top).latency), format: (value) => percent(value, language) },
    { name: en ? `Arrivals k6 sent, at ${figure(top, 'en')}` : `Llegadas que envió k6, en ${figure(top, 'es')}`, numbers: [main, repeat].map((run) => step(run, top).k6.iterations), format: (value) => figure(value, language) },
    { name: en ? `API processors on average, at ${figure(top, 'en')}` : `Procesadores de la API en promedio, en ${figure(top, 'es')}`, numbers: [main, repeat].map((run) => step(run, top).containers['api-1'].cpu_average / 100), format: (value) => figure(value, language, 1) },
    { name: en ? 'Sustained: requests' : 'Sostenida: peticiones', numbers: [main, repeat].map((run) => sustained(run).requests.sent), format: (value) => figure(value, language) },
    { name: en ? 'Sustained: failed' : 'Sostenida: fallidas', numbers: [main, repeat].map((run) => failedOf(sustained(run))), format: (value) => figure(value, language) },
    { name: en ? 'Sustained: p99 of the requests' : 'Sostenida: p99 de las peticiones', numbers: [main, repeat].map((run) => sustained(run).latency_ms.p99), format: (value) => milliseconds(value, language) },
    { name: en ? 'Sustained: DIAN p99' : 'Sostenida: p99 de la DIAN', numbers: [main, repeat].map((run) => sustained(run).dian.p99), format: (value) => seconds(value, language) },
    { name: en ? 'Sustained: documents accepted a second' : 'Sostenida: documentos aceptados por segundo', numbers: [main, repeat].map((run) => sustained(run).database.accepted_per_second), format: (value) => figure(value, language, 2) },
    { name: en ? 'Sustained: the queue\'s peak' : 'Sostenida: el pico de la cola', numbers: [main, repeat].map((run) => sustained(run).queue.depth_peak), format: (value) => figure(value, language) },
  ]

  void words

  return rows.map((row) => {
    if (row.exact) {
      return { name: row.name, values: row.values, varied: row.values[0] !== row.values[1], exact: true }
    }

    const [one, other] = row.numbers
    const varied = Math.abs(one - other) > 0.1 * Math.max(Math.abs(one), Math.abs(other))

    return { name: row.name, values: row.numbers.map(row.format), varied, exact: false }
  })
}

/** The block "repeat": the two runs after, side by side, and the figures that varied by more than a tenth. */
function repeatBlock({ main, repeat }, language) {
  const rows = repeatRows({ main, repeat }, language)
  const varied = rows.filter((row) => row.varied)
  const header = language === 'en' ? ['Figure', main.run, repeat.run, 'Varied'] : ['Cifra', main.run, repeat.run, 'Varió']
  const note =
    language === 'en'
      ? 'Varied: another step or objective, or a figure that differs by more than a tenth of the larger of the two.'
      : 'Varió: otro paso u otro objetivo, o una cifra que difiere en más de una décima parte de la mayor de las dos.'
  const yes = language === 'en' ? ['Yes', 'No'] : ['Sí', 'No']
  const [holding, breaking, broke, keeping] = rows
  const same = !holding.varied && !breaking.varied && !keeping.varied
  const what = broke.varied
    ? language === 'en'
      ? ` What that step broke did not repeat: ${[main, repeat].map((run) => `in ${run.run}, ${list(brokenOf(run.steps.verdict.breaks, 'en'), 'en')}`).join('; ')}.`
      : ` Lo que rompió ese paso no se repitió: ${[main, repeat].map((run) => `en ${run.run}, ${list(brokenOf(run.steps.verdict.breaks, 'es'), 'es')}`).join('; ')}.`
    : language === 'en'
      ? ' That step broke the same objectives.'
      : ' Ese paso rompió los mismos objetivos.'
  const counted = varied.filter((row) => !row.exact)
  const text =
    language === 'en'
      ? `${repeat.run} ran the same load on the same commit, after ${main.run}. ${same ? `The steps repeated: the same last step held every objective, the same first step broke one, and the chain kept up to the same last step.${what}` : 'The steps did not repeat: the table says where they differ.'} ${counted.length === 0 ? 'No figure in the table varied by more than a tenth.' : `Of the table's figures, ${figure(counted.length, 'en')} varied by more than a tenth.`}`
      : `${repeat.run} corrió la misma carga sobre el mismo commit, después de ${main.run}. ${same ? `Los pasos se repitieron: el mismo último paso cumplió todos los objetivos, el mismo primer paso rompió uno y la cadena dio abasto hasta el mismo último paso.${what}` : 'Los pasos no se repitieron: la tabla dice en qué difieren.'} ${counted.length === 0 ? 'Ninguna cifra de la tabla varió en más de una décima parte.' : `De las cifras de la tabla, ${figure(counted.length, 'es')} ${counted.length === 1 ? 'varió' : 'variaron'} en más de una décima parte.`}`

  return `${text}\n\n${table(header, rows.map((row) => [row.name, ...row.values, row.varied ? yes[0] : yes[1]]))}\n\n${note}`
}

/**
 * The block "clock": the clock's two measures in each scenario of each published run, against their limits, and
 * what a jump did to the times to the DIAN's response.
 */
function clockBlock({ before, main, repeat }, language) {
  const en = language === 'en'
  const runs = [before, main, repeat]
  const scenarios = { steps: en ? 'Steps' : 'Pasos', sustained: en ? 'Sustained load' : 'Carga sostenida' }
  const rows = runs.flatMap((run) =>
    Object.entries(scenarios).map(([scenario, name]) => {
      const { verdict } = run[scenario].clock
      const brake = verdict.brake.read ? clockShare(verdict.brake.share, language) : en ? 'Not read' : 'Sin leer'

      return [run.run, name, seconds(verdict.seconds, language), figure(verdict.jumps.count, language), seconds(verdict.jumps.seconds, language), clockShare(verdict.jumps.share, language), brake, verdict.holds ? (en ? 'Yes' : 'Sí') : 'No']
    }),
  )
  const header = en
    ? ['Run', 'Scenario', 'Length', 'Jumps', 'Seconds jumped', 'Jumps: share of the length', 'Brake: largest share', 'Within its limits']
    : ['Ejecución', 'Escenario', 'Duración', 'Saltos', 'Segundos saltados', 'Saltos: parte de la duración', 'Freno: la parte mayor', 'Dentro de sus límites']
  const { limits } = main.steps.clock.verdict
  const unread = runs.filter((run) => Object.keys(scenarios).every((scenario) => !run[scenario].clock.verdict.brake.read)).map((run) => run.run)
  const all = runs.flatMap((run) => [...run.steps.runs, ...run.sustained.runs])
  const largest = Math.max(...all.map((step) => step.dian?.error_seconds ?? 0))
  const margin = secondsUp(largest, language)
  // Where a jump fell inside documents' waits: each scenario of a run, with how many documents it was taken off.
  const touched = runs.flatMap((run) =>
    Object.entries(scenarios)
      .map(([scenario, name]) => ({ run: run.run, name: name.toLowerCase(), count: run[scenario].runs.reduce((sum, step) => sum + (step.dian?.discounted ?? 0), 0) }))
      .filter(({ count }) => count > 0),
  )
  const where = touched.map(({ run, name, count }) => (en ? `${figure(count, 'en')} in ${run}'s ${name}` : `${figure(count, 'es')} en ${name === 'pasos' ? 'los pasos' : 'la carga sostenida'} de ${run}`))
  const text = en
    ? [
        `Each scenario's clock is held to two limits: the wall clock's jumps, at most ${percent(limits.jumps, 'en')} of the scenario's length, and the kernel's brake, at most ${percent(limits.brake, 'en')}.`,
        unread.length === 0 ? '' : `${list(unread, 'en')} ran before the kernel's tick was read: for ${unread.length === 1 ? 'it' : 'them'}, the jumps alone decide.`,
        `The times to the DIAN's response are stored to the second, by the wall clock. ${touched.length === 0 ? 'No jump fell inside a document\'s wait.' : `A jump fell inside some documents' waits, and the summary took it off them: ${list(where, 'en')}.`} Each published time is within ${margin}.`,
      ]
    : [
        `El reloj de cada escenario tiene dos límites: los saltos del reloj de pared, como mucho el ${percent(limits.jumps, 'es')} de la duración del escenario, y el freno del núcleo, como mucho el ${percent(limits.brake, 'es')}.`,
        unread.length === 0 ? '' : `${list(unread, 'es')} ${unread.length === 1 ? 'corrió' : 'corrieron'} antes de que se leyera el tick del núcleo: para ${unread.length === 1 ? 'ella' : 'ellas'}, deciden solo los saltos.`,
        `Los tiempos hasta la respuesta de la DIAN se guardan al segundo, con el reloj de pared. ${touched.length === 0 ? 'Ningún salto cayó dentro de la espera de un documento.' : `Un salto cayó dentro de la espera de algunos documentos, y el resumen se lo descontó: ${list(where, 'es')}.`} Cada tiempo publicado tiene un margen de ${margin}.`,
      ]

  return `${table(header, rows)}\n\n${text.filter((sentence) => sentence !== '').join(' ')}`
}

/** The block "time": how long each run took, and what it left in load-results/. */
function timeBlock({ before, main, repeat }, language) {
  const each = [main, repeat, before].map((run) =>
    language === 'en' ? `${run.run} took ${minutes(run.seconds)} and left ${megabytes(run.bytes, 'en')}` : `${run.run} tardó ${minutes(run.seconds)} y dejó ${megabytes(run.bytes, 'es')}`,
  )

  return language === 'en'
    ? `From its first file to its last, ${list(each, 'en')} in its folder of load-results/.`
    : `De su primer archivo al último, ${list(each, 'es')} en su carpeta de load-results/.`
}

/**
 * The block "machine": each published run's machine profile, side by side, then the limits of the load's containers
 * and the backend's settings, with what differed in another run.
 */
function machineBlock({ before, main, repeat }, language) {
  const en = language === 'en'
  const runs = [before, main, repeat]
  const unknown = en ? 'Not recorded' : 'Sin registrar'
  const others = (run) => {
    const figures = othersOf(run)

    if (figures.count === 0) {
      return en ? 'None' : 'Ninguno'
    }

    return en
      ? `${figure(figures.count, 'en')}, with ${mebibytesUp(figures.memory_peak, 'en')} of memory at most and ${percent(figures.cpu_average / 100, 'en')} of one processor on average`
      : `${figure(figures.count, 'es')}, con ${mebibytesUp(figures.memory_peak, 'es')} de memoria como mucho y el ${percent(figures.cpu_average / 100, 'es')} de un procesador en promedio`
  }
  const lines = [
    [en ? 'Processor' : 'Procesador', ({ machine }) => (en ? `${machine.processor.model}, ${machine.processor.count} processors as the system sees them` : `${machine.processor.model}, ${machine.processor.count} procesadores según el sistema`)],
    [en ? 'Memory' : 'Memoria', ({ machine }) => gibibytes(machine.memory_bytes, language)],
    ['Swap', ({ machine }) => (machine.swap_bytes === null ? unknown : gibibytes(machine.swap_bytes, language))],
    [en ? 'Disk Docker uses' : 'Disco que usa Docker', ({ machine }) => gibibytes(machine.disk.size_bytes, language)],
    [en ? 'System' : 'Sistema', ({ machine }) => `${machine.system.name}${machine.system.subsystem === null ? '' : en ? ` on ${machine.system.subsystem}` : ` en ${machine.system.subsystem}`}, ${en ? 'Linux kernel' : 'núcleo de Linux'} ${machine.system.kernel}`],
    [en ? 'The kernel\'s clock source' : 'Fuente de reloj del núcleo', ({ machine }) => (machine.system.clock_source === null ? unknown : `\`${machine.system.clock_source}\``)],
    ['Docker', ({ machine }) => `Engine ${machine.docker.engine}, Compose ${machine.docker.compose}, cgroup v${machine.docker.cgroup_version} ${en ? 'with the' : 'con el controlador'} ${machine.docker.cgroup_driver}${en ? ' driver' : ''}`],
    [en ? 'Other containers in Docker' : 'Otros contenedores en Docker', others],
  ]
  const header = [en ? 'Machine' : 'Máquina', ...runs.map((run) => run.run)]
  const rows = lines.map(([name, cell]) => [name, ...runs.map(cell)])
  const { limits, settings } = main
  const names = Object.keys(limits).sort()
  const memory = names.map((name) => `${name} ${mebibytes(limits[name].memory_bytes, language)}`)
  const cpu = names.filter((name) => limits[name].processors !== null).map((name) => `${name} ${figure(limits[name].processors, language, 2)}`)
  const otherLimits = [before, repeat].flatMap((run) =>
    names
      .filter((name) => run.limits[name] !== undefined && run.limits[name].memory_bytes !== limits[name].memory_bytes)
      .map((name) => (en ? `in ${run.run}, ${name} had ${mebibytes(run.limits[name].memory_bytes, 'en')}` : `en ${run.run}, ${name} tenía ${mebibytes(run.limits[name].memory_bytes, 'es')}`)),
  )
  const sameSettings = [before, repeat].every((run) => JSON.stringify(run.settings) === JSON.stringify(settings))
  const jit = settings.jit === 'disable' || settings.jit === 'off' || settings.jit === '0'
  const cached = Object.values(settings.cached ?? {}).some(Boolean)

  const bullets = en
    ? [
        `- **The limits of the load's containers,** in ${main.run}: memory, ${memory.join(', ')}; processors, ${cpu.length === 0 ? 'none' : cpu.join(', ')}.${otherLimits.length === 0 ? '' : ` They were the same in the other runs, except that ${list(otherLimits, 'en')}.`}`,
        `- **The backend,** ${sameSettings ? 'the same in the three runs' : `in ${main.run}`}: the ${settings.image_target} image, as \`make up\` runs it: PHP ${settings.php} with opcache ${settings.opcache ? 'on' : 'off'} and its JIT ${jit ? 'off' : 'on'}, ${settings.server}, Laravel ${settings.laravel}, the ${settings.environment} environment with debug mode ${settings.debug_mode ? 'on' : 'off'}, ${cached ? 'some caches built' : 'no cache built'}, and the ${settings.queue} queue.`,
      ]
    : [
        `- **Los límites de los contenedores de la carga,** en ${main.run}: memoria, ${memory.join(', ')}; procesadores, ${cpu.length === 0 ? 'ninguno' : cpu.join(', ')}.${otherLimits.length === 0 ? '' : ` Fueron los mismos en las otras ejecuciones, salvo que ${list(otherLimits, 'es')}.`}`,
        `- **El backend,** ${sameSettings ? 'el mismo en las tres ejecuciones' : `en ${main.run}`}: la imagen ${settings.image_target}, como la corre \`make up\`: PHP ${settings.php} con opcache ${settings.opcache ? 'encendido' : 'apagado'} y su JIT ${jit ? 'apagado' : 'encendido'}, ${settings.server}, Laravel ${settings.laravel}, el entorno ${settings.environment} con el modo de depuración ${settings.debug_mode ? 'encendido' : 'apagado'}, ${cached ? 'con algunas cachés construidas' : 'sin ninguna caché construida'}, y la cola de ${settings.queue}.`,
      ]

  return `${table(header, rows)}\n\n${bullets.join('\n')}`
}

/** The README's sentence: the sustained load of the run the page gives, with what situates it. */
function readmeBlock({ main }, language) {
  const run = main.sustained.runs[0]
  const failed = failedOf(run)
  const { machine } = main
  const workers = workersOf(main)
  const subsystem = machine.system.subsystem === null ? '' : language === 'en' ? ` under ${machine.system.subsystem}` : ` con ${machine.system.subsystem}`

  return language === 'en'
    ? `On one machine${subsystem}, with ${machine.processor.count} processors and ${gibibytes(machine.memory_bytes, 'en')} of memory, \`make load\` ran its mix of operations against the local stack, with ${workers} workers, at ${WORDS.en.rate(run.rate)} for ${figure(run.seconds / 60, 'en')} minutes. In ${main.run}, on commit \`${main.commit.slice(0, 7)}\` on ${dateOf(main.sustained.date, 'en')}, it sent ${figure(run.requests.sent, 'en')} requests and ${failed === 0 ? 'none failed' : `${figure(failed, 'en')} failed`}; the p99 of their response times was ${milliseconds(run.latency_ms.p99, 'en')}, and ${percent(0.99, 'en')} of the documents had the DIAN's response, here the local simulator's, within ${secondsUp(run.dian.p99, 'en')}. [docs/performance.md](docs/performance.md) gives the steps, what gives first and what these figures do not say.`
    : `En una máquina${subsystem}, con ${machine.processor.count} procesadores y ${gibibytes(machine.memory_bytes, 'es')} de memoria, \`make load\` corrió su mezcla de operaciones contra el stack local, con ${workers} workers, a ${WORDS.es.rate(run.rate)} durante ${figure(run.seconds / 60, 'es')} minutos. En ${main.run}, sobre el commit \`${main.commit.slice(0, 7)}\` el ${dateOf(main.sustained.date, 'es')}, envió ${figure(run.requests.sent, 'es')} peticiones y ${failed === 0 ? 'ninguna falló' : `fallaron ${figure(failed, 'es')}`}; el p99 de su tiempo de respuesta fue de ${milliseconds(run.latency_ms.p99, 'es')}, y el ${percent(0.99, 'es')} de los documentos tuvo la respuesta de la DIAN, aquí la del simulador local, en ${secondsUp(run.dian.p99, 'es')} o menos. [docs/es/performance.md](docs/es/performance.md) da los pasos, qué cede primero y lo que estas cifras no dicen.`
}

const WRITERS = { runs: runsBlock, setup: setupBlock, sustained: sustainedBlock, steps: stepsBlock, chain: chainBlock, api: apiBlock, containers: containersBlock, before: beforeBlock, repeat: repeatBlock, clock: clockBlock, time: timeBlock, machine: machineBlock }

/** Every block of the document in a language, by name. */
export function blocksOf(runs, language) {
  return Object.fromEntries(BLOCKS.map((name) => [name, WRITERS[name](runs, language)]))
}

/** The README's block in a language. */
export const readmeOf = (runs, language) => readmeBlock(runs, language)

// ---------------------------------------------------------------------------------------------------------------
// The files.
// ---------------------------------------------------------------------------------------------------------------

/** The saved runs of a repository. */
export function savedRuns(root) {
  const folder = join(root, RUNS)

  return existsSync(folder)
    ? readdirSync(folder)
        .filter((name) => name.endsWith('.json'))
        .sort()
        .map((name) => JSON.parse(readFileSync(join(folder, name), 'utf8')))
    : []
}

/**
 * make load-report over a repository: 'write' writes the documents, the READMEs' blocks and the charts; 'check'
 * compares them with what it would write, and writes nothing. The lines to print, and the problems.
 */
export function run(root, mode = 'write') {
  const runs = chosen(savedRuns(root))

  if (runs.problems.length > 0) {
    return { lines: [], problems: runs.problems }
  }

  const problems = premises(runs)

  if (problems.length > 0) {
    return { lines: [], problems: problems.map((problem) => `${problem}: change the text written by hand in docs/performance.md and its pair, then this check`) }
  }

  const read = (path) => (existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : null)
  const files = []

  for (const language of ['en', 'es']) {
    const blocks = blocksOf(runs, language)
    let document = read(DOCUMENTS[language])

    if (document === null) {
      problems.push(`${DOCUMENTS[language]}: missing`)
    } else {
      for (const name of BLOCKS) {
        const written = between(document, name, blocks[name])

        if (written === null) {
          problems.push(`${DOCUMENTS[language]}: needs the marks of the block "${name}", once each and in order`)
          continue
        }

        if (mode === 'check' && blockIn(document, name) !== blocks[name]) {
          problems.push(`${DOCUMENTS[language]}: the block "${name}" is not what make load-report writes from ${RUNS}`)
        }

        document = written
      }

      const strays = strayFigures(document)

      if (strays.length > 0) {
        problems.push(`${DOCUMENTS[language]}: figures written by hand, outside the blocks make load-report writes: ${strays.join(', ')}`)
      }

      files.push({ path: DOCUMENTS[language], text: document })
    }

    const readme = read(READMES[language])
    const sentence = readmeOf(runs, language)
    const written = readme === null ? null : between(readme, README_BLOCK, sentence)

    if (written === null) {
      problems.push(`${READMES[language]}: needs the marks of the block "${README_BLOCK}", once each and in order`)
    } else {
      if (mode === 'check' && blockIn(readme, README_BLOCK) !== sentence) {
        problems.push(`${READMES[language]}: the block "${README_BLOCK}" is not what make load-report writes from ${RUNS}`)
      }

      files.push({ path: READMES[language], text: written })
    }

    for (const chart of chartsOf(runs.main, language)) {
      const path = `${ASSETS[language]}/${chart.name}`

      if (mode === 'check' && read(path) !== chart.svg) {
        problems.push(`${path}: not the chart make load-report draws from ${RUNS}`)
      }

      files.push({ path, text: chart.svg })
    }
  }

  if (problems.length > 0) {
    return { lines: [], problems }
  }

  const names = `${runs.before.run} before, ${runs.main.run} and ${runs.repeat.run} after`

  if (mode === 'check') {
    return { lines: [`load-report: docs/performance.md, its pair, their ${files.filter(({ path }) => path.endsWith('.svg')).length} charts and the READMEs' sentence are what ${RUNS} gives (${names}).`], problems }
  }

  files.forEach(({ path, text }) => writeFileSync(join(root, path), text))

  return { lines: [`load-report: docs/performance.md, its pair, their charts and the READMEs' sentence written from ${RUNS} (${names}).`], problems }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = process.argv.slice(2).filter((argument) => argument.startsWith('--'))
  const roots = process.argv.slice(2).filter((argument) => !argument.startsWith('--'))

  if (options.some((option) => option !== '--check') || roots.length !== 1) {
    console.error('usage: node load/report.mjs [--check] <root of the repository>')
    process.exit(2)
  }

  const { lines, problems } = run(resolve(roots[0]), options.includes('--check') ? 'check' : 'write')
  console.log(lines.join('\n'))

  if (problems.length > 0) {
    console.error(problems.map((problem) => `  ${problem}`).join('\n'))
    process.exitCode = 1
  }
}
