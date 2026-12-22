// The coverage script (coverage.mjs) on small reports and a repository written here: how it sums each file of
// backend/app into one row, a row of its own when the rows file names it, holds the rows file to its rules, writes the
// table and the sentence between their marks in both languages, holds the thresholds file to its rule and the core to
// its thresholds, and compares what is published with what is measured without writing. And the web app's report: how
// it sums each file of frontend/src into the row of its folder, or into the rows of components/ui and of the root,
// holds the report to every .ts and .vue file of frontend/src and to its total, writes the second table between its own
// marks, and compares it. make test-tools runs it.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { describe, it } from 'node:test'
import { belowThreshold, blockOf, run, sentenceOf, tableOf, thresholdProblems, webBlockOf, webTableOf } from './coverage.mjs'
import { compareMarkdown, Exceptions } from './translations.mjs'

const START = '<!-- make coverage writes from here: do not edit by hand -->'
const END = '<!-- make coverage writes up to here -->'
const WEB_START = "<!-- make coverage writes the web app's table from here: do not edit by hand -->"
const WEB_END = "<!-- make coverage writes the web app's table up to here -->"

/** The files of the sample report: their path under backend/app, their executable lines and those the tests ran. */
const RECORDS = [
  ['Http/Middleware/SecurityHeaders.php', 40, 36],
  ['Modules/Billing/Documents/IssueDocument.php', 1500, 1395],
  ['Modules/Billing/Lang/en/billing.php', 500, 500],
  ['Modules/Catalog/Items/ItemController.php', 300, 240],
  ['Modules/Delivery/Pdf/DocumentPdf.php', 800, 692],
  ['Modules/Developers/ApiKeys/ApiKeyController.php', 600, 510],
  ['Modules/Dian/Transmission/SendBillSync.php', 1000, 880],
  ['Modules/Identity/Auth/SignIn.php', 700, 630],
  ['Modules/Payments/Recording/RecordPayment.php', 400, 340],
  ['Modules/Reference/Municipalities.php', 100, 70],
  ['Modules/Workspace/Dashboard.php', 400, 360],
  ['Providers/AppServiceProvider.php', 10, 10],
  ['Rules/ValidNit.php', 10, 8],
  ['Support/Money/Decimal.php', 140, 126],
  // The files the rows file names, which count in a row of their own: two check commands and some demo data.
  ['Modules/Billing/Console/StressNumberingCommand.php', 120, 3],
  ['Support/Cloud/CloudCheckCommand.php', 380, 0],
  ['Modules/Billing/Database/Seeders/DemoSeeder.php', 160, 0],
  ['Modules/Catalog/Lang/en/demo.php', 20, 20],
  ['Modules/Catalog/Lang/es/demo.php', 20, 20],
]

/** Files of backend/app the report leaves out: an interface, without executable lines, and data that is not PHP. */
const OTHER_FILES = ['Modules/Billing/Contracts/InvoiceLedger.php', 'Modules/Reference/Data/divipola.json']

const FILES = [...RECORDS.map(([file]) => file), ...OTHER_FILES]

/** The rows file of the sample repository: each row of its own with its files. */
const ROWS = {
  $comment: 'The rows of their own of the sample repository.',
  rows: {
    'Check commands': ['Modules/Billing/Console/StressNumberingCommand.php', 'Support/Cloud/CloudCheckCommand.php'],
    'Demo data': ['Modules/Billing/Database/Seeders/DemoSeeder.php', 'Modules/Catalog/Lang/en/demo.php', 'Modules/Catalog/Lang/es/demo.php'],
  },
}

const THRESHOLDS = {
  $comment: 'The thresholds of the sample repository.',
  thresholds: {
    Billing: { threshold: 90, measured: 94.8 },
    Dian: { threshold: 85, measured: 88 },
    Delivery: { threshold: 85, measured: 86.5 },
    Payments: { threshold: 85, measured: 85 },
  },
}

/** The files of the sample web report: their path under frontend/src, their lines and those the tests ran. */
const WEB_RECORDS = [
  ['App.vue', 1, 0],
  ['main.ts', 6, 0],
  ['api/client.ts', 40, 30],
  ['api/types.ts', 0, 0],
  ['components/InvoiceTable.vue', 120, 90],
  ['components/invoice/InvoiceEditor.vue', 1200, 840],
  ['components/ui/button/Button.vue', 10, 4],
  ['components/ui/button/index.ts', 5, 5],
  ['components/ui/card/index.ts', 0, 0],
  ['composables/useTheme.ts', 30, 27],
  ['config/product.ts', 4, 4],
  ['i18n/en.ts', 0, 0],
  ['i18n/index.ts', 20, 15],
  ['layouts/AppLayout.vue', 60, 0],
  ['lib/money.ts', 50, 48],
  ['pages/InvoicePage.vue', 200, 120],
  ['router/index.ts', 40, 10],
  ['stores/session.ts', 25, 20],
]

/** Files of frontend/src the web report leaves out: tests, a type declaration, a style sheet and data. */
const WEB_OTHER_FILES = ['lib/money.test.ts', 'pages/InvoicePage.test.ts', 'env.d.ts', 'main.css', 'config/product.json']

const WEB_FILES = [...WEB_RECORDS.map(([file]) => file), ...WEB_OTHER_FILES]

