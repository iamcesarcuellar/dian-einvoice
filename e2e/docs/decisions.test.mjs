// The check of the decision records (decisions.mjs) on small records written here, in both languages: what it lets
// through, and the cases it must fail on (a section missing or out of place, a status or a date it does not take, a
// release the changelog does not have, a gap or a number twice, a file or a title without its number, an index that
// leaves a record out, names one twice, out of order or one that does not exist, a folder without its index).
// make test-tools runs it.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { checkDecisions, isDecisionFile, namedBaseOf } from './decisions.mjs'
// The tests of the READMEs' test figures, which run with these.
import './totals.test.mjs'

const CHANGELOG = '# Changelog\n\n## [Unreleased]\n\nNothing yet.\n\n## [1.1.0] - 2026-11-24\n\nMore.\n\n## [1.0.0] - 2026-11-24\n\nThe first.\n'

const RECORD_1 = `# 1. One schema for every company

**English** · [Español](../es/adr/0001-one-schema.md)

- Status: accepted
- Date: 2026-12-14
- In the code since: 1.0.0

## Context

Every company's data lives in the same 37 tables.

## Considered options

1. One schema, with \`company_id\` on every table.
2. A database for each company.

## Decision

Option 1, with a scope that fails closed.

## Consequences

Every query depends on the scope.

## Confirmation

\`make test\` runs the isolation test.
`

const RECORD_2 = `# 2. Numbers without gaps

**English** · [Español](../es/adr/0002-numbers-without-gaps.md)

- Status: accepted
- Date: 2026-12-14

## Context

A range authorizes consecutive numbers.

## Considered options

1. A number at issue, under a lock.
2. An auto-increment.

## Decision

Option 1.

## Consequences

Two issues of one range wait for each other.

## Confirmation

\`make stress\` issues 60 invoices.
`

const RECORD_1_ES = `# 1. Un esquema para todas las empresas

[English](../../adr/0001-one-schema.md) · **Español**

<!-- Traducción de docs/adr/0001-one-schema.md con SHA-256 ${'0'.repeat(64)}. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

- Estado: aceptada
- Fecha: 2026-12-14
- En el código desde: 1.0.0

## Contexto

Los datos de cada empresa viven en las mismas 37 tablas.

## Opciones consideradas

1. Un esquema, con \`company_id\` en cada tabla.
2. Una base de datos por empresa.

## Decisión

La opción 1, con un scope que falla en modo cerrado.

## Consecuencias

Cada consulta depende del scope.

## Confirmación

\`make test\` corre la prueba de aislamiento.
`

const RECORD_2_ES = `# 2. Números sin saltos

[English](../../adr/0002-numbers-without-gaps.md) · **Español**

- Estado: aceptada
- Fecha: 2026-12-14

## Contexto

Un rango autoriza números consecutivos.

## Opciones consideradas

1. Un número al emitir, bajo un bloqueo.
2. Un autoincremento.

## Decisión

La opción 1.

## Consecuencias

Dos emisiones del mismo rango se esperan entre sí.

## Confirmación

\`make stress\` emite 60 facturas.
`

const INDEX_LINES = ['1. [One schema for every company](0001-one-schema.md): every company in the same tables.', '2. [Numbers without gaps](0002-numbers-without-gaps.md): a number only at issue.']
const INDEX = (lines = INDEX_LINES, after = '') => `# Decision records\n\n**English** · [Español](../es/adr/README.md)\n\nTwo records.\n\n${lines.join('\n')}\n${after}`

const INDEX_ES_LINES = ['1. [Un esquema para todas las empresas](0001-one-schema.md): todas las empresas en las mismas tablas.', '2. [Números sin saltos](0002-numbers-without-gaps.md): un número solo al emitir.']
const INDEX_ES = (lines = INDEX_ES_LINES, after = '') => `# Registros de decisión\n\n[English](../../adr/README.md) · **Español**\n\nDos registros.\n\n${lines.join('\n')}\n${after}`

