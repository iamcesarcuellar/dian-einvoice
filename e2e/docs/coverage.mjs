// make coverage: the line coverage of the backend's tests, measured and published. PHPUnit runs the tests of make
// test-backend with PCOV and writes its JSON Lines report to backend/coverage/jsonl: meta.json with the report's
// totals, and coverage.jsonl with one line for each file of backend/app that has executable lines, and how many of them
// the tests ran. This script sums those lines by row: one row for each of the nine modules of app/Modules, one for the
// common code of app/Http, app/Providers, app/Rules and app/Support, and two rows of their own for code that runs
// outside the backend's tests, whose files coverage-rows.json names one by one: the commands make's checks run against
// the running stack or the emulated cloud, and the demo data. Each file of backend/app falls in one row, and the rows
// add up to the report's total. It writes the table to docs/coverage.md and docs/es/coverage.md, and the figure of the
// core, the modules a document goes through, to README.md and README.es.md, each between its two marks and in the
// notation of its language. It fails when the rows file or the thresholds file breaks its rules (coverage-rows.json,
// coverage-thresholds.json) or a module of the core measures below its threshold. With --check it writes nothing: it
// fails when a published figure is more than TOLERANCE points from the measured one, as CI does. With --summary it
// prints the measured table in Markdown, for the summary of a CI job. No dependencies: make test-tools tests it
// (coverage.test.mjs).
//
//   node docs/coverage.mjs [--check | --summary] <root of the repository>
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { number } from './translations.mjs'

/** The application's code: the report's paths start there. */
export const SOURCE = 'backend/app'

/** The JSON Lines report of PHPUnit, which make coverage writes. */
export const REPORT = 'backend/coverage/jsonl'

/** The thresholds of the core, with their rule. */
export const THRESHOLDS = 'e2e/docs/coverage-thresholds.json'

/** The files of each row of its own, named one by one, with their rules. */
export const ROWS = 'e2e/docs/coverage-rows.json'

/** The nine modules of app/Modules, one row each, in the order of the table. */
export const MODULES = ['Billing', 'Catalog', 'Delivery', 'Developers', 'Dian', 'Identity', 'Payments', 'Reference', 'Workspace']

/** The folders of the code the modules share, which make one row together. */
export const COMMON = ['Http', 'Providers', 'Rules', 'Support']

/** The rows of their own, after the common code: code that runs outside the backend's tests, which ROWS names file by file. */
export const OWN_ROWS = ['Check commands', 'Demo data']

/** Every row of the table, in its order. */
const TABLE_ROWS = [...MODULES, 'Common', ...OWN_ROWS]

/** The core: the modules a document goes through, the only ones with a threshold. */
export const CORE = ['Billing', 'Dian', 'Delivery', 'Payments']

/** The decimals of a published percentage. */
export const PRECISION = 1

/** How far, in points, a published percentage may be from the measured one. */
export const TOLERANCE = 0.5

/** The marks make coverage writes between, in each of the four files. */
export const MARKS = { start: '<!-- make coverage writes from here: do not edit by hand -->', end: '<!-- make coverage writes up to here -->' }

/** The files make coverage writes: the table in the document of each language, and the core's figure in each README. */
export const PUBLISHED = [
  { path: 'docs/coverage.md', language: 'en', kind: 'table' },
  { path: 'docs/es/coverage.md', language: 'es', kind: 'table' },
  { path: 'README.md', language: 'en', kind: 'sentence' },
  { path: 'README.es.md', language: 'es', kind: 'sentence' },
]

/** What each language writes. */
const WORDS = {
  en: {
    header: '| Module | Covered lines | Lines | Coverage | Threshold |',
    rows: { Common: 'Common code: Http, Providers, Rules, Support', 'Check commands': 'Check commands', 'Demo data': 'Demo data' },
    total: 'Total',
    none: 'none',
    core: 'The core,',
    coreLine: (covered, lines, percent) => `The core, the modules a document goes through (Billing, Dian, Delivery and Payments): ${covered} of ${lines} lines, ${percent}.`,
    sentence: (percent) => `Of the code a document goes through, the backend's tests run ${percent} of the lines. [docs/coverage.md](docs/coverage.md#by-module) gives each module's figure, and says what the measure leaves out.`,
  },
  es: {
    header: '| Módulo | Líneas cubiertas | Líneas | Cobertura | Umbral |',
    rows: { Common: 'Código común: Http, Providers, Rules, Support', 'Check commands': 'Comandos de revisión', 'Demo data': 'Datos de ejemplo' },
    total: 'Total',
    none: 'ninguno',
    core: 'El núcleo,',
    coreLine: (covered, lines, percent) => `El núcleo, los módulos por los que pasa un documento (Billing, Dian, Delivery y Payments): ${covered} de ${lines} líneas, ${percent}.`,
    sentence: (percent) => `Del código por el que pasa un documento, las pruebas del backend ejecutan el ${percent} de las líneas. [docs/es/coverage.md](docs/es/coverage.md#por-módulo) da la cifra de cada módulo y dice lo que la medida deja por fuera.`,
  },
}