const DOCS = {
  'docs/coverage.md': `# Test coverage\n\n**English** · [Español](es/coverage.md)\n\nWhat the backend's tests run.\n\n## By module\n\n${START}\n\nNot measured yet.\n\n${END}\n\nThe last run wrote this table.\n\n## The web app\n\n${WEB_START}\n\nThe web app is not measured yet.\n\n${WEB_END}\n\nThe last run wrote this table too.\n`,
  'docs/es/coverage.md': `# Cobertura de las pruebas\n\n[English](../coverage.md) · **Español**\n\nLo que recorren las pruebas del backend.\n\n## Por módulo\n\n${START}\n\nTodavía sin medir.\n\n${END}\n\nLa última corrida escribió esta tabla.\n\n## La aplicación web\n\n${WEB_START}\n\nLa aplicación web todavía sin medir.\n\n${WEB_END}\n\nLa última corrida también escribió esta tabla.\n`,
  'README.md': `# dian-einvoice\n\n**English** · [Español](README.es.md)\n\nElectronic invoicing.\n\n## Quality\n\n${START}\n\nNot measured yet.\n\n${END}\n\nKnown gaps are written down.\n`,
  'README.es.md': `# dian-einvoice\n\n[English](README.md) · **Español**\n\nFacturación electrónica.\n\n## Calidad\n\n${START}\n\nTodavía sin medir.\n\n${END}\n\nLos vacíos conocidos están por escrito.\n`,
}

/** The report of a list of records: its records, and its meta.json with the totals they give unless told otherwise. */
function report(records = RECORDS, totals = {}) {
  const list = records.map(([file, executable, executed]) => ({ file, executable, executed }))
  const meta = {
    schemaVersion: 1,
    generator: 'php-code-coverage 14.6.0',
    generatedAt: '2026-12-15T09:00:00+00:00',
    sourceRoot: '/app/app',
    branchCoverage: false,
    gapsOnly: false,
    files: list.length,
    executableLines: list.reduce((sum, record) => sum + record.executable, 0),
    executedLines: list.reduce((sum, record) => sum + record.executed, 0),
    ...totals,
  }

  return { meta, records: list }
}

/** The table of a list of records, with the files of backend/app the report holds and those it leaves out. */
const tableFor = (records = RECORDS, rows = ROWS) => tableOf({ ...report(records), files: [...records.map(([file]) => file), ...OTHER_FILES], rows })

const write = (root, path, text) => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}

/** Writes the report of a list of records where make coverage leaves it. */
function measure(root, records) {
  const { meta, records: list } = report(records)
  write(root, 'backend/coverage/jsonl/meta.json', `${JSON.stringify(meta, null, 4)}\n`)
  write(root, 'backend/coverage/jsonl/coverage.jsonl', list.map((record) => `${JSON.stringify(record)}\n`).join(''))
}

/**
 * The summary Vitest writes for a list of web records, as its V8 coverage writes it in the web container, where
 * frontend is /app: each file by its path there, and the total its files give unless told otherwise.
 */
function webReport(records = WEB_RECORDS, totals = {}) {
  const counts = (total, covered) => ({ total, covered, skipped: 0, pct: total === 0 ? 100 : Math.floor((10000 * covered) / total) / 100 })
  const sum = records.reduce((all, [, total, covered]) => ({ total: all.total + total, covered: all.covered + covered }), { total: 0, covered: 0 })
  const summary = { total: { lines: counts(totals.total ?? sum.total, totals.covered ?? sum.covered), functions: counts(0, 0) } }

  for (const [file, total, covered] of records) {
    summary[`/app/src/${file}`] = { lines: counts(total, covered), functions: counts(0, 0) }
  }

  return summary
}

/** The web app's table of a list of web records, with the files of frontend/src the report holds and those it leaves out. */
const webTableFor = (records = WEB_RECORDS) => webTableOf({ summary: webReport(records), files: [...records.map(([file]) => file), ...WEB_OTHER_FILES] })

/** Writes the web report of a list of web records where make coverage leaves it. */
const measureWeb = (root, records) => write(root, 'frontend/coverage/coverage-summary.json', `${JSON.stringify(webReport(records))}\n`)

/**
 * A repository in a temporary folder: the files of backend/app and frontend/src, both reports (the web one unless
 * web is false), the rows file, the thresholds and the four documents.
 */
function repository({ records = RECORDS, files = FILES, webRecords = WEB_RECORDS, webFiles = WEB_FILES, web = true, texts = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'coverage-'))

  for (const file of files) {
    write(root, `backend/app/${file}`, '<?php\n')
  }

  for (const file of webFiles) {
    write(root, `frontend/src/${file}`, '\n')
  }

  measure(root, records)

  if (web) {
    measureWeb(root, webRecords)
  }

  write(root, 'e2e/docs/coverage-rows.json', `${JSON.stringify(ROWS, null, 2)}\n`)
  write(root, 'e2e/docs/coverage-thresholds.json', `${JSON.stringify(THRESHOLDS, null, 2)}\n`)

  for (const [path, text] of Object.entries({ ...DOCS, ...texts })) {
    write(root, path, text)
  }

  return root
}

/** Every file of a folder, with its text and the time it was last written. */
function snapshot(root) {
  const files = {}
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name)

      if (entry.isDirectory()) {
        walk(path)
      } else {
        files[relative(root, path)] = { text: readFileSync(path, 'utf8'), written: statSync(path).mtimeMs }
      }
    }
  }
  walk(root)

  return files
}

const read = (root, path) => readFileSync(join(root, path), 'utf8')

/** The translations check on a pair of documents of the sample repository. */
function compare(original, translation, originalText, translationText) {
  const pairs = { 'docs/coverage.md': 'docs/es/coverage.md', 'README.md': 'README.es.md' }
  const anchors = { 'docs/coverage.md': ['test-coverage', 'by-module'], 'docs/es/coverage.md': ['cobertura-de-las-pruebas', 'por-módulo'] }

  return compareMarkdown({ original, translation, originalText, translationText, pairOf: (path) => pairs[path] ?? null, exists: () => true, anchorsFor: (path) => anchors[path] ?? [], exceptions: new Exceptions() })
}