const FILES = {
  'CHANGELOG.md': CHANGELOG,
  'docs/adr/README.md': INDEX(),
  'docs/adr/0001-one-schema.md': RECORD_1,
  'docs/adr/0002-numbers-without-gaps.md': RECORD_2,
  'docs/es/adr/README.md': INDEX_ES(),
  'docs/es/adr/0001-one-schema.md': RECORD_1_ES,
  'docs/es/adr/0002-numbers-without-gaps.md': RECORD_2_ES,
}

/** checkDecisions over a repository in a temporary folder: the files above, with some changed, added or (null) removed. */
function check(changes = {}) {
  const files = Object.fromEntries(Object.entries({ ...FILES, ...changes }).filter(([, text]) => text !== null))
  const root = mkdtempSync(join(tmpdir(), 'decisions-'))

  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }

  return checkDecisions(root, Object.keys(files))
}

/** The problems of a check, which must include each of those expected. */
function assertIncludes(problems, expected) {
  for (const problem of expected) {
    assert.ok(problems.includes(problem), `missing: ${problem}\nfound:\n${problems.join('\n')}`)
  }
}

describe('the decision records', () => {
  it('pass when every record keeps the form and each index names them all, in both languages', () => {
    const { problems, counts } = check()
    assert.deepEqual(problems, [])
    assert.deepEqual(counts, { en: 2, es: 2, indexes: 2 })
  })

  it('take a record superseded by another, and one that does not say since which release', () => {
    const { problems, counts } = check({
      'docs/adr/0001-one-schema.md': RECORD_1.replace('- Status: accepted', '- Status: superseded by [2. Numbers without gaps](0002-numbers-without-gaps.md)'),
      'docs/es/adr/0001-one-schema.md': RECORD_1_ES.replace('- Estado: aceptada', '- Estado: reemplazada por [2. Números sin saltos](0002-numbers-without-gaps.md)').replace('- En el código desde: 1.0.0\n', ''),
    })
    assert.deepEqual(problems, [])
    assert.deepEqual(counts, { en: 2, es: 2, indexes: 2 })
  })

  it('fail when a section is missing or out of order', () => {
    const { problems } = check({
      'docs/adr/0001-one-schema.md': RECORD_1.replace('## Consequences\n\n', ''),
      'docs/es/adr/0002-numbers-without-gaps.md': RECORD_2_ES.replace('## Opciones consideradas', '## (swap)').replace('## Decisión', '## Opciones consideradas').replace('## (swap)', '## Decisión'),
    })
    assertIncludes(problems, [
      'docs/adr/0001-one-schema.md: its sections are Context, Considered options, Decision and Confirmation; a record has Context, Considered options, Decision, Consequences and Confirmation, in this order',
      'docs/es/adr/0002-numbers-without-gaps.md: its sections are Contexto, Decisión, Opciones consideradas, Consecuencias and Confirmación; a record has Contexto, Opciones consideradas, Decisión, Consecuencias and Confirmación, in this order',
    ])
  })

  it('fail without the status and date lines, or with a value they do not take', () => {
    const { problems } = check({
      'docs/adr/0001-one-schema.md': RECORD_1.replace('- Status: accepted\n', ''),
      'docs/adr/0002-numbers-without-gaps.md': RECORD_2.replace('- Status: accepted', '- Status: approved'),
      'docs/es/adr/0001-one-schema.md': RECORD_1_ES.replace('- Fecha: 2026-12-14', '- Fecha: 14/12/2026'),
      'docs/es/adr/0002-numbers-without-gaps.md': RECORD_2_ES.replace('- Estado: aceptada', '- Estado: reemplazada por [9. Otro registro](0009-otro.md)'),
    })
    assertIncludes(problems, [
      'docs/adr/0001-one-schema.md: right under its language line, a record says "Status: …", "Date: …" and, when it is known, "In the code since: …", in a list in this order; it says "Date: 2026-12-14" and "In the code since: 1.0.0"',
      'docs/adr/0002-numbers-without-gaps.md: its status is "approved"; a record\'s status is "accepted", or "superseded by" with a link to the record that replaces it',
      'docs/es/adr/0001-one-schema.md: its date is "14/12/2026"; a record\'s date is the day it was written, as YYYY-MM-DD',
      'docs/es/adr/0002-numbers-without-gaps.md: its status links 0009-otro.md, which is not a record of docs/es/adr',
    ])

    const { problems: english } = check({
      'docs/adr/0002-numbers-without-gaps.md': RECORD_2.replace('- Date: 2026-12-14', '- Date: 2026-02-30'),
      'docs/es/adr/0001-one-schema.md': RECORD_1_ES.replace('- Estado: aceptada', '- Estado: accepted'),
      'docs/es/adr/0002-numbers-without-gaps.md': RECORD_2_ES.replace('- Fecha: 2026-12-14\n', ''),
    })
    assertIncludes(english, [
      'docs/adr/0002-numbers-without-gaps.md: its date is "2026-02-30"; a record\'s date is the day it was written, as YYYY-MM-DD',
      'docs/es/adr/0001-one-schema.md: its status is "accepted"; a record\'s status is "aceptada", or "reemplazada por" with a link to the record that replaces it',
      'docs/es/adr/0002-numbers-without-gaps.md: right under its language line, a record says "Estado: …", "Fecha: …" and, when it is known, "En el código desde: …", in a list in this order; it says "Estado: aceptada"',
    ])

    const { problems: links } = check({
      'docs/adr/0001-one-schema.md': RECORD_1.replace('- Status: accepted', '- Status: superseded by [2. Números sin saltos](../es/adr/0002-numbers-without-gaps.md)'),
      'docs/adr/0002-numbers-without-gaps.md': RECORD_2.replace('- Status: accepted', '- Status: superseded by [1. One schema](https://example.com/0001-one-schema.md)'),
      'docs/es/adr/0001-one-schema.md': RECORD_1_ES.replace('- En el código desde: 1.0.0\n', '- En el código desde: 1.0.0\n- Revisado: sí\n'),
    })
    assertIncludes(links, [
      'docs/adr/0001-one-schema.md: its status links ../es/adr/0002-numbers-without-gaps.md, which is not a record of docs/adr',
      'docs/adr/0002-numbers-without-gaps.md: its status links https://example.com/0001-one-schema.md, which is not a record of docs/adr',
      'docs/es/adr/0001-one-schema.md: right under its language line, a record says "Estado: …", "Fecha: …" and, when it is known, "En el código desde: …", in a list in this order; it says "Estado: aceptada", "Fecha: 2026-12-14", "En el código desde: 1.0.0" and "Revisado: sí"',
    ])
  })

  it('fail when a record is in the code since a release the changelog does not have', () => {
    const { problems } = check({
      'docs/adr/0001-one-schema.md': RECORD_1.replace('In the code since: 1.0.0', 'In the code since: 0.9.0'),
      'docs/es/adr/0001-one-schema.md': RECORD_1_ES.replace('En el código desde: 1.0.0', 'En el código desde: 1.2.0'),
    })
    assertIncludes(problems, [
      'docs/adr/0001-one-schema.md: its decision is in the code since 0.9.0, which is not a release of CHANGELOG.md',
      'docs/es/adr/0001-one-schema.md: its decision is in the code since 1.2.0, which is not a release of CHANGELOG.md',
    ])
  })

  it('fail when the numbers have a gap, one is taken twice or one is 0000', () => {
    const { problems } = check({
      'docs/adr/0002-numbers-without-gaps.md': null,
      'docs/adr/0003-numbers-without-gaps.md': RECORD_2.replace('# 2. ', '# 3. '),
      'docs/adr/0000-template.md': RECORD_1.replace('# 1. ', '# 0. '),
      'docs/es/adr/0002-otro.md': RECORD_2_ES,
    })
    assertIncludes(problems, [
      'docs/adr: 0000 is not a record number; the numbers run from 0001 without gaps',
      'docs/adr: no record numbered 0002; the numbers run from 0001 without gaps',
      'docs/es/adr: 0002 is the number of 2 records (0002-numbers-without-gaps.md and 0002-otro.md); each record has its own',
    ])
  })

  it('fail when a file name does not start with its number, or a title does not', () => {
    const { problems } = check({
      'docs/adr/one-schema.md': RECORD_1,
      'docs/adr/0002-numbers-without-gaps.md': RECORD_2.replace('# 2. ', '# 3. '),
      'docs/es/adr/0001-one-schema.md': RECORD_1_ES.replace('# 1. Un esquema', '# Un esquema'),
      'docs/es/adr/0003_Otro.md': RECORD_2_ES.replace('# 2. ', '# 3. '),
    })
    assertIncludes(problems, [
      'docs/adr/one-schema.md: not a decision record\'s file name: a record\'s is its four-digit number, then lowercase words joined by hyphens (0001-modular-monolith.md)',
      'docs/adr/0002-numbers-without-gaps.md: its title does not start with its number: "# 2. "',
      'docs/es/adr/0001-one-schema.md: its title does not start with its number: "# 1. "',
      'docs/es/adr/0003_Otro.md: not a decision record\'s file name: a record\'s is its four-digit number, then lowercase words joined by hyphens (0001-modular-monolith.md)',
    ])

    // A title is the record's first heading, of level 1.
    const { problems: levels } = check({
      'docs/adr/0001-one-schema.md': RECORD_1.replace('# 1. ', '## 1. '),
      'docs/es/adr/0002-numbers-without-gaps.md': RECORD_2_ES.replace('# 2. ', '2. '),
    })
    assertIncludes(levels, [
      'docs/adr/0001-one-schema.md: its title does not start with its number: "# 1. "',
      'docs/es/adr/0002-numbers-without-gaps.md: its title does not start with its number: "# 2. "',
    ])
  })

  it('fail when an index leaves a record out, names one twice or out of order, or names one that does not exist', () => {
    const { problems } = check({
      'docs/adr/README.md': INDEX([INDEX_LINES[0]], '\nSee also [record 7](0007-missing.md).\n'),
      'docs/es/adr/README.md': INDEX_ES([INDEX_ES_LINES[1], INDEX_ES_LINES[0]], '\nEl primero es el [registro 1](0001-one-schema.md#contexto).\n'),
    })
    assertIncludes(problems, [
      'docs/adr/README.md: does not name 0002-numbers-without-gaps.md; the index names every record',
      'docs/adr/README.md: names 0007-missing.md, which is not a record of docs/adr',
      'docs/es/adr/README.md: names 0001-one-schema.md after 0002-numbers-without-gaps.md; it names the records in the order of their numbers',
      'docs/es/adr/README.md: names 0001-one-schema.md 2 times; it names each record once',
    ])
  })

  it('fail when a folder of records has no index', () => {
    const { problems } = check({ 'docs/adr/README.md': null, 'docs/es/adr/README.md': null })
    assertIncludes(problems, ['docs/adr/README.md: missing; each folder of records has an index', 'docs/es/adr/README.md: missing; each folder of records has an index'])
  })

  it('tell the records and their indexes from the other documents, and check the files and make targets they name from the root', () => {
    assert.equal(isDecisionFile('docs/adr/0001-one-schema.md'), true)
    assert.equal(isDecisionFile('docs/es/adr/README.md'), true)
    assert.equal(isDecisionFile('docs/architecture.md'), false)
    assert.equal(isDecisionFile('docs/es/runbooks/README.md'), false)

    // check.mjs checks the names of the documents it lists, from the folder it gives, and those of the records.
    const named = new Map([
      ['README.md', null],
      ['docs/architecture.md', 'backend'],
    ])
    assert.equal(namedBaseOf('docs/adr/0001-one-schema.md', named), null)
    assert.equal(namedBaseOf('docs/es/adr/README.md', named), null)
    assert.equal(namedBaseOf('docs/architecture.md', named), 'backend')
    assert.equal(namedBaseOf('README.md', named), null)
    assert.equal(namedBaseOf('docs/es/runbooks/README.md', named), undefined)
  })
})
