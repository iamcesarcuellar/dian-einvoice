// The decision records (make docs-check, through check.mjs): docs/adr holds one record for each design decision, and
// docs/es/adr its Spanish pair, which translations.mjs holds to its original as it does every document. In each
// language, the form of a record and its folder: a record's file name is its four-digit number, then lowercase words
// joined by hyphens (0001-modular-monolith.md), and its title starts with the same number ("# 1. …"). Right under its
// language line, a list says its status (accepted, or superseded by the record that replaces it), its date (the day it
// was written, YYYY-MM-DD) and, when it is known, the release whose code first had the decision, which must be a release
// of CHANGELOG.md. Its sections are Context, Considered options, Decision, Consequences and Confirmation, in this order
// (in Spanish: Contexto, Opciones consideradas, Decisión, Consecuencias and Confirmación). The numbers run from 0001,
// with no gap and none taken twice, and the folder's index, its README.md, names every record once, in the order of
// their numbers, and none that does not exist. No dependencies: make test-tools tests it (decisions.test.mjs).
import { existsSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { LANGUAGE_LINE, linksIn, parse, resolve, textsOf } from './translations.mjs'

/** The folder of the records in each language. */
export const FOLDERS = { en: 'docs/adr', es: 'docs/es/adr' }

/** What a record says in each language: its sections, in order, and the labels and values of its first lines. */
export const FORM = {
  en: {
    sections: ['Context', 'Considered options', 'Decision', 'Consequences', 'Confirmation'],
    status: 'Status',
    date: 'Date',
    since: 'In the code since',
    accepted: 'accepted',
    superseded: 'superseded by',
  },
  es: {
    sections: ['Contexto', 'Opciones consideradas', 'Decisión', 'Consecuencias', 'Confirmación'],
    status: 'Estado',
    date: 'Fecha',
    since: 'En el código desde',
    accepted: 'aceptada',
    superseded: 'reemplazada por',
  },
}

/** A record's file name: its four-digit number, then lowercase words joined by hyphens. */
const NAME = /^(\d{4})-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/

/** Whether a path is a file of the records' folders, a record or an index, in either language. */
export const isDecisionFile = (path) => /^docs\/(?:es\/)?adr\/[^/]+\.md$/.test(path)

/**
 * The folder a document's short paths start from when check.mjs checks the make targets and the files it names in code:
 * the one `named` gives the documents it lists, the root (null) for a record or an index of records, and undefined for a
 * document whose names go unchecked.
 */
export const namedBaseOf = (path, named) => (named.has(path) ? named.get(path) : isDecisionFile(path) ? null : undefined)

const pad = (number) => String(number).padStart(4, '0')

/** A list for a message: "a", "a and b", "a, b and c". */
const list = (items) => (items.length < 2 ? (items[0] ?? 'none') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`)

/** Whether a value is a day of the calendar written as YYYY-MM-DD. */
function isDay(value) {
  const day = new Date(`${value}T00:00:00Z`)

  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value
}

/** The releases of a changelog: the versions of its headings "## [x.y.z]". */
export const releasesOf = (changelog) => [...changelog.matchAll(/^## \[(\d+\.\d+\.\d+)\]/gm)].map(([, version]) => version)

/**
 * The problems of one record: its title, the list right under its language line and its sections. `records` are the
 * file names of the records of its folder, and `releases` those of CHANGELOG.md.
 */
export function recordProblems({ path, text, language, records, releases }) {
  const form = FORM[language]
  const folder = posix.dirname(path)
  const number = Number(NAME.exec(posix.basename(path))[1])
  const problems = []
  const blocks = parse(text)
  const title = blocks[0]

  if (title?.type !== 'heading' || title.level !== 1 || !title.text.startsWith(`${number}. `)) {
    problems.push(`${path}: its title does not start with its number: "# ${number}. "`)
  }

  // The list right under the language line (and the stamp of a translation, a comment): status, date and release.
  const rest = blocks.slice(1).filter((block) => block.type !== 'comment')
  const start = rest[0]?.type === 'paragraph' && LANGUAGE_LINE.test(rest[0].text) ? 1 : 0
  const items = []

  for (const block of rest.slice(start)) {
    if (block.type !== 'item') {
      break
    }

    items.push(block.text)
  }

  const fields = items.map((item) => /^([^:]+):\s*(.*)$/.exec(item) ?? [item, item, ''])
  const labels = [form.status, form.date, form.since]

  // A fourth item fails too: no label follows the release's.
  if (fields.length < 2 || fields.some(([, label], index) => label !== labels[index])) {
    problems.push(`${path}: right under its language line, a record says "${form.status}: …", "${form.date}: …" and, when it is known, "${form.since}: …", in a list in this order; it says ${items.length === 0 ? 'nothing' : list(items.map((item) => `"${item}"`))}`)
  } else {
    const [status, date, since] = fields.map(([, , value]) => value)
    const superseded = new RegExp(`^${form.superseded} \\[[^\\]]+\\]\\(([^)\\s]+)\\)$`).exec(status)

    if (superseded !== null) {
      const target = resolve(path, superseded[1])

      if (target.external || posix.dirname(target.path) !== folder || !records.includes(posix.basename(target.path))) {
        problems.push(`${path}: its status links ${superseded[1]}, which is not a record of ${folder}`)
      }
    } else if (status !== form.accepted) {
      problems.push(`${path}: its status is "${status}"; a record's status is "${form.accepted}", or "${form.superseded}" with a link to the record that replaces it`)
    }

    if (!isDay(date)) {
      problems.push(`${path}: its date is "${date}"; a record's date is the day it was written, as YYYY-MM-DD`)
    }

    if (since !== undefined && !releases.includes(since)) {
      problems.push(`${path}: its decision is in the code since ${since}, which is not a release of CHANGELOG.md`)
    }
  }

  const sections = blocks.filter((block) => block.type === 'heading' && block.level === 2).map((block) => block.text)

  if (sections.join('\n') !== form.sections.join('\n')) {
    problems.push(`${path}: its sections are ${list(sections)}; a record has ${list(form.sections)}, in this order`)
  }

  return problems
}