const NO_ROW = 'in no row; a file of backend/app belongs to one of the nine modules of app/Modules, or to the common code of app/Http, app/Providers, app/Rules and app/Support'

describe('the table', () => {
  it('sums each file of the report into one row, and the rows add up to the report’s total', () => {
    const table = tableFor()

    assert.deepEqual(table.problems, [])
    assert.deepEqual(
      table.rows.map(({ row, covered, lines }) => [row, covered, lines]),
      [
        ['Billing', 1895, 2000],
        ['Catalog', 240, 300],
        ['Delivery', 692, 800],
        ['Developers', 510, 600],
        ['Dian', 880, 1000],
        ['Identity', 630, 700],
        ['Payments', 340, 400],
        ['Reference', 70, 100],
        ['Workspace', 360, 400],
        ['Common', 180, 200],
        ['Check commands', 3, 500],
        ['Demo data', 40, 200],
      ],
    )
    assert.deepEqual(
      table.rows.flatMap((row) => row.files).sort(),
      RECORDS.map(([file]) => file).sort(),
    )
    assert.deepEqual(table.rows.find((row) => row.row === 'Billing').files, ['Modules/Billing/Documents/IssueDocument.php', 'Modules/Billing/Lang/en/billing.php'])
    assert.deepEqual(table.total, { covered: 5840, lines: 7200 })
    assert.deepEqual(table.core, { covered: 3807, lines: 4200 })
  })

  it('counts each file the rows file names in its row of its own, and not in its module or the common code', () => {
    const row = (table, name) => table.rows.find((candidate) => candidate.row === name)
    const table = tableFor()

    assert.deepEqual(row(table, 'Check commands').files, ['Modules/Billing/Console/StressNumberingCommand.php', 'Support/Cloud/CloudCheckCommand.php'])
    assert.deepEqual(row(table, 'Demo data').files, ['Modules/Billing/Database/Seeders/DemoSeeder.php', 'Modules/Catalog/Lang/en/demo.php', 'Modules/Catalog/Lang/es/demo.php'])
    assert.deepEqual(row(table, 'Catalog').files, ['Modules/Catalog/Items/ItemController.php'])
    assert.deepEqual(row(table, 'Common').files, ['Http/Middleware/SecurityHeaders.php', 'Providers/AppServiceProvider.php', 'Rules/ValidNit.php', 'Support/Money/Decimal.php'])

    // Left out of the rows file, the Catalog's demo texts count in Catalog again, and the total stays the same.
    const unlisted = tableFor(RECORDS, { rows: { ...ROWS.rows, 'Demo data': ['Modules/Billing/Database/Seeders/DemoSeeder.php'] } })

    assert.deepEqual(unlisted.problems, [])
    assert.deepEqual([row(unlisted, 'Catalog').covered, row(unlisted, 'Catalog').lines], [280, 340])
    assert.deepEqual([row(unlisted, 'Demo data').covered, row(unlisted, 'Demo data').lines], [0, 160])
    assert.deepEqual(unlisted.total, table.total)

    // A file the rows file names is held when backend/app holds it, even when the report counts no lines of it, and
    // even outside the folders of the modules and the common code.
    const seeder = 'Modules/Dian/Database/Seeders/DemoSeeder.php'
    const command = 'Console/QuietCheckCommand.php'
    const quiet = tableOf({
      ...report(RECORDS),
      files: [...FILES, seeder, command],
      rows: { rows: { 'Check commands': [...ROWS.rows['Check commands'], command], 'Demo data': [...ROWS.rows['Demo data'], seeder] } },
    })

    assert.deepEqual(quiet.problems, [])
    assert.deepEqual([row(quiet, 'Demo data').covered, row(quiet, 'Demo data').lines], [40, 200])
  })

  it('fails on a rows file that names a file backend/app does not hold, names a file twice, names a row the table does not have, or gives a row of its own no files, and writes nothing', () => {
    const at = 'e2e/docs/coverage-rows.json'
    const none = (name) => `${at}: no list of files for ${name}; name each of its files by its path from backend/app`
    const wrong = {
      rows: {
        'Check commands': ['Modules/Billing/Console/StressNumberingCommand.php', 'Modules/Dian/Console/GoneCommand.php', 'Support/Cloud/CloudCheckCommand.php', 'Support/Cloud/CloudCheckCommand.php'],
        Reports: ['Modules/Workspace/Dashboard.php'],
      },
    }
    const problems = [
      `${at}: Check commands names backend/app/Modules/Dian/Console/GoneCommand.php, and backend/app holds no such file`,
      `${at}: backend/app/Support/Cloud/CloudCheckCommand.php is named twice; a file counts in one row only`,
      none('Demo data'),
      `${at}: Reports is not a row of the table; the rows of their own are Check commands and Demo data`,
    ]

    assert.deepEqual(tableFor(RECORDS, wrong).problems, problems)
    assert.deepEqual(tableFor(RECORDS, { rows: { ...ROWS.rows, 'Check commands': [...ROWS.rows['Check commands'], 'Modules/Catalog/Lang/en/demo.php'] } }).problems, [
      `${at}: backend/app/Modules/Catalog/Lang/en/demo.php is named twice; a file counts in one row only`,
    ])
    assert.deepEqual(tableFor(RECORDS, { rows: { ...ROWS.rows, 'Demo data': [] } }).problems, [none('Demo data')])
    assert.deepEqual(tableFor(RECORDS, { rows: { ...ROWS.rows, 'Demo data': [...ROWS.rows['Demo data'], 42] } }).problems, [none('Demo data')])
    assert.deepEqual(tableOf({ ...report(RECORDS), files: FILES }).problems, [none('Check commands'), none('Demo data')])

    const root = repository()
    write(root, at, `${JSON.stringify(wrong, null, 2)}\n`)
    const before = snapshot(root)

    assert.deepEqual(run(root, 'write').problems, problems)
    assert.deepEqual(run(root, 'check').problems, problems)
    assert.deepEqual(snapshot(root), before)
  })

  it('fails on a file of backend/app in no row, whether the report counts its lines or it has none, and writes nothing', () => {
    const records = [...RECORDS, ['Console/Kernel.php', 30, 20], ['Modules/Reports/Summary.php', 10, 5]]
    const table = tableOf({ ...report(records), files: [...records.map(([file]) => file), ...OTHER_FILES, 'helpers.php'], rows: ROWS })

    assert.deepEqual(table.problems, [`backend/app/Console/Kernel.php: ${NO_ROW}`, `backend/app/Modules/Reports/Summary.php: ${NO_ROW}`, `backend/app/helpers.php: ${NO_ROW}`])

    const root = repository({ files: [...FILES, 'helpers.php'] })
    const before = snapshot(root)

    assert.deepEqual(run(root, 'write').problems, [`backend/app/helpers.php: ${NO_ROW}`])
    assert.deepEqual(run(root, 'check').problems, [`backend/app/helpers.php: ${NO_ROW}`])
    assert.deepEqual(snapshot(root), before)
  })

  it('fails on a file the report counts twice, a file backend/app does not hold, and a report whose files do not add up to its total', () => {
    const twice = tableOf({ ...report(RECORDS), records: report([...RECORDS, RECORDS[6]]).records, files: FILES, rows: ROWS })
    const removed = [...RECORDS, ['Modules/Billing/Old/Removed.php', 10, 0]]
    const stale = tableOf({ ...report(removed), files: FILES, rows: ROWS })
    const totals = (changes) => tableOf({ ...report(RECORDS, changes), files: FILES, rows: ROWS }).problems
    const counts = (covered, lines, files) => `backend/coverage/jsonl: its files add up to 5,840 covered lines of 7,200 in 19 files, and its meta.json counts ${covered} of ${lines} in ${files}`

    assert.deepEqual(twice.problems, ['backend/app/Modules/Dian/Transmission/SendBillSync.php: counted twice in the report'])
    assert.deepEqual(stale.problems, ['backend/app/Modules/Billing/Old/Removed.php: in the report, but not in backend/app; run make coverage again'])
    assert.deepEqual(totals({ executableLines: 7201 }), [counts('5,840', '7,201', 19)])
    assert.deepEqual(totals({ executedLines: 5839 }), [counts('5,839', '7,200', 19)])
    assert.deepEqual(totals({ files: 20 }), [counts('5,840', '7,200', 20)])
  })
})

