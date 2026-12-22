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
// Then the web app's unit tests: Vitest runs the tests of make test-frontend with its V8 coverage and writes the
// summary of frontend/coverage, which counts each .ts and .vue file of frontend/src except for the tests and the type
// declarations, a file that no test loads included. This script sums its lines by row: one row for each folder of the
// first level of frontend/src, and two rows of their own, the shadcn-vue components of components/ui and the files at
// the root. It writes that second table to docs/coverage.md and docs/es/coverage.md, between marks of its own, and
// compares it as it compares the first. It fails when the report leaves out a file it counts, counts a file it does not,
// or its files do not add up to its total, and when a file falls in no row. The web app takes no threshold.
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

/** The web app's code: the files of the web report are under it. */
export const WEB_SOURCE = 'frontend/src'

/** The summary of Vitest's V8 coverage (frontend/vitest.config.ts), which make coverage writes. */
export const WEB_REPORT = 'frontend/coverage/coverage-summary.json'

/** Where compose.yaml mounts frontend in the web container, where Vitest runs: the web report's paths start there. */
export const WEB_MOUNT = '/app'

/** The folders of the first level of frontend/src, one row each, in the order of the web app's table. */
export const WEB_FOLDERS = ['api', 'components', 'composables', 'config', 'i18n', 'layouts', 'lib', 'pages', 'router', 'stores']

/**
 * The rows of their own of the web app's table, after its folders: the shadcn-vue components of components/ui, which
 * are the work of others (scripts/security/third-party-files.json), and the files at the root of frontend/src.
 */
export const WEB_OWN_ROWS = ['components/ui', 'Root']

/** Every row of the web app's table, in its order. */
const WEB_TABLE_ROWS = [...WEB_FOLDERS, ...WEB_OWN_ROWS]

/** The marks make coverage writes the web app's table between, in docs/coverage.md and docs/es/coverage.md. */
export const WEB_MARKS = { start: "<!-- make coverage writes the web app's table from here: do not edit by hand -->", end: "<!-- make coverage writes the web app's table up to here -->" }

/** The documents that publish the web app's table, one in each language. */
export const WEB_PUBLISHED = [
  { path: 'docs/coverage.md', language: 'en' },
  { path: 'docs/es/coverage.md', language: 'es' },
]

/** What each language writes in the web app's table. */
const WEB_WORDS = {
  en: {
    header: '| Folder | Covered lines | Lines | Coverage |',
    rows: { components: 'components, except for components/ui', 'components/ui': 'components/ui, from shadcn-vue', Root: 'Root files' },
    total: 'Total',
  },
  es: {
    header: '| Carpeta | Líneas cubiertas | Líneas | Cobertura |',
    rows: { components: 'components, salvo components/ui', 'components/ui': 'components/ui, de shadcn-vue', Root: 'Archivos de la raíz' },
    total: 'Total',
  },
}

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

/** Whether the web app's measure counts a file of frontend/src (its path from there): a .ts or .vue file, except for the tests and the type declarations. */
const countedWeb = (file) => /\.(ts|vue)$/.test(file) && !file.endsWith('.test.ts') && !file.endsWith('.d.ts')

/** The row of a file of frontend/src (its path from there): its folder of the first level, components/ui, Root, or null when it falls in none. */
export function webRowOf(file) {
  const [top, next, ...rest] = file.split('/')

  if (next === undefined) {
    return 'Root'
  }

  if (top === 'components' && next === 'ui' && rest.length > 0) {
    return 'components/ui'
  }

  return WEB_FOLDERS.includes(top) ? top : null
}

const NO_ROW_WEB = `in no row; a .ts or .vue file of frontend/src falls in the row of its folder of the first level (${WEB_FOLDERS.slice(0, -1).join(', ')} or ${WEB_FOLDERS.at(-1)}), or in a row of its own: components/ui, or the root files`

