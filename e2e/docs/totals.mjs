// The READMEs' test figures (make docs-check, through check.mjs), in English and in Spanish. The total on the first screen,
// "1,124 tests", is the sum of the counts in the rows of the table Quality that run tests: a row gives one count for each
// of its make targets, in their order, before anything else it says. The tooling's count is broken down after a colon, by
// what each part checks, and the last part, the load test, after another: each breakdown adds up to the count before its
// colon. The figures are the ones the README says; whether a run gives them, only the run can tell. No dependencies:
// make test-tools tests it (totals.test.mjs).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** What each README calls the tests, and what separates the thousands of its figures. */
const READMES = {
  'README.md': { tests: 'tests', separator: ',' },
  'README.es.md': { tests: 'pruebas', separator: '.' },
}

/** The make targets whose tests the total counts. */
const TARGETS = ['test-backend', 'test-frontend', 'test-simulator', 'test-infra', 'test-tools']

const sum = (counts) => counts.reduce((total, count) => total + count, 0)

/** The make targets of a row, for a message: "make a", "make a and make b", "make a, make b and make c". */
const list = (targets) => targets.map((target) => `make ${target}`).join(', ').replace(/, ([^,]+)$/, ' and $1')

/** The total a README says, null when it says none, and the problems of its test figures. */
function totalOf(path, text) {
  const { tests, separator } = READMES[path]
  const figure = `\\d{1,3}(?:\\${separator}\\d{3})+|\\d+`
  const read = (written) => Number(written.replaceAll(separator, ''))
  const write = (count) => String(count).replace(/\B(?=(?:\d{3})+$)/g, separator)
  const figuresOf = (part) => [...part.matchAll(new RegExp(figure, 'g'))].map(([written]) => read(written))

  const problems = []
  const counts = new Map()

  for (const line of text.split('\n').filter((candidate) => candidate.startsWith('|'))) {
    const [, , commands = '', result = ''] = line.split('|')
    const targets = [...commands.matchAll(/`make ([a-z-]+)`/g)].map(([, target]) => target).filter((target) => TARGETS.includes(target))

    if (targets.length === 0) {
      continue
    }

    const parts = result.split(':').map(figuresOf)
    targets.forEach((target, index) => counts.set(target, parts[0][index]))

    if (parts[0].length < targets.length) {
      problems.push(`${path}: the row of ${list(targets)} gives ${parts[0].length} counts for its ${targets.length} commands`)
    } else if (targets.includes('test-tools')) {
      if (parts.length === 1) {
        problems.push(`${path}: the row of make test-tools does not break the tooling's ${write(parts[0].at(-1))} tests down`)
      }

      for (const [index, breakdown] of parts.slice(1).entries()) {
        const count = parts[index].at(-1)

        if (count !== sum(breakdown)) {
          problems.push(`${path}: the row of make test-tools says ${write(count)}, and its breakdown adds up to ${write(sum(breakdown))}: ${breakdown.map(write).join(' + ')}`)
        }
      }
    }
  }

  const missing = TARGETS.filter((target) => !counts.has(target))

  if (missing.length > 0) {
    problems.push(`${path}: no row of its tests gives the count of ${list(missing)}`)
  }

  const written = new RegExp(`^- \\*\\*[^*]+\\*\\* (${figure}) ${tests}\\b`, 'm').exec(text)?.[1]
  const total = written === undefined ? null : read(written)
  const rows = [...counts.values()]

  if (total === null) {
    problems.push(`${path}: its first screen does not say how many tests there are`)
  } else if (missing.length === 0 && !rows.includes(undefined) && total !== sum(rows)) {
    problems.push(`${path}: its first screen says ${write(total)} tests, and the rows of its tests add up to ${write(sum(rows))}: ${rows.map(write).join(' + ')}`)
  }

  return { total, problems }
}

/** The problems of the test figures of both READMEs, and the total each one says. */
export function checkTotals(root) {
  const problems = []
  const totals = {}

  for (const path of Object.keys(READMES)) {
    const readme = totalOf(path, readFileSync(join(root, path), 'utf8'))
    totals[path] = readme.total
    problems.push(...readme.problems)
  }

  return { problems, totals }
}