describe('the marks', () => {
  it('write the table and the sentence between the marks of the four files, the web app’s table between its own, and nothing else', () => {
    const root = repository()
    const before = snapshot(root)
    const table = tableFor()
    const web = webTableFor()

    assert.deepEqual(run(root, 'write').problems, [])

    const after = snapshot(root)
    assert.equal(after['docs/coverage.md'].text, DOCS['docs/coverage.md'].replace('Not measured yet.', blockOf(table, THRESHOLDS, 'en')).replace('The web app is not measured yet.', webBlockOf(web, 'en')))
    assert.equal(after['docs/es/coverage.md'].text, DOCS['docs/es/coverage.md'].replace('Todavía sin medir.', blockOf(table, THRESHOLDS, 'es')).replace('La aplicación web todavía sin medir.', webBlockOf(web, 'es')))
    assert.equal(after['README.md'].text, DOCS['README.md'].replace('Not measured yet.', sentenceOf(table, 'en')))
    assert.equal(after['README.es.md'].text, DOCS['README.es.md'].replace('Todavía sin medir.', sentenceOf(table, 'es')))

    for (const path of Object.keys(before).filter((path) => !(path in DOCS))) {
      assert.deepEqual(after[path], before[path], path)
    }
  })

  it('write the figures in each language’s notation, which the translations check reads as the same figures', () => {
    const table = tableFor()
    const en = blockOf(table, THRESHOLDS, 'en')
    const es = blockOf(table, THRESHOLDS, 'es')

    assert.ok(en.startsWith('| Module | Covered lines | Lines | Coverage | Threshold |\n| --- | ---: | ---: | ---: | ---: |\n| Billing | 1,895 | 2,000 | 94.8 % | 90 % |\n'), en)
    assert.ok(es.startsWith('| Módulo | Líneas cubiertas | Líneas | Cobertura | Umbral |\n| --- | ---: | ---: | ---: | ---: |\n| Billing | 1.895 | 2.000 | 94,8 % | 90 % |\n'), es)
    assert.ok(en.includes('\n| Catalog | 240 | 300 | 80.0 % | — |\n'), en)
    assert.ok(en.includes('\n| Common code: Http, Providers, Rules, Support | 180 | 200 | 90.0 % | — |\n| Check commands | 3 | 500 | 0.6 % | — |\n| Demo data | 40 | 200 | 20.0 % | — |\n| Total | 5,840 | 7,200 | 81.1 % | — |\n'), en)
    assert.ok(es.includes('\n| Código común: Http, Providers, Rules, Support | 180 | 200 | 90,0 % | — |\n| Comandos de revisión | 3 | 500 | 0,6 % | — |\n| Datos de ejemplo | 40 | 200 | 20,0 % | — |\n| Total | 5.840 | 7.200 | 81,1 % | — |\n'), es)
    assert.ok(en.endsWith('\n\nThe core, the modules a document goes through (Billing, Dian, Delivery and Payments): 3,807 of 4,200 lines, 90.6 %.'), en)
    assert.ok(es.endsWith('\n\nEl núcleo, los módulos por los que pasa un documento (Billing, Dian, Delivery y Payments): 3.807 de 4.200 líneas, 90,6 %.'), es)
    assert.equal(sentenceOf(table, 'en'), "Of the code a document goes through, the backend's tests run 90.6 % of the lines. [docs/coverage.md](docs/coverage.md#by-module) gives each module's figure, and says what the measure leaves out.")
    assert.equal(sentenceOf(table, 'es'), 'Del código por el que pasa un documento, las pruebas del backend ejecutan el 90,6 % de las líneas. [docs/es/coverage.md](docs/es/coverage.md#por-módulo) da la cifra de cada módulo y dice lo que la medida deja por fuera.')

    const documents = compare('docs/coverage.md', 'docs/es/coverage.md', DOCS['docs/coverage.md'].replace('Not measured yet.', en), DOCS['docs/es/coverage.md'].replace('Todavía sin medir.', es))
    const readmes = compare('README.md', 'README.es.md', DOCS['README.md'].replace('Not measured yet.', sentenceOf(table, 'en')), DOCS['README.es.md'].replace('Todavía sin medir.', sentenceOf(table, 'es')))
    assert.deepEqual(documents.problems, [])
    assert.equal(documents.counts.figures, 46)
    assert.deepEqual(readmes.problems, [])
    assert.deepEqual([readmes.counts.figures, readmes.counts.links], [1, 1])
  })

  it('fail, and nothing is written, when a file lacks a mark, holds one twice or holds them out of order', () => {
    const root = repository({
      texts: {
        'docs/coverage.md': DOCS['docs/coverage.md'].replace(START, `${START}\n\n${START}`),
        'docs/es/coverage.md': DOCS['docs/es/coverage.md'].replace(START, '(start)').replace(END, START).replace('(start)', END),
        'README.es.md': DOCS['README.es.md'].replace(END, ''),
      },
    })
    const before = snapshot(root)
    const marks = `needs the marks "${START}" and "${END}", once each and in this order`

    assert.deepEqual(run(root, 'write').problems, [`docs/coverage.md: ${marks}`, `docs/es/coverage.md: ${marks}`, `README.es.md: ${marks}`])
    assert.deepEqual(snapshot(root), before)
  })
})