/**
 * The web app's table of its report: the covered lines and lines of each row, with its files, the total, and the
 * problems. `summary` is the summary Vitest writes, each file by its path in the web container and the total, and
 * `files` every file of frontend/src, from there. The report counts each .ts and .vue file of frontend/src except for
 * the tests and the type declarations, a file that no test loads included, and no other file; its files add up to its
 * total; and each file it counts falls in a row.
 */
export function webTableOf({ summary, files }) {
  const problems = []
  const counted = new Set(files.filter(countedWeb))
  const rows = WEB_TABLE_ROWS.map((row) => ({ row, covered: 0, lines: 0, files: [] }))
  const byName = new Map(rows.map((row) => [row.row, row]))
  const prefix = `${WEB_MOUNT}/src/`
  const reported = new Set()
  let covered = 0
  let lines = 0
  let entries = 0

  for (const [path, { lines: counts }] of Object.entries(summary).filter(([key]) => key !== 'total')) {
    entries += 1
    covered += counts.covered
    lines += counts.total

    if (!path.startsWith(prefix)) {
      problems.push(`${WEB_REPORT}: ${path} is not under ${WEB_MOUNT}/src, where the web container holds ${WEB_SOURCE}`)
      continue
    }

    const file = path.slice(prefix.length)
    const row = byName.get(webRowOf(file))
    reported.add(file)

    if (!counted.has(file)) {
      problems.push(`${WEB_SOURCE}/${file}: in the report, and not a .ts or .vue file of frontend/src that the measure counts; run make coverage again`)
    }

    if (row === undefined) {
      problems.push(`${WEB_SOURCE}/${file}: ${NO_ROW_WEB}`)
    } else {
      row.covered += counts.covered
      row.lines += counts.total
      row.files.push(file)
    }
  }

  for (const file of [...counted].filter((path) => !reported.has(path))) {
    problems.push(`${WEB_SOURCE}/${file}: not in the report, which counts every .ts and .vue file of frontend/src except for the tests and the type declarations, those no test loads included (coverage.include in frontend/vitest.config.ts)`)

    if (webRowOf(file) === null) {
      problems.push(`${WEB_SOURCE}/${file}: ${NO_ROW_WEB}`)
    }
  }

  const total = summary.total?.lines ?? {}

  if (total.covered !== covered || total.total !== lines) {
    problems.push(`${WEB_REPORT}: its files add up to ${integer(covered, 'en')} covered lines of ${integer(lines, 'en')} in ${entries} files, and its total counts ${integer(total.covered, 'en')} of ${integer(total.total, 'en')}`)
  }

  const sum = rows.reduce((all, row) => ({ covered: all.covered + row.covered, lines: all.lines + row.lines }), { covered: 0, lines: 0 })

  return { rows, total: sum, problems }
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

/** A row of the web app's table in a language: a folder's name, or what WEB_WORDS calls it. */
const webLabelOf = (row, language) => WEB_WORDS[language].rows[row] ?? row

/** What make coverage writes between the web app's marks: its table, with the total and without a threshold. A row without lines takes a dash. */
export function webBlockOf(table, language) {
  const words = WEB_WORDS[language]
  const line = (label, covered, lines) => `| ${label} | ${integer(covered, language)} | ${integer(lines, language)} | ${lines === 0 ? '—' : percent(covered, lines, language)} |`

  return [words.header, '| --- | ---: | ---: | ---: |', ...table.rows.map(({ row, covered, lines }) => line(webLabelOf(row, language), covered, lines)), line(words.total, table.total.covered, table.total.lines)].join('\n')
}

/** Where a text's marks are, when it holds each once and in order: the backend's, or those of `marks`. */
function marksIn(text, marks = MARKS) {
  const start = text.indexOf(marks.start)
  const end = text.indexOf(marks.end)
  const once = (mark) => text.split(mark).length === 2

  return once(marks.start) && once(marks.end) && start < end ? { start: start + marks.start.length, end } : null
}

const marksProblem = (path, marks = MARKS) => `${path}: needs the marks "${marks.start}" and "${marks.end}", once each and in this order`

/** A text with a block between its marks (the backend's, or those of `marks`), or null when it does not hold them once each and in order. */
export function between(text, block, marks = MARKS) {
  const found = marksIn(text, marks)

  return found === null ? null : `${text.slice(0, found.start)}\n\n${block}\n\n${text.slice(found.end)}`
}

/** The last percentage of a text, as written without the language's notation, or null when it holds none. */
function percentageIn(text, language) {
  const found = [...text.matchAll(/(\d+(?:[.,]\d+)*)\s*%/g)].at(-1)

  return found === undefined ? null : number(found[1], language)
}

/** The cells of a row of a Markdown table, trimmed. */
const cellsOf = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim())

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

  if (kind === 'sentence') {
    figures.set('Core', percentageIn(block, language))

    return figures
  }

  for (const line of block.split('\n')) {
    if (line.trim().startsWith('|')) {
      const cells = cellsOf(line)
      const key = cells[0] === words.total ? 'Total' : (TABLE_ROWS.find((row) => labelOf(row, language) === cells[0]) ?? null)

      if (key !== null) {
        figures.set(key, percentageIn(cells[3] ?? '', language))
      }
    } else if (line.startsWith(words.core)) {
      figures.set('Core', percentageIn(line, language))
    }
  }

  return figures
}