/** A list for a message: "a", "a and b", "a, b and c". */
const list = (items) => (items.length < 2 ? (items[0] ?? 'none') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`)

/** A row's label in a language: a module's name, or what WORDS calls the common code and each row of its own. */
const labelOf = (row, language) => WORDS[language].rows[row] ?? row

/** An integer in the notation of a language: 6,500 in English, 6.500 in Spanish. */
export const integer = (value, language) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, language === 'en' ? ',' : '.')

/** A number scaled by 10^decimals, written with that many decimals after a decimal mark. */
function fixed(scaled, decimals, mark) {
  const scale = 10 ** decimals

  return decimals === 0 ? String(scaled) : `${Math.floor(scaled / scale)}${mark}${String(scaled % scale).padStart(decimals, '0')}`
}

/** covered of lines as a percentage, at PRECISION decimals and rounded half up, in a language's notation: 94.8 % or 94,8 %. */
export const percent = (covered, lines, language) => `${fixed(Math.round((covered * 100 * 10 ** PRECISION) / lines), PRECISION, language === 'en' ? '.' : ',')} %`

/** covered of lines as a percentage with two decimals, for a message: rounded half up, or down. */
const hundredths = (covered, lines, round = Math.round) => fixed(round((covered * 10000) / lines), 2, '.')

/** The row of a file of backend/app (its path from there): its module, Common, or null when it falls in none. */
export function rowOf(file) {
  const [top, name, ...rest] = file.split('/')

  if (top === 'Modules') {
    return MODULES.includes(name) && rest.length > 0 ? name : null
  }

  return COMMON.includes(top) && name !== undefined ? 'Common' : null
}

const NO_ROW = 'in no row; a file of backend/app belongs to one of the nine modules of app/Modules, or to the common code of app/Http, app/Providers, app/Rules and app/Support'

/**
 * The row of its own of each file the rows file names, and the problems of that file. Each row of its own lists its
 * files by their path from backend/app, each a file backend/app holds, and a file is named once in all; the rows file
 * names no other row.
 */
function ownRowsOf(file, present) {
  const problems = []
  const owner = new Map()
  const lists = file?.rows ?? {}

  for (const row of OWN_ROWS) {
    const paths = lists[row]

    if (!Array.isArray(paths) || paths.length === 0 || !paths.every((path) => typeof path === 'string')) {
      problems.push(`${ROWS}: no list of files for ${row}; name each of its files by its path from backend/app`)
      continue
    }

    for (const path of paths) {
      if (owner.has(path)) {
        problems.push(`${ROWS}: ${SOURCE}/${path} is named twice; a file counts in one row only`)
      } else if (!present.has(path)) {
        problems.push(`${ROWS}: ${row} names ${SOURCE}/${path}, and backend/app holds no such file`)
      } else {
        owner.set(path, row)
      }
    }
  }

  for (const name of Object.keys(lists).filter((key) => !OWN_ROWS.includes(key))) {
    problems.push(`${ROWS}: ${name} is not a row of the table; the rows of their own are ${list(OWN_ROWS)}`)
  }

  return { owner, problems }
}

/**
 * The table of a report: the covered and executable lines of each row, with its files, the total, the core, and the
 * problems. `records` are the lines of coverage.jsonl, `meta` its meta.json, `files` every file of backend/app, from
 * there, those without executable lines included, and `rows` the rows file, whose files count in their row of their
 * own instead of their module's or the common code's.
 */
export function tableOf({ meta, records, files, rows: rowsFile }) {
  const present = new Set(files)
  const { owner, problems } = ownRowsOf(rowsFile, present)
  const rows = TABLE_ROWS.map((row) => ({ row, covered: 0, lines: 0, files: [] }))
  const byName = new Map(rows.map((row) => [row.row, row]))
  const rowFor = (file) => owner.get(file) ?? rowOf(file)
  const counted = new Set()
  let covered = 0
  let lines = 0

  for (const record of records) {
    if (counted.has(record.file)) {
      problems.push(`${SOURCE}/${record.file}: counted twice in the report`)
      continue
    }

    counted.add(record.file)
    covered += record.executed
    lines += record.executable
    const row = byName.get(rowFor(record.file))

    if (row === undefined) {
      problems.push(`${SOURCE}/${record.file}: ${NO_ROW}`)
    } else {
      row.covered += record.executed
      row.lines += record.executable
      row.files.push(record.file)
    }

    if (!present.has(record.file)) {
      problems.push(`${SOURCE}/${record.file}: in the report, but not in backend/app; run make coverage again`)
    }
  }

  // A file without executable lines is not in the report, and still falls in a row.
  for (const file of files.filter((path) => path.endsWith('.php') && !counted.has(path) && rowFor(path) === null)) {
    problems.push(`${SOURCE}/${file}: ${NO_ROW}`)
  }

  if (covered !== meta.executedLines || lines !== meta.executableLines || counted.size !== meta.files) {
    problems.push(
      `${REPORT}: its files add up to ${integer(covered, 'en')} covered lines of ${integer(lines, 'en')} in ${counted.size} files, and its meta.json counts ${integer(meta.executedLines, 'en')} of ${integer(meta.executableLines, 'en')} in ${meta.files}`,
    )
  }

  const sum = (names) => names.map((name) => byName.get(name)).reduce((total, row) => ({ covered: total.covered + row.covered, lines: total.lines + row.lines }), { covered: 0, lines: 0 })

  return { rows, total: sum(TABLE_ROWS), core: sum(CORE), problems }
}

/**
 * The problems of the thresholds file. Only the core takes a threshold, and the file names each module of the core. A
 * threshold is what its module measured when it was set (measured), rounded down to a multiple of five, and never below
 * 80: a module that measured less than 80 takes none (null).
 */
export function thresholdProblems(file) {
  const problems = []
  const entries = Object.entries(file?.thresholds ?? {})
  const show = (value) => (value === null ? 'none' : String(value))

  for (const [module, entry] of entries) {
    // A module written as null, or as anything but an object, gives no figure it measured.
    const { threshold = null, measured } = entry ?? {}

    if (!CORE.includes(module)) {
      problems.push(`${THRESHOLDS}: ${module} takes no threshold; only the core does: ${list(CORE)}`)
    } else if (typeof measured !== 'number' || !(measured >= 0 && measured <= 100)) {
      problems.push(`${THRESHOLDS}: ${module} gives no figure it measured when its threshold was set (measured, from 0 to 100)`)
    } else if (threshold !== null && (typeof threshold !== 'number' || threshold % 5 !== 0)) {
      problems.push(`${THRESHOLDS}: the threshold of ${module}, ${threshold}, is not a multiple of five`)
    } else if (threshold !== null && threshold < 80) {
      problems.push(`${THRESHOLDS}: the threshold of ${module}, ${threshold}, is below 80; a module that measured less than 80 takes none (null)`)
    } else {
      const expected = measured >= 80 ? Math.floor(measured / 5) * 5 : null

      if (threshold !== expected) {
        problems.push(
          `${THRESHOLDS}: the threshold of ${module} is ${show(threshold)}, and it measured ${measured.toFixed(PRECISION)} when it was set: ${expected === null ? 'under 80, it takes none (null)' : `its threshold is ${expected}, rounded down to a multiple of five`}`,
        )
      }
    }
  }

  for (const module of CORE.filter((name) => !entries.some(([key]) => key === name))) {
    problems.push(`${THRESHOLDS}: no threshold for ${module}, a module of the core; give one, or null with what it measured under 80`)
  }

  return problems
}

/** The modules of the core that measure below their threshold. */
export function belowThreshold(table, file) {
  return CORE.flatMap((module) => {
    const threshold = file?.thresholds?.[module]?.threshold ?? null
    const row = table.rows.find((candidate) => candidate.row === module)

    if (typeof threshold !== 'number' || row === undefined || row.covered * 100 >= threshold * row.lines) {
      return []
    }

    return [`${module}: ${integer(row.covered, 'en')} of ${integer(row.lines, 'en')} lines, ${hundredths(row.covered, row.lines, Math.floor)} %, below its threshold of ${threshold} % in ${THRESHOLDS}`]
  })
}

/** What make coverage writes between the marks of a document: the table, with the total, then the core. */
export function blockOf(table, file, language) {
  const words = WORDS[language]
  const threshold = (row) => {
    if (!CORE.includes(row)) {
      return '—'
    }

    const value = file?.thresholds?.[row]?.threshold ?? null

    return value === null ? words.none : `${value} %`
  }
  const line = (label, covered, lines, limit) => `| ${label} | ${integer(covered, language)} | ${integer(lines, language)} | ${percent(covered, lines, language)} | ${limit} |`

  return [
    words.header,
    '| --- | ---: | ---: | ---: | ---: |',
    ...table.rows.map(({ row, covered, lines }) => line(labelOf(row, language), covered, lines, threshold(row))),
    line(words.total, table.total.covered, table.total.lines, '—'),
    '',
    words.coreLine(integer(table.core.covered, language), integer(table.core.lines, language), percent(table.core.covered, table.core.lines, language)),
  ].join('\n')
}

/** What make coverage writes between the marks of a README: the core's figure. */
export const sentenceOf = (table, language) => WORDS[language].sentence(percent(table.core.covered, table.core.lines, language))

/** Where a text's marks are, when it holds each once and in order. */
function marksIn(text) {
  const start = text.indexOf(MARKS.start)
  const end = text.indexOf(MARKS.end)
  const once = (mark) => text.split(mark).length === 2

  return once(MARKS.start) && once(MARKS.end) && start < end ? { start: start + MARKS.start.length, end } : null
}

const marksProblem = (path) => `${path}: needs the marks "${MARKS.start}" and "${MARKS.end}", once each and in this order`

/** A text with a block between its marks, or null when it does not hold them once each and in order. */
export function between(text, block) {
  const marks = marksIn(text)

  return marks === null ? null : `${text.slice(0, marks.start)}\n\n${block}\n\n${text.slice(marks.end)}`
}

/**
 * The percentages a file publishes between its marks, as written without the language's notation: each row's, the
 * total's and the core's for a table, the core's for a sentence. Null when the marks are not there.
 */
export function publishedOf(text, language, kind) {
  const marks = marksIn(text)

  if (marks === null) {
    return null
  }

  const words = WORDS[language]
  const block = text.slice(marks.start, marks.end)
  const figures = new Map()
  const percentage = (cell) => {
    const found = [...cell.matchAll(/(\d+(?:[.,]\d+)*)\s*%/g)].at(-1)

    return found === undefined ? null : number(found[1], language)
  }

  if (kind === 'sentence') {
    figures.set('Core', percentage(block))

    return figures
  }

  for (const line of block.split('\n')) {
    if (line.trim().startsWith('|')) {
      const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim())
      const key = cells[0] === words.total ? 'Total' : (TABLE_ROWS.find((row) => labelOf(row, language) === cells[0]) ?? null)

      if (key !== null) {
        figures.set(key, percentage(cells[3] ?? ''))
      }
    } else if (line.startsWith(words.core)) {
      figures.set('Core', percentage(line))
    }
  }

  return figures
}

/** The problems of a file's published figures against the measured ones: one missing, or more than TOLERANCE apart. */
function compared(figures, table, kind, path) {
  const name = (key) => ({ Common: 'the common code', 'Check commands': "the check commands' row", 'Demo data': "the demo data's row", Total: 'the total', Core: 'the core' })[key] ?? key
  const measured = (key) => (key === 'Total' ? table.total : key === 'Core' ? table.core : table.rows.find((row) => row.row === key))
  const keys = kind === 'table' ? [...TABLE_ROWS, 'Total', 'Core'] : ['Core']

  return keys.flatMap((key) => {
    const published = figures.get(key) ?? null
    const { covered, lines } = measured(key)

    if (published === null) {
      return [`${path}: no published figure for ${name(key)}; run make coverage to publish it again`]
    }

    // The epsilon keeps a difference of exactly TOLERANCE, which floating point may write a hair over it, within.
    return Math.abs(Number(published) - (covered * 100) / lines) > TOLERANCE + 1e-9
      ? [`${path}: ${name(key)} is published as ${published} % and measures ${hundredths(covered, lines)} %, more than ${TOLERANCE} points apart; run make coverage to publish it again`]
      : []
  })
}

/** Every file under a folder, its path from there. */
function filesUnder(folder, base = folder) {
  return existsSync(folder) ? readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(join(folder, entry.name), base) : [relative(base, join(folder, entry.name))])) : []
}

/** The table as make coverage prints it. */
function printed(table, thresholds, meta, files) {
  const label = (row) => labelOf(row, 'en')
  const width = Math.max(...[...table.rows.map((row) => label(row.row)), 'The core'].map((text) => text.length))
  const line = (name, covered, lines, extra = '') => `  ${name.padEnd(width)}  ${integer(covered, 'en').padStart(6)} of ${integer(lines, 'en').padStart(6)} lines  ${percent(covered, lines, 'en').padStart(7)}${extra}`
  const templates = files.filter((file) => file.endsWith('.blade.php')).length
  const php = files.filter((file) => file.endsWith('.php')).length - templates

  return [
    `coverage: the lines of ${SOURCE} the backend's tests ran, from ${REPORT} (${meta.generator}): ${meta.files} of its ${php} PHP files have executable lines, and its ${templates} Blade templates are not measured.`,
    ...table.rows.map(({ row, covered, lines }) => line(label(row), covered, lines, CORE.includes(row) ? `  threshold ${thresholds?.thresholds?.[row]?.threshold ?? 'none'}` : '')),
    line('Total', table.total.covered, table.total.lines),
    line('The core', table.core.covered, table.core.lines),
  ]
}