describe('the thresholds', () => {
  const file = (changes, without = []) => ({
    thresholds: Object.fromEntries(Object.entries({ ...THRESHOLDS.thresholds, ...changes }).filter(([module]) => !without.includes(module))),
  })
  const at = 'e2e/docs/coverage-thresholds.json'

  it('take a file that gives each core module its threshold, or none when it measured under 80', () => {
    assert.deepEqual(thresholdProblems(THRESHOLDS), [])
    assert.deepEqual(thresholdProblems(file({ Payments: { threshold: null, measured: 78.3 } })), [])
  })

  it('reject a threshold for a module outside the core, and a file that leaves a core module out, before anything is written', () => {
    const wrong = file({ Catalog: { threshold: 80, measured: 80 } }, ['Payments'])
    const problems = [
      `${at}: Catalog takes no threshold; only the core does: Billing, Dian, Delivery and Payments`,
      `${at}: no threshold for Payments, a module of the core; give one, or null with what it measured under 80`,
    ]

    assert.deepEqual(thresholdProblems(wrong), problems)

    const root = repository()
    write(root, at, `${JSON.stringify(wrong, null, 2)}\n`)
    const before = snapshot(root)

    assert.deepEqual(run(root, 'write').problems, problems)
    assert.deepEqual(run(root, 'check').problems, problems)
    assert.deepEqual(snapshot(root), before)
  })

  it('reject a threshold that is not a multiple of five, or that is below 80', () => {
    assert.deepEqual(thresholdProblems(file({ Billing: { threshold: 92, measured: 94.8 }, Dian: { threshold: 75, measured: 76.2 }, Delivery: { threshold: 85.5, measured: 86.5 } })), [
      `${at}: the threshold of Billing, 92, is not a multiple of five`,
      `${at}: the threshold of Dian, 75, is below 80; a module that measured less than 80 takes none (null)`,
      `${at}: the threshold of Delivery, 85.5, is not a multiple of five`,
    ])
  })

  it('reject a threshold that is not what its module measured when it was set, rounded down to a multiple of five, and a module without that figure', () => {
    assert.deepEqual(thresholdProblems(file({ Billing: { threshold: 90, measured: 78 }, Dian: { threshold: 85 }, Delivery: { threshold: 80, measured: 86.5 }, Payments: { threshold: null, measured: 85 } })), [
      `${at}: the threshold of Billing is 90, and it measured 78.0 when it was set: under 80, it takes none (null)`,
      `${at}: Dian gives no figure it measured when its threshold was set (measured, from 0 to 100)`,
      `${at}: the threshold of Delivery is 80, and it measured 86.5 when it was set: its threshold is 85, rounded down to a multiple of five`,
      `${at}: the threshold of Payments is none, and it measured 85.0 when it was set: its threshold is 85, rounded down to a multiple of five`,
    ])
    assert.deepEqual(thresholdProblems(file({ Billing: { threshold: null, measured: 100.5 }, Dian: { threshold: null, measured: -1 }, Payments: null })), [
      `${at}: Billing gives no figure it measured when its threshold was set (measured, from 0 to 100)`,
      `${at}: Dian gives no figure it measured when its threshold was set (measured, from 0 to 100)`,
      `${at}: Payments gives no figure it measured when its threshold was set (measured, from 0 to 100)`,
    ])
  })

  it('fail when a core module measures below its threshold, once its figures are written, and pass at it, or without one', () => {
    const below = RECORDS.map((record) => (record[0].startsWith('Modules/Payments/') ? [record[0], 400, 339] : record))
    const low = RECORDS.map((record) => (record[0].startsWith('Modules/Payments/') ? [record[0], 400, 100] : record))
    const message = `Payments: 339 of 400 lines, 84.75 %, below its threshold of 85 % in ${at}`

    assert.deepEqual(belowThreshold(tableFor(below), THRESHOLDS), [message])
    assert.deepEqual(belowThreshold(tableFor(), THRESHOLDS), [])
    assert.deepEqual(belowThreshold(tableFor(low), file({ Payments: { threshold: null, measured: 25 } })), [])

    const root = repository({ records: below })

    assert.deepEqual(run(root, 'write').problems, [message])
    assert.ok(read(root, 'docs/coverage.md').includes('\n| Payments | 339 | 400 | 84.8 % | 85 % |\n'))
    assert.deepEqual(run(root, 'check').problems, [message])
  })
})

