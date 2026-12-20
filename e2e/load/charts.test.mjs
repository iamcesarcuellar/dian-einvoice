// The charts of docs/performance.md (charts.mjs) on a saved run written here: the same run gives the same bytes, the
// text is in each language and fits its place, nothing is loaded from outside, each chart paints its own surface with
// its dark colors under prefers-color-scheme, and each draws what its table says. make test-tools runs it.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { chainChart, chartsOf, figure, latencyChart, memoryChart, textWidth } from './charts.mjs'

const MIB = 2 ** 20

/** A step of the saved run: its rate, the response times of its answered requests, and its chain. */
const step = (label, rate, p50, p95, p99, issued, accepted) => ({ label, rate, latency_ms: { p50, p95, p99, max: p99 }, chain: { issued, accepted, share: accepted / issued, waiting: issued - accepted, keeps_up: accepted / issued >= 0.9 } })

/** A container's figures in a window: its highest memory and its limit. */
const container = (peak, limit) => ({ memory_peak: peak * MIB, memory_limit: limit * MIB, anon_peak: null, cpu_average: 10, cpu_peak: 20, oom_kills: 0 })

const RUN = {
  run: 'run-104',
  config: { objectives: { availability: 0.999, latency: 0.99, latency_milliseconds: 1000, dian: 0.99, dian_seconds: 300 } },
  steps: {
    runs: [
      step('step-01', 4, 22, 41, 47, 60, 58),
      step('step-02', 8, 22, 40, 46, 120, 118),
      step('step-03', 16, 23, 42, 49, 238, 235),
      step('step-04', 32, 25, 45, 60, 473, 328),
      step('step-05', 64, 30, 70, 160, 944, 274),
      step('step-06', 128, 1300, 5200, 6200, 1878, 249),
    ],
    verdict: { falling_behind: 'step-04', keeping_up: 'step-03' },
    containers: { 'worker-1': container(185, 256), 'api-1': container(277, 512), 'db-1': container(1002, 1024), 'k6-1': container(191, 2048), 'mail-1': container(400, 384), 'queue-sampler-1': container(8, 64) },
  },
  sustained: { containers: { 'api-1': container(200, 512), 'db-1': container(700, 1024), 'k6-1': container(60, 2048), 'mail-1': container(120, 384), 'queue-sampler-1': container(7, 64), 'worker-1': container(150, 256) } },
  // The stack's containers, with their limits: k6 and the samplers are the load's own, and have none here.
  limits: { 'api-1': { memory_bytes: 512 * MIB, processors: null }, 'db-1': { memory_bytes: 1024 * MIB, processors: null }, 'mail-1': { memory_bytes: 384 * MIB, processors: null }, 'worker-1': { memory_bytes: 256 * MIB, processors: null } },
}

const LANGUAGES = ['en', 'es']