/**
 * make coverage over a repository: 'write' writes the four files, 'check' compares them with the report and writes
 * nothing, and 'summary' gives the measured table in Markdown and writes nothing. The lines to print, and the problems.
 */
export function run(root, mode = 'write') {
  const read = (path) => readFileSync(join(root, path), 'utf8')
  const exists = (path) => existsSync(join(root, path))

  if (!exists(`${REPORT}/meta.json`) || !exists(`${REPORT}/coverage.jsonl`)) {
    return { lines: [], problems: [`${REPORT}: no report; make coverage writes it`] }
  }

  const meta = JSON.parse(read(`${REPORT}/meta.json`))
  const records = read(`${REPORT}/coverage.jsonl`)
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line))
  const files = filesUnder(join(root, SOURCE))
  const table = tableOf({ meta, records, files, rows: exists(ROWS) ? JSON.parse(read(ROWS)) : {} })
  const thresholds = exists(THRESHOLDS) ? JSON.parse(read(THRESHOLDS)) : {}

  if (mode === 'summary') {
    return { lines: ["### Line coverage of the backend's tests", '', blockOf(table, thresholds, 'en')], problems: table.problems }
  }

  const lines = printed(table, thresholds, meta, files)
  const problems = [...table.problems, ...thresholdProblems(thresholds)]

  if (problems.length > 0) {
    return { lines, problems }
  }

  if (mode === 'check') {
    for (const { path, language, kind } of PUBLISHED) {
      const figures = exists(path) ? publishedOf(read(path), language, kind) : null
      problems.push(...(figures === null ? [marksProblem(path)] : compared(figures, table, kind, path)))
    }

    if (problems.length === 0) {
      lines.push(`coverage: every figure published in ${list(PUBLISHED.map(({ path }) => path))} is within ${TOLERANCE} points of the measured one.`)
    }
  } else {
    const texts = PUBLISHED.map(({ path, language, kind }) => ({ path, text: between(exists(path) ? read(path) : '', kind === 'table' ? blockOf(table, thresholds, language) : sentenceOf(table, language)) }))
    const unmarked = texts.filter(({ text }) => text === null).map(({ path }) => marksProblem(path))

    if (unmarked.length > 0) {
      return { lines, problems: unmarked }
    }

    texts.forEach(({ path, text }) => writeFileSync(join(root, path), text))
    lines.push(`coverage: the table written to docs/coverage.md and docs/es/coverage.md, and the core's figure to README.md and README.es.md.`)
  }

  lines.push('coverage: the HTML report is backend/coverage/html/index.html.')

  return { lines, problems: [...problems, ...belowThreshold(table, thresholds)] }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = process.argv.slice(2).filter((argument) => argument.startsWith('--'))
  const unknown = options.filter((option) => !['--check', '--summary'].includes(option))

  if (unknown.length > 0 || options.length > 1) {
    console.error('usage: node docs/coverage.mjs [--check | --summary] <root of the repository>')
    process.exit(2)
  }

  const mode = options[0] === '--check' ? 'check' : options[0] === '--summary' ? 'summary' : 'write'
  const { lines, problems } = run(resolve(process.argv.slice(2).find((argument) => !argument.startsWith('--')) ?? '/repo'), mode)
  console.log(lines.join('\n'))

  // exitCode, not exit(): Node writes all of a long list to the pipe before it ends.
  if (problems.length > 0) {
    console.error(problems.map((problem) => `  ${problem}`).join('\n'))
    process.exitCode = 1
  }
}