describe('the comparison', () => {
  /** The records with Billing's first file at another count of executed lines. */
  const billing = (executed) => RECORDS.map((record) => (record[0] === 'Modules/Billing/Documents/IssueDocument.php' ? [record[0], 1500, executed] : record))
  const apart = (path, what, published, measured) => `${path}: ${what} is published as ${published} % and measures ${measured} %, more than 0.5 points apart; run make coverage to publish it again`

  it('passes, and writes nothing, when every published figure is within half a point of the measured one', () => {
    const root = repository()
    assert.deepEqual(run(root, 'write').problems, [])
    measure(root, billing(1403))
    const before = snapshot(root)

    assert.deepEqual(run(root, 'check').problems, [])
    assert.deepEqual(snapshot(root), before)
  })

  it('fails, and writes nothing, when a published figure is more than half a point from the measured one', () => {
    const root = repository()
    assert.deepEqual(run(root, 'write').problems, [])
    // Billing's first file and the first check command both run more lines than when the figures were written.
    measure(root, billing(1409).map((record) => (record[0] === 'Modules/Billing/Console/StressNumberingCommand.php' ? [record[0], 120, 10] : record)))
    write(root, 'README.es.md', read(root, 'README.es.md').replace('90,6 %', '92,0 %'))
    const before = snapshot(root)
    const checks = "the check commands' row"

    assert.deepEqual(run(root, 'check').problems, [
      apart('docs/coverage.md', 'Billing', '94.8', '95.45'),
      apart('docs/coverage.md', checks, '0.6', '2.00'),
      apart('docs/es/coverage.md', 'Billing', '94.8', '95.45'),
      apart('docs/es/coverage.md', checks, '0.6', '2.00'),
      apart('README.es.md', 'the core', '92.0', '90.98'),
    ])
    assert.deepEqual(snapshot(root), before)
  })

  it('fails when a published figure is missing, or the marks around it', () => {
    const root = repository()
    assert.deepEqual(run(root, 'write').problems, [])
    write(root, 'docs/coverage.md', read(root, 'docs/coverage.md').replace(/^\| Payments .*\n/m, ''))
    write(root, 'docs/es/coverage.md', read(root, 'docs/es/coverage.md').replace(/^\| Datos de ejemplo .*\n/m, ''))
    write(root, 'README.md', read(root, 'README.md').replace(END, ''))

    assert.deepEqual(run(root, 'check').problems, [
      'docs/coverage.md: no published figure for Payments; run make coverage to publish it again',
      "docs/es/coverage.md: no published figure for the demo data's row; run make coverage to publish it again",
      `README.md: needs the marks "${START}" and "${END}", once each and in this order`,
    ])
  })

  it('prints the measured tables for the summary of a CI job, the backend’s and then the web app’s, and writes nothing', () => {
    const root = repository()
    const before = snapshot(root)
    const { lines, problems } = run(root, 'summary')

    assert.deepEqual(problems, [])
    assert.equal(lines.join('\n'), `### Line coverage of the backend's tests\n\n${blockOf(tableFor(), THRESHOLDS, 'en')}\n\n### Line coverage of the web app's unit tests\n\n${webBlockOf(webTableFor(), 'en')}`)
    assert.deepEqual(snapshot(root), before)
  })
})