/**
 * The percentages a document publishes between the web app's marks, as written without the language's notation: each
 * row's and the total's, null for a row's dash. Null when the marks are not there.
 */
export function webPublishedOf(text, language) {
  const marks = marksIn(text, WEB_MARKS)

  if (marks === null) {
    return null
  }

  const words = WEB_WORDS[language]
  const figures = new Map()

  for (const line of text.slice(marks.start, marks.end).split('\n').filter((candidate) => candidate.trim().startsWith('|'))) {
    const cells = cellsOf(line)
    const key = cells[0] === words.total ? 'Total' : (WEB_TABLE_ROWS.find((row) => webLabelOf(row, language) === cells[0]) ?? null)

    if (key !== null) {
      figures.set(key, percentageIn(cells[3] ?? '', language))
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

/**
 * The problems of a document's web app's table against the measured one: a figure missing, more than TOLERANCE apart,
 * or published for a row that has no lines now. A row without lines publishes a dash.
 */
function webCompared(figures, table, path) {
  const name = (key) => (key === 'Total' ? "the web app's total" : key === 'Root' ? "the web app's root files" : `the web app's ${key} row`)

  return [...WEB_TABLE_ROWS, 'Total'].flatMap((key) => {
    const { covered, lines } = key === 'Total' ? table.total : table.rows.find((row) => row.row === key)
    const published = figures.get(key) ?? null

    if (lines === 0 && figures.has(key)) {
      return published === null ? [] : [`${path}: ${name(key)} is published as ${published} % and has no lines now; run make coverage to publish it again`]
    }

    if (published === null) {
      return [`${path}: no published figure for ${name(key)}; run make coverage to publish it again`]
    }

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

/** The web app's table as make coverage prints it. */
function webPrinted(table) {
  const label = (row) => webLabelOf(row, 'en')
  const width = Math.max(...table.rows.map((row) => label(row.row).length))
  const line = (name, covered, lines) => `  ${name.padEnd(width)}  ${integer(covered, 'en').padStart(6)} of ${integer(lines, 'en').padStart(6)} lines  ${(lines === 0 ? '—' : percent(covered, lines, 'en')).padStart(7)}`
  const files = table.rows.reduce((count, row) => count + row.files.length, 0)

  return [
    `coverage: the lines of ${WEB_SOURCE} the web app's unit tests ran, from ${WEB_REPORT} (Vitest's V8 coverage): its ${files} .ts and .vue files, except for the tests and the type declarations.`,
    ...table.rows.map(({ row, covered, lines }) => line(label(row), covered, lines)),
    line('Total', table.total.covered, table.total.lines),
  ]
}

/**
 * make coverage over a repository: 'write' writes the four files, 'check' compares them with the reports and writes
 * nothing, and 'summary' gives both measured tables in Markdown and writes nothing. The lines to print, and the problems.
 */
export function run(root, mode = 'write') {
  const read = (path) => readFileSync(join(root, path), 'utf8')
  const exists = (path) => existsSync(join(root, path))

  if (!exists(`${REPORT}/meta.json`) || !exists(`${REPORT}/coverage.jsonl`)) {
    return { lines: [], problems: [`${REPORT}: no report; make coverage writes it`] }
  }

  if (!exists(WEB_REPORT)) {
    return { lines: [], problems: [`${WEB_REPORT}: no report; make coverage writes it`] }
  }

  const meta = JSON.parse(read(`${REPORT}/meta.json`))
  const records = read(`${REPORT}/coverage.jsonl`)
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line))
  const files = filesUnder(join(root, SOURCE))
  const table = tableOf({ meta, records, files, rows: exists(ROWS) ? JSON.parse(read(ROWS)) : {} })
  const thresholds = exists(THRESHOLDS) ? JSON.parse(read(THRESHOLDS)) : {}
  const web = webTableOf({ summary: JSON.parse(read(WEB_REPORT)), files: filesUnder(join(root, WEB_SOURCE)) })

  if (mode === 'summary') {
    return {
      lines: ["### Line coverage of the backend's tests", '', blockOf(table, thresholds, 'en'), '', "### Line coverage of the web app's unit tests", '', webBlockOf(web, 'en')],
      problems: [...table.problems, ...web.problems],
    }
  }

  const lines = [...printed(table, thresholds, meta, files), ...webPrinted(web)]
  const problems = [...table.problems, ...thresholdProblems(thresholds), ...web.problems]

  if (problems.length > 0) {
    return { lines, problems }
  }

  if (mode === 'check') {
    for (const { path, language, kind } of PUBLISHED) {
      const figures = exists(path) ? publishedOf(read(path), language, kind) : null
      problems.push(...(figures === null ? [marksProblem(path)] : compared(figures, table, kind, path)))
    }

    for (const { path, language } of WEB_PUBLISHED) {
      const figures = exists(path) ? webPublishedOf(read(path), language) : null
      problems.push(...(figures === null ? [marksProblem(path, WEB_MARKS)] : webCompared(figures, web, path)))
    }

    if (problems.length === 0) {
      lines.push(`coverage: every figure published in ${list(PUBLISHED.map(({ path }) => path))} is within ${TOLERANCE} points of the measured one.`)
    }
  } else {
    // Each file's text with its blocks: the backend's table or the core's figure, then the web app's table, which goes
    // into the same documents. Nothing is written while a file lacks its marks.
    const texts = new Map(PUBLISHED.map(({ path }) => [path, exists(path) ? read(path) : '']))
    const unmarked = []

    for (const { path, language, kind } of PUBLISHED) {
      const text = between(texts.get(path), kind === 'table' ? blockOf(table, thresholds, language) : sentenceOf(table, language))

      if (text === null) {
        unmarked.push(marksProblem(path))
      } else {
        texts.set(path, text)
      }
    }

    for (const { path, language } of WEB_PUBLISHED) {
      const text = between(texts.get(path) ?? (exists(path) ? read(path) : ''), webBlockOf(web, language), WEB_MARKS)

      if (text === null) {
        unmarked.push(marksProblem(path, WEB_MARKS))
      } else {
        texts.set(path, text)
      }
    }

    if (unmarked.length > 0) {
      return { lines, problems: unmarked }
    }

    texts.forEach((text, path) => writeFileSync(join(root, path), text))
    lines.push(`coverage: the backend's table and the web app's written to docs/coverage.md and docs/es/coverage.md, and the core's figure to README.md and README.es.md.`)
  }

  lines.push("coverage: the HTML report is backend/coverage/html/index.html, and the web app's report of each file's lines frontend/coverage/lcov.info.")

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