describe('the charts', () => {
  it('give the same bytes for the same saved run, whatever the order of its containers', () => {
    const reordered = { ...RUN, steps: { ...RUN.steps, containers: Object.fromEntries(Object.entries(RUN.steps.containers).reverse()) } }

    for (const language of LANGUAGES) {
      assert.deepEqual(chartsOf(RUN, language).map((chart) => chart.svg), chartsOf(structuredClone(RUN), language).map((chart) => chart.svg))
      assert.equal(memoryChart(reordered, language).svg, memoryChart(RUN, language).svg)
    }
  })

  it('write their text in the language of their document, numbers in its notation', () => {
    const english = chartsOf(RUN, 'en').map((chart) => chart.svg).join('\n')
    const spanish = chartsOf(RUN, 'es').map((chart) => chart.svg).join('\n')

    for (const text of ['Response time by step', 'Documents issued and accepted by step', 'Each container\'s memory against its limit', '99th percentile', 'The chain falls behind', '1,002 MiB']) {
      assert.ok(english.includes(text), text)
      assert.ok(!spanish.includes(text), text)
    }

    for (const text of ['Tiempo de respuesta por paso', 'Documentos emitidos y aceptados por paso', 'La memoria de cada contenedor frente a su límite', 'Percentil 99', 'La cadena deja de dar abasto', '1.002 MiB']) {
      assert.ok(spanish.includes(text), text)
      assert.ok(!english.includes(text), text)
    }

    assert.equal(figure(1002, 'en'), '1,002')
    assert.equal(figure(1002, 'es'), '1.002')
    assert.equal(figure(6.25, 'es', 1), '6,3')
  })

  it('fit each text in its place, in both languages', () => {
    for (const language of LANGUAGES) {
      for (const chart of chartsOf(RUN, language)) {
        for (const { text, size, bold, room } of chart.texts) {
          assert.ok(textWidth(text, size, bold) <= room, `${chart.name} (${language}): "${text}" takes about ${Math.round(textWidth(text, size, bold))} px of its ${Math.round(room)}`)
        }
      }
    }
  })

  it('place no text over another, or across a reference line, in both languages', () => {
    // The 99th percentile of the last step just under the objective, as in a run whose API held it, and a container
    // whose memory nearly reached its limit: their labels sit beside the objective's name and the limit's line.
    const near = structuredClone(RUN)
    near.steps.runs[5].latency_ms = { p50: 39, p95: 400, p99: 530, max: 600 }
    near.steps.runs[4].latency_ms = { p50: 30, p95: 50, p99: 60, max: 90 }
    const overlap = (one, other) => one.x0 < other.x1 && other.x0 < one.x1 && one.y0 < other.y1 && other.y0 < one.y1
    const crosses = (box, line) => box.x0 < Math.max(line.x1, line.x2) + 0.5 && box.x1 > Math.min(line.x1, line.x2) - 0.5 && box.y0 < Math.max(line.y1, line.y2) + 0.5 && box.y1 > Math.min(line.y1, line.y2) - 0.5

    for (const run of [RUN, near]) {
      for (const language of LANGUAGES) {
        for (const chart of chartsOf(run, language)) {
          chart.texts.forEach((one, index) => {
            for (const other of chart.texts.slice(index + 1)) {
              assert.ok(!overlap(one.box, other.box), `${chart.name} (${language}): "${one.text}" over "${other.text}"`)
            }

            for (const line of chart.references) {
              assert.ok(!crosses(one.box, line), `${chart.name} (${language}): "${one.text}" across a reference line`)
            }
          })
        }
      }
    }
  })

  it('label each row of the memory chart with the higher of its two bars', () => {
    const higher = structuredClone(RUN)
    higher.sustained.containers['worker-1'] = container(200, 256)
    const { svg } = memoryChart(higher, 'en')

    assert.match(svg, />200 MiB</)
    assert.doesNotMatch(svg, />185 MiB</)
    assert.match(svg, />1,002 MiB</)
    assert.doesNotMatch(svg, />700 MiB</)
  })

  it('measure a text wider for each character, capitals and bold, and never narrower for an accent', () => {
    assert.ok(textWidth('Ana', 12) > textWidth('ana', 12))
    assert.ok(textWidth('Límite', 12, true) > textWidth('Límite', 12))
    assert.equal(textWidth('límite', 12), textWidth('limite', 12))
    assert.ok(textWidth('Documents issued', 12) > textWidth('Documents', 12))
  })

  it('load nothing from outside: no link, image, font, script or style sheet of another file', () => {
    for (const language of LANGUAGES) {
      for (const { name, svg } of chartsOf(RUN, language)) {
        assert.doesNotMatch(svg, /href|src=|url\(|@import|<image|<script|<foreignObject|@font-face/i, name)
        assert.deepEqual(svg.match(/https?:\/\/[^"]*/g), ['http://www.w3.org/2000/svg'], name)
      }
    }
  })

  it('paint their own surface, light by default and dark when the reader\'s system asks for it, with a title and a description', () => {
    for (const { name, svg } of chartsOf(RUN, 'en')) {
      assert.match(svg, /<rect class="surface" x="0" y="0"/, name)
      assert.match(svg, /\.surface\{fill:#ffffff\}.*@media \(prefers-color-scheme: dark\)\{.*\.surface\{fill:#191919\}/s, name)
      assert.match(svg, /role="img" aria-labelledby="title description">\n<title id="title">[^<]+<\/title>\n<desc id="description">[^<]+<\/desc>/, name)
    }
  })

  it('draw the latency objective as a dashed reference line at its time, with the 99th percentile of every step and its last value', () => {
    const { svg } = latencyChart(RUN, 'en')

    assert.equal((svg.match(/<polyline /g) ?? []).length, 3)
    assert.match(svg, /<line [^>]*class="reference" stroke-width="1.5" stroke-dasharray="6 4"\/>/)
    assert.match(svg, />99 % within 1 s</)
    assert.match(svg, />6.2 s</)
    assert.match(svg, /<desc id="description">[^<]*4: 47 ms, 8: 46 ms, 16: 49 ms, 32: 60 ms, 64: 160 ms, 128: 6.2 s/)
  })

  it('draw the documents issued and accepted by step, and mark where the chain falls behind, between the last step it kept up with and the first it did not', () => {
    const { svg } = chainChart(RUN, 'en')
    const behind = /<line x1="([\d.]+)" y1="[\d.]+" x2="\1" y2="[\d.]+" class="reference"/.exec(svg)
    const columns = [...svg.matchAll(/<path d="M([\d.]+),/g)].map((match) => Number(match[1]))

    assert.equal(columns.length, 12)
    assert.ok(behind !== null)
    assert.ok(Number(behind[1]) > columns[5] && Number(behind[1]) < columns[6])
    assert.doesNotMatch(chainChart({ ...RUN, steps: { ...RUN.steps, verdict: { falling_behind: null } } }, 'en').svg, /class="reference"/)
  })

  it('draw the highest memory of each of the stack\'s containers as a share of its limit, never past it, and name the limit', () => {
    const { svg } = memoryChart(RUN, 'en')
    const widths = [...svg.matchAll(/<path d="M([\d.]+),[\d.]+H([\d.]+)/g)].map((match) => Number(match[2]) - Number(match[1]))
    const full = Math.max(...widths)

    // Two bars a row, the stack's containers by name: api-1, db-1, mail-1 and worker-1, each with the steps' then the
    // sustained load's. k6 and the samplers, the load's own containers, have no row.
    assert.equal(widths.length, 8)
    assert.doesNotMatch(svg, />k6-1<|>queue-sampler-1<|2,048 MiB/)
    // mail-1 went past its limit during these steps: its bar stops at the limit, a little longer than db-1's, which nearly reached it.
    assert.equal(widths[4], full)
    assert.ok(widths[2] > 0.95 * full && widths[2] < full)
    assert.ok(widths[3] < widths[2])
    assert.match(svg, />Limit</)
    assert.match(svg, />api-1</)
    assert.match(svg, />1,024 MiB</)
  })
})