describe('the web app’s table', () => {
  const NO_ROW_WEB = 'in no row; a .ts or .vue file of frontend/src falls in the row of its folder of the first level (api, components, composables, config, i18n, layouts, lib, pages, router or stores), or in a row of its own: components/ui, or the root files'
  const NOT_IN_REPORT = 'not in the report, which counts every .ts and .vue file of frontend/src except for the tests and the type declarations, those no test loads included (coverage.include in frontend/vitest.config.ts)'
  const NOT_COUNTED = 'in the report, and not a .ts or .vue file of frontend/src that the measure counts; run make coverage again'
  const MARKS = `needs the marks "${WEB_START}" and "${WEB_END}", once each and in this order`
  const row = (table, name) => table.rows.find((candidate) => candidate.row === name)

  it('sums each file of the web report into the row of its folder of the first level, components/ui and the root files into rows of their own, and the rows add up to the report’s total', () => {
    const table = webTableFor()

    assert.deepEqual(table.problems, [])
    assert.deepEqual(
      table.rows.map(({ row: name, covered, lines }) => [name, covered, lines]),
      [
        ['api', 30, 40],
        ['components', 930, 1320],
        ['composables', 27, 30],
        ['config', 4, 4],
        ['i18n', 15, 20],
        ['layouts', 0, 60],
        ['lib', 48, 50],
        ['pages', 120, 200],
        ['router', 10, 40],
        ['stores', 20, 25],
        ['components/ui', 9, 15],
        ['Root', 0, 7],
      ],
    )
    assert.deepEqual(table.rows.flatMap((candidate) => candidate.files).sort(), WEB_RECORDS.map(([file]) => file).sort())
    assert.deepEqual(row(table, 'components').files, ['components/InvoiceTable.vue', 'components/invoice/InvoiceEditor.vue'])
    assert.deepEqual(row(table, 'components/ui').files, ['components/ui/button/Button.vue', 'components/ui/button/index.ts', 'components/ui/card/index.ts'])
    assert.deepEqual(row(table, 'Root').files, ['App.vue', 'main.ts'])
    assert.deepEqual(table.total, { covered: 1213, lines: 1811 })
  })

  it('fails on a .ts or .vue file of frontend/src in no row, whether the report counts it or leaves it out, and writes nothing', () => {
    const records = [...WEB_RECORDS, ['utils/format.ts', 10, 5]]
    const files = [...WEB_FILES, 'utils/format.ts']

    assert.deepEqual(webTableOf({ summary: webReport(records), files }).problems, [`frontend/src/utils/format.ts: ${NO_ROW_WEB}`])
    assert.deepEqual(webTableOf({ summary: webReport(), files: [...WEB_FILES, 'helpers/dates.vue'] }).problems, [
      `frontend/src/helpers/dates.vue: ${NOT_IN_REPORT}`,
      `frontend/src/helpers/dates.vue: ${NO_ROW_WEB}`,
    ])

    const root = repository({ webRecords: records, webFiles: files })
    const before = snapshot(root)

    assert.deepEqual(run(root, 'write').problems, [`frontend/src/utils/format.ts: ${NO_ROW_WEB}`])
    assert.deepEqual(run(root, 'check').problems, [`frontend/src/utils/format.ts: ${NO_ROW_WEB}`])
    assert.deepEqual(snapshot(root), before)
  })

  it('fails on a .ts or .vue file of frontend/src that the report leaves out, and writes nothing', () => {
    const records = WEB_RECORDS.filter(([file]) => file !== 'layouts/AppLayout.vue' && file !== 'components/ui/card/index.ts')
    const problems = [`frontend/src/components/ui/card/index.ts: ${NOT_IN_REPORT}`, `frontend/src/layouts/AppLayout.vue: ${NOT_IN_REPORT}`]

    assert.deepEqual(webTableOf({ summary: webReport(records), files: WEB_FILES }).problems, problems)

    const root = repository({ webRecords: records })
    const before = snapshot(root)

    assert.deepEqual(run(root, 'write').problems, problems)
    assert.deepEqual(run(root, 'check').problems, problems)
    assert.deepEqual(snapshot(root), before)
  })

  it('fails on a file in the report that frontend/src does not hold or the measure does not count, a path outside the web container’s frontend/src, and a report whose files do not add up to its total', () => {
    const extra = webTableOf({ summary: webReport([...WEB_RECORDS, ['lib/money.test.ts', 30, 30], ['env.d.ts', 0, 0], ['pages/RemovedPage.vue', 10, 0]]), files: WEB_FILES })
    const moved = Object.fromEntries(Object.entries(webReport()).map(([path, entry]) => [path === '/app/src/App.vue' ? '/repo/frontend/src/App.vue' : path, entry]))
    const totals = (changes) => webTableOf({ summary: webReport(WEB_RECORDS, changes), files: WEB_FILES }).problems
    const counts = (covered, lines) => `frontend/coverage/coverage-summary.json: its files add up to 1,213 covered lines of 1,811 in 18 files, and its total counts ${covered} of ${lines}`

    assert.deepEqual(extra.problems, [`frontend/src/lib/money.test.ts: ${NOT_COUNTED}`, `frontend/src/env.d.ts: ${NOT_COUNTED}`, `frontend/src/pages/RemovedPage.vue: ${NOT_COUNTED}`])
    assert.deepEqual(webTableOf({ summary: moved, files: WEB_FILES }).problems, [
      'frontend/coverage/coverage-summary.json: /repo/frontend/src/App.vue is not under /app/src, where the web container holds frontend/src',
      `frontend/src/App.vue: ${NOT_IN_REPORT}`,
    ])
    assert.deepEqual(totals({ total: 1812 }), [counts('1,213', '1,812')])
    assert.deepEqual(totals({ covered: 1212 }), [counts('1,212', '1,811')])
  })

  it('fails, and writes nothing, without the web app’s report', () => {
    const root = repository({ web: false })
    const before = snapshot(root)

    for (const mode of ['write', 'check', 'summary']) {
      assert.deepEqual(run(root, mode).problems, ['frontend/coverage/coverage-summary.json: no report; make coverage writes it'], mode)
    }

    assert.deepEqual(snapshot(root), before)
  })

  it('writes the figures in each language’s notation, without a threshold, which the translations check reads as the same figures', () => {
    const table = webTableFor()
    const en = webBlockOf(table, 'en')
    const es = webBlockOf(table, 'es')

    assert.equal(
      en,
      [
        '| Folder | Covered lines | Lines | Coverage |',
        '| --- | ---: | ---: | ---: |',
        '| api | 30 | 40 | 75.0 % |',
        '| components, except for components/ui | 930 | 1,320 | 70.5 % |',
        '| composables | 27 | 30 | 90.0 % |',
        '| config | 4 | 4 | 100.0 % |',
        '| i18n | 15 | 20 | 75.0 % |',
        '| layouts | 0 | 60 | 0.0 % |',
        '| lib | 48 | 50 | 96.0 % |',
        '| pages | 120 | 200 | 60.0 % |',
        '| router | 10 | 40 | 25.0 % |',
        '| stores | 20 | 25 | 80.0 % |',
        '| components/ui, from shadcn-vue | 9 | 15 | 60.0 % |',
        '| Root files | 0 | 7 | 0.0 % |',
        '| Total | 1,213 | 1,811 | 67.0 % |',
      ].join('\n'),
    )
    assert.ok(es.startsWith('| Carpeta | Líneas cubiertas | Líneas | Cobertura |\n| --- | ---: | ---: | ---: |\n| api | 30 | 40 | 75,0 % |\n| components, salvo components/ui | 930 | 1.320 | 70,5 % |\n'), es)
    assert.ok(es.endsWith('\n| components/ui, de shadcn-vue | 9 | 15 | 60,0 % |\n| Archivos de la raíz | 0 | 7 | 0,0 % |\n| Total | 1.213 | 1.811 | 67,0 % |'), es)

    const documents = compare('docs/coverage.md', 'docs/es/coverage.md', DOCS['docs/coverage.md'].replace('The web app is not measured yet.', en), DOCS['docs/es/coverage.md'].replace('La aplicación web todavía sin medir.', es))
    assert.deepEqual(documents.problems, [])
    assert.equal(documents.counts.figures, 39)
  })

  it('writes a dash for a row without lines, which takes a figure once it has lines, and loses it once it has none', () => {
    const empty = WEB_RECORDS.map((record) => (record[0] === 'stores/session.ts' ? [record[0], 0, 0] : record))
    const root = repository({ webRecords: empty })
    const published = (path) => `${path}: the web app's stores row is published as 80.0 % and has no lines now; run make coverage to publish it again`

    assert.deepEqual(run(root, 'write').problems, [])
    assert.ok(read(root, 'docs/coverage.md').includes('\n| stores | 0 | 0 | — |\n'))
    assert.ok(read(root, 'docs/es/coverage.md').includes('\n| stores | 0 | 0 | — |\n'))
    assert.deepEqual(run(root, 'check').problems, [])

    measureWeb(root, WEB_RECORDS)
    assert.deepEqual(run(root, 'check').problems, [
      "docs/coverage.md: no published figure for the web app's stores row; run make coverage to publish it again",
      "docs/es/coverage.md: no published figure for the web app's stores row; run make coverage to publish it again",
    ])

    const full = repository()
    assert.deepEqual(run(full, 'write').problems, [])
    measureWeb(full, empty)
    assert.deepEqual(run(full, 'check').problems, [published('docs/coverage.md'), published('docs/es/coverage.md')])
  })

  it('fails, and nothing is written, when a document lacks the web app’s marks, holds one twice or holds them out of order', () => {
    const root = repository({
      texts: {
        'docs/coverage.md': DOCS['docs/coverage.md'].replace(WEB_END, ''),
        'docs/es/coverage.md': DOCS['docs/es/coverage.md'].replace(WEB_START, `${WEB_START}\n\n${WEB_START}`),
      },
    })
    const before = snapshot(root)

    assert.deepEqual(run(root, 'write').problems, [`docs/coverage.md: ${MARKS}`, `docs/es/coverage.md: ${MARKS}`])
    assert.deepEqual(snapshot(root), before)

    const swapped = repository()
    assert.deepEqual(run(swapped, 'write').problems, [])
    write(swapped, 'docs/coverage.md', read(swapped, 'docs/coverage.md').replace(WEB_START, '(start)').replace(WEB_END, WEB_START).replace('(start)', WEB_END))

    assert.deepEqual(run(swapped, 'check').problems, [`docs/coverage.md: ${MARKS}`])
  })

  it('passes when its published figures are within half a point of the measured ones, and fails, writing nothing, when one is further or missing', () => {
    const editor = (executed) => WEB_RECORDS.map((record) => (record[0] === 'components/invoice/InvoiceEditor.vue' ? [record[0], 1200, executed] : record))
    const apart = (path, what, published, measured) => `${path}: ${what} is published as ${published} % and measures ${measured} %, more than 0.5 points apart; run make coverage to publish it again`
    const root = repository()

    assert.deepEqual(run(root, 'write').problems, [])
    measureWeb(root, editor(845))
    assert.deepEqual(run(root, 'check').problems, [])

    measureWeb(root, editor(850))
    const before = snapshot(root)

    assert.deepEqual(run(root, 'check').problems, [
      apart('docs/coverage.md', "the web app's components row", '70.5', '71.21'),
      apart('docs/coverage.md', "the web app's total", '67.0', '67.53'),
      apart('docs/es/coverage.md', "the web app's components row", '70.5', '71.21'),
      apart('docs/es/coverage.md', "the web app's total", '67.0', '67.53'),
    ])
    assert.deepEqual(snapshot(root), before)

    measureWeb(root, WEB_RECORDS)
    write(root, 'docs/coverage.md', read(root, 'docs/coverage.md').replace(/^\| lib .*\n/m, ''))
    write(root, 'docs/es/coverage.md', read(root, 'docs/es/coverage.md').replace(WEB_END, ''))

    assert.deepEqual(run(root, 'check').problems, ["docs/coverage.md: no published figure for the web app's lib row; run make coverage to publish it again", `docs/es/coverage.md: ${MARKS}`])
  })
})
