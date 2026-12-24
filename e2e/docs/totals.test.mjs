// The check of the READMEs' test figures (totals.mjs) on a small README written here, in both languages: what it lets
// through, and the cases it must fail on (a total that is not the sum of the test rows, a breakdown of the tooling's
// tests or of the load test's that does not add up to its count, a total, a row or a count that is missing).
// make test-tools runs it with decisions.test.mjs, which imports it.
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { checkTotals } from './totals.mjs'

const ENGLISH = `# Example

- **Correct under concurrency.** Twenty parallel processes take numbers without a gap.
- **Checked from end to end.** 1,124 tests, PHPStan at level 10, and a browser test.

## Quality

| What | Command | Result |
| --- | --- | --- |
| Backend tests | \`make test-backend\` | 371 tests and 9,590 assertions, in 155 s; the test container peaked at 451 MiB of its 1,536 MiB |
| Web app, simulator, infrastructure and tooling tests | \`make test-frontend\`, \`make test-simulator\`, \`make test-infra\`, \`make test-tools\` | 203 web app tests, 121 simulator tests, 206 tests for the CDK app, and 223 for the tooling: 97 for the docs, and 126 for the load test: 75 for its summary, 41 for its charts and 10 for its page |
| Linters | \`make lint\` | Laravel Pint over 634 files: clean |
| Coverage | \`make coverage\` | The 371 backend tests pass with PCOV, in 246 s |
`

const SPANISH = `# Ejemplo

- **Correcta con concurrencia.** Veinte procesos en paralelo toman números sin saltos.
- **Revisada de punta a punta.** 1.124 pruebas, PHPStan en el nivel 10 y una prueba en el navegador.

## Calidad

| Qué | Comando | Resultado |
| --- | --- | --- |
| Pruebas del backend | \`make test-backend\` | 371 pruebas y 9.590 aserciones, en 155 s; el contenedor llegó a un pico de 451 MiB de sus 1.536 MiB |
| Pruebas de la aplicación web, del simulador, de la infraestructura y de las herramientas | \`make test-frontend\`, \`make test-simulator\`, \`make test-infra\`, \`make test-tools\` | 203 pruebas de la aplicación web, 121 del simulador, 206 de la app de CDK, y 223 de las herramientas: 97 de la documentación, y 126 de la prueba de carga: 75 de su resumen, 41 de sus gráficos y 10 de su página |
| Linters | \`make lint\` | Laravel Pint sobre 634 archivos: limpio |
| Cobertura | \`make coverage\` | Las 371 pruebas del backend pasan con PCOV, en 246 s |
`

/** What the check finds in both READMEs, each with one text replaced by another. */
function check(english = ['', ''], spanish = ['', '']) {
  const root = mkdtempSync(join(tmpdir(), 'totals-'))

  for (const [file, text, [from, to]] of [
    ['README.md', ENGLISH, english],
    ['README.es.md', SPANISH, spanish],
  ]) {
    assert.ok(text.includes(from), `the example says "${from}"`)
    writeFileSync(join(root, file), text.replace(from, to))
  }

  return checkTotals(root)
}

describe('the test figures of the READMEs', () => {
  it('lets through a total that is the sum of the test rows, in both languages', () => {
    assert.deepEqual(check(), { problems: [], totals: { 'README.md': 1124, 'README.es.md': 1124 } })
  })

  it('fails on a total that is not the sum of the test rows', () => {
    assert.deepEqual(check(['1,124 tests', '1,123 tests']).problems, ['README.md: its first screen says 1,123 tests, and the rows of its tests add up to 1,124: 371 + 203 + 121 + 206 + 223'])
    assert.deepEqual(check(undefined, ['1.124 pruebas', '1.125 pruebas']).problems, ['README.es.md: its first screen says 1.125 tests, and the rows of its tests add up to 1.124: 371 + 203 + 121 + 206 + 223'])
  })

  it('fails on a row whose count changed and whose total did not', () => {
    assert.deepEqual(check(['371 tests and', '374 tests and']).problems, ['README.md: its first screen says 1,124 tests, and the rows of its tests add up to 1,127: 374 + 203 + 121 + 206 + 223'])
    assert.deepEqual(check(undefined, ['121 del simulador', '120 del simulador']).problems, ['README.es.md: its first screen says 1.124 tests, and the rows of its tests add up to 1.123: 371 + 203 + 120 + 206 + 223'])
  })

  it("fails on a breakdown of the tooling's tests that does not add up to its count", () => {
    assert.deepEqual(check(['97 for the docs', '98 for the docs']).problems, ['README.md: the row of make test-tools says 223, and its breakdown adds up to 224: 98 + 126'])
    assert.deepEqual(check(undefined, ['97 de la documentación', '96 de la documentación']).problems, ['README.es.md: the row of make test-tools says 223, and its breakdown adds up to 222: 96 + 126'])
  })

  it("fails on a breakdown of the load test's tests that does not add up to its count", () => {
    assert.deepEqual(check(['41 for its charts', '11 for its charts']).problems, ['README.md: the row of make test-tools says 126, and its breakdown adds up to 96: 75 + 11 + 10'])
    assert.deepEqual(check(undefined, ['41 de sus gráficos', '42 de sus gráficos']).problems, ['README.es.md: the row of make test-tools says 126, and its breakdown adds up to 127: 75 + 42 + 10'])
  })

  it('reads the thousands as each language writes them', () => {
    assert.deepEqual(check(undefined, ['1.124 pruebas', '1,124 pruebas']).problems, ['README.es.md: its first screen does not say how many tests there are'])
  })

  it('fails when the total, a test row, the count of a command or the breakdown is missing', () => {
    assert.deepEqual(check(['1,124 tests, ', '']).problems, ['README.md: its first screen does not say how many tests there are'])
    assert.deepEqual(check(['`make test-backend`', '`make backend`']).problems, ['README.md: no row of its tests gives the count of make test-backend'])
    assert.deepEqual(check(['121 simulator tests, ', '']).problems, ['README.md: the row of make test-frontend, make test-simulator, make test-infra and make test-tools gives 3 counts for its 4 commands'])
    assert.deepEqual(check([': 97 for the docs, and 126 for the load test: 75 for its summary, 41 for its charts and 10 for its page', '']).problems, ["README.md: the row of make test-tools does not break the tooling's 223 tests down"])
  })
})