/** The problems of a folder's numbers: one taken twice, 0000, and a gap from 0001 to the highest. */
export function numberingProblems(folder, records) {
  const byNumber = new Map()

  for (const name of records) {
    const number = Number(NAME.exec(name)[1])
    byNumber.set(number, [...(byNumber.get(number) ?? []), name])
  }

  const problems = []

  if (byNumber.has(0)) {
    problems.push(`${folder}: 0000 is not a record number; the numbers run from 0001 without gaps`)
  }

  for (const [number, names] of [...byNumber].sort(([left], [right]) => left - right)) {
    if (names.length > 1) {
      problems.push(`${folder}: ${pad(number)} is the number of ${names.length} records (${list(names)}); each record has its own`)
    }
  }

  for (let number = 1; number <= Math.max(0, ...byNumber.keys()); number += 1) {
    if (!byNumber.has(number)) {
      problems.push(`${folder}: no record numbered ${pad(number)}; the numbers run from 0001 without gaps`)
    }
  }

  return problems
}

/**
 * The problems of a folder's index: the records it names, by a link to a file of the folder whose name starts with
 * four digits, must be every record, each once, in the order of their numbers, and none that does not exist.
 */
export function indexProblems(folder, text, records) {
  const index = `${folder}/README.md`
  const named = []

  for (const block of parse(text)) {
    for (const target of textsOf(block).flatMap((value) => linksIn(value))) {
      const resolved = resolve(index, target)

      if (!resolved.external && posix.dirname(resolved.path) === folder && /^\d{4}-[^/]*\.md$/.test(posix.basename(resolved.path))) {
        named.push(posix.basename(resolved.path))
      }
    }
  }

  const problems = []
  const sorted = [...records].sort()

  for (const name of sorted.filter((record) => !named.includes(record))) {
    problems.push(`${index}: does not name ${name}; the index names every record`)
  }

  for (const name of [...new Set(named)]) {
    const count = named.filter((candidate) => candidate === name).length

    if (!records.includes(name)) {
      problems.push(`${index}: names ${name}, which is not a record of ${folder}`)
    } else if (count > 1) {
      problems.push(`${index}: names ${name} ${count} times; it names each record once`)
    }
  }

  const order = [...new Set(named)].filter((name) => records.includes(name))
  const misplaced = order.findIndex((name, position) => position > 0 && name < order[position - 1])

  if (misplaced !== -1) {
    problems.push(`${index}: names ${order[misplaced]} after ${order[misplaced - 1]}; it names the records in the order of their numbers`)
  }

  return problems
}

/**
 * Every problem of the decision records of a repository, given its root and its files (git's list), with the counts
 * of the records in each language and of the indexes.
 */
export function checkDecisions(root, files) {
  const read = (path) => readFileSync(join(root, path), 'utf8')
  const releases = existsSync(join(root, 'CHANGELOG.md')) ? releasesOf(read('CHANGELOG.md')) : []
  const problems = []
  const counts = { en: 0, es: 0, indexes: 0 }

  for (const [language, folder] of Object.entries(FOLDERS)) {
    const names = [...new Set(files)]
      .filter((path) => posix.dirname(path) === folder && path.endsWith('.md'))
      .map((path) => posix.basename(path))
      .sort()

    if (names.length === 0) {
      continue
    }

    const records = names.filter((name) => name !== 'README.md' && NAME.test(name))

    for (const name of names.filter((candidate) => candidate !== 'README.md' && !NAME.test(candidate))) {
      problems.push(`${folder}/${name}: not a decision record's file name: a record's is its four-digit number, then lowercase words joined by hyphens (0001-modular-monolith.md)`)
    }

    for (const name of records) {
      counts[language] += 1
      problems.push(...recordProblems({ path: `${folder}/${name}`, text: read(`${folder}/${name}`), language, records, releases }))
    }

    problems.push(...numberingProblems(folder, records))

    if (names.includes('README.md')) {
      counts.indexes += 1
      problems.push(...indexProblems(folder, read(`${folder}/README.md`), records))
    } else {
      problems.push(`${folder}/README.md: missing; each folder of records has an index`)
    }
  }

  return { problems, counts }
}
