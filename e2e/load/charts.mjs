// The charts of docs/performance.md, drawn as SVG from a saved run (save.mjs) with no package: the response time by
// step against the latency objective, the documents issued and accepted by step, and each container's memory against
// its limit. make load-report writes them, one file per chart and language, to docs/assets and docs/assets/es.
//
// Each chart is a static image: GitHub shows it through an <img>, so it has no hover and loads nothing; the document's
// tables carry every value. It paints its own surface, so it reads on GitHub's light theme and on its dark one: the
// light colors by default, the dark ones when the reader's system asks for them (prefers-color-scheme). The colors are
// the validated default palette's first slots, with its text inks, hairline grid and dashed reference line. The text
// is in the document's language, measured with a width table of a generic sans so that each label fits its place, and
// the same saved run always gives the same bytes.

/** The colors of each role, light and dark. */
const COLORS = {
  light: { surface: '#ffffff', border: 'rgba(11,11,11,0.10)', text: '#191919', muted: '#666666', grid: '#e7e7e7', axis: '#c2c2c2', s1: '#257de0', s2: '#f47230', s3: '#00b894' },
  dark: { surface: '#191919', border: 'rgba(255,255,255,0.10)', text: '#efefef', muted: '#9c9c9c', grid: '#303030', axis: '#474747', s1: '#338ced', s2: '#e76624', s3: '#00a888' },
}

const FONT = 'system-ui, -apple-system, \'Segoe UI\', Roboto, Helvetica, Arial, sans-serif'

/** The style block: classes by role, the dark colors under prefers-color-scheme. */
function style() {
  const rules = (colors) =>
    [
      `.surface{fill:${colors.surface}}`,
      `.border{fill:none;stroke:${colors.border}}`,
      `.text{fill:${colors.text}}`,
      `.muted{fill:${colors.muted}}`,
      `.grid{stroke:${colors.grid}}`,
      `.axis{stroke:${colors.axis}}`,
      `.reference{stroke:${colors.muted}}`,
      `.ring{stroke:${colors.surface}}`,
      ...['s1', 's2', 's3'].flatMap((slot) => [`.${slot}{fill:${colors[slot]}}`, `.${slot}-line{stroke:${colors[slot]}}`]),
    ].join('')

  return `<style>text{font-family:${FONT};font-variant-numeric:tabular-nums}.title{font-size:15px;font-weight:600}.subtitle,.label{font-size:12px}.tick{font-size:11px}${rules(COLORS.light)}@media (prefers-color-scheme: dark){${rules(COLORS.dark)}}</style>`
}

/**
 * The width of a text in a generic sans, in pixels: the advance of each character as a share of the font size, by
 * Helvetica's metrics, with a tenth more for the system fonts that run wider. An estimate kept on the safe side.
 */
export function textWidth(text, size, bold = false) {
  const narrow = new Set([...'iljtfrI.,:;\'|!()[] ·'])
  const wide = new Set([...'mwMW%@'])
  const capital = /\p{Lu}/u
  const width = [...text.normalize('NFD').replace(/\p{M}/gu, '')].reduce((sum, char) => sum + (narrow.has(char) ? 0.3 : wide.has(char) ? 0.86 : capital.test(char) ? 0.69 : /\d/.test(char) ? 0.56 : 0.53), 0)

  return width * size * (bold ? 1.08 : 1) * 1.1
}

/** A number with at most one decimal, for a coordinate: the same saved run gives the same bytes. */
const at = (value) => String(Math.round(value * 10) / 10)

/** Escapes a text for XML. */
const escaped = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

/**
 * The box a text takes at x, y: its width by textWidth, from its anchor, and its height from a little above its
 * capitals to a little below its baseline.
 */
export function boxOf(content, x, y, { size, anchor = 'start', bold = false }) {
  const width = textWidth(content, size, bold)
  const x0 = anchor === 'start' ? x : anchor === 'middle' ? x - width / 2 : x - width

  return { x0, x1: x0 + width, y0: y - 0.75 * size, y1: y + 0.2 * size }
}

/** The sizes of the kinds of text. */
const SIZES = { title: 15, subtitle: 12, label: 12, tick: 11 }

/**
 * A drawing: its elements, the texts it placed with the room each has and the box each takes, and its reference
 * lines, which the tests measure.
 */
class Drawing {
  constructor() {
    this.parts = []
    this.texts = []
    this.references = []
  }

  /** A text at x, y: anchor start, middle or end, with the room it has in pixels. */
  text(content, x, y, { kind = 'label', tone = 'text', anchor = 'start', room, bold = false }) {
    const size = SIZES[kind]
    const heavy = bold || kind === 'title'
    this.texts.push({ text: content, size, bold: heavy, room, box: boxOf(content, x, y, { size, anchor, bold: heavy }) })
    this.parts.push(`<text x="${at(x)}" y="${at(y)}" class="${kind} ${tone}"${anchor === 'start' ? '' : ` text-anchor="${anchor}"`}${bold ? ' font-weight="600"' : ''}>${escaped(content)}</text>`)
  }

  line(x1, y1, x2, y2, kind, extra = '') {
    if (kind === 'reference') {
      this.references.push({ x1, y1, x2, y2 })
    }

    this.parts.push(`<line x1="${at(x1)}" y1="${at(y1)}" x2="${at(x2)}" y2="${at(y2)}" class="${kind}"${extra}/>`)
  }

  add(part) {
    this.parts.push(part)
  }

  /** The SVG of a chart: its surface, title and description for screen readers, and what was drawn. */
  svg({ width, height, title, description }) {
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title description">`,
      `<title id="title">${escaped(title)}</title>`,
      `<desc id="description">${escaped(description)}</desc>`,
      style(),
      `<rect class="surface" x="0" y="0" width="${width}" height="${height}" rx="8"/>`,
      `<rect class="border" x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="8"/>`,
      ...this.parts,
      '</svg>',
      '',
    ].join('\n')
  }
}

/** A number in a language's notation: 1,234.5 in English, 1.234,5 in Spanish. */
export function figure(value, language, decimals = 0) {
  const [thousands, decimal] = language === 'en' ? [',', '.'] : ['.', ',']
  const [whole, part] = (Math.round(value * 10 ** decimals) / 10 ** decimals).toFixed(decimals).split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, thousands)

  return part === undefined ? grouped : `${grouped}${decimal}${part}`
}

/** Milliseconds as the axis and the labels write them: 40 ms, 1 s, 6.2 s. */
function duration(milliseconds, language) {
  return milliseconds < 1000 ? `${figure(milliseconds, language)} ms` : `${figure(milliseconds / 1000, language, milliseconds % 1000 === 0 || milliseconds >= 10000 ? 0 : 1)} s`
}

/** The texts of the charts, in each language. */
const WORDS = {
  en: {
    latency: {
      title: 'Response time by step',
      subtitle: (run) => `The requests the API answered in each step of ${run}, in milliseconds on a logarithmic scale`,
      series: ['Median', '95th percentile', '99th percentile'],
      objective: (seconds, share) => ['Objective', `${share} % within ${seconds} s`],
      axis: 'Operations a second, one minute a step',
      description: (run, points, [seconds, share]) => `Response time of the requests the API answered in each step of ${run}, against the objective of ${share} % within ${seconds} s. 99th percentile by step: ${points}.`,
    },
    chain: {
      title: 'Documents issued and accepted by step',
      subtitle: (run) => `Documents issued during each step of ${run}, and those the DIAN accepted during it`,
      series: ['Issued during the step', 'Accepted during the step'],
      behind: 'The chain falls behind',
      axis: 'Operations a second, one minute a step',
      description: (run, points) => `Documents issued and accepted during each step of ${run}: ${points}.`,
      point: (rate, issued, accepted) => `${rate} a second, ${issued} issued and ${accepted} accepted`,
    },
    memory: {
      title: 'Each container\'s memory against its limit',
      subtitle: (run) => `The highest memory of each container of the stack in ${run}, as a share of its limit`,
      series: ['During the steps', 'During the sustained load'],
      limit: 'Limit',
      description: (run, points) => `The highest memory of each container of the stack in ${run}, during the steps and during the sustained load, against its limit: ${points}.`,
      point: (name, steps, sustained, limit) => `${name}, ${steps} and ${sustained} of ${limit}`,
    },
  },
  es: {
    latency: {
      title: 'Tiempo de respuesta por paso',
      subtitle: (run) => `Las peticiones que respondió la API en cada paso de ${run}, en milisegundos y en escala logarítmica`,
      series: ['Mediana', 'Percentil 95', 'Percentil 99'],
      objective: (seconds, share) => ['Objetivo', `el ${share} % en ${seconds} s`],
      axis: 'Operaciones por segundo, un minuto por paso',
      description: (run, points, [seconds, share]) => `Tiempo de respuesta de las peticiones que respondió la API en cada paso de ${run}, frente al objetivo del ${share} % en ${seconds} s. Percentil 99 por paso: ${points}.`,
    },
    chain: {
      title: 'Documentos emitidos y aceptados por paso',
      subtitle: (run) => `Los documentos emitidos durante cada paso de ${run}, y los que la DIAN aceptó durante él`,
      series: ['Emitidos durante el paso', 'Aceptados durante el paso'],
      behind: 'La cadena deja de dar abasto',
      axis: 'Operaciones por segundo, un minuto por paso',
      description: (run, points) => `Documentos emitidos y aceptados durante cada paso de ${run}: ${points}.`,
      point: (rate, issued, accepted) => `${rate} por segundo, ${issued} emitidos y ${accepted} aceptados`,
    },
    memory: {
      title: 'La memoria de cada contenedor frente a su límite',
      subtitle: (run) => `La memoria más alta de cada contenedor del stack en ${run}, como parte de su límite`,
      series: ['Durante los pasos', 'Durante la carga sostenida'],
      limit: 'Límite',
      description: (run, points) => `La memoria más alta de cada contenedor del stack en ${run}, durante los pasos y durante la carga sostenida, frente a su límite: ${points}.`,
      point: (name, steps, sustained, limit) => `${name}, ${steps} y ${sustained} de ${limit}`,
    },
  },
}

const WIDTH = 760
const LEFT = 64
const RIGHT = 24

/** A legend in one row under the subtitle: a key and a name for each series, in the room left on the row. */
function legend(drawing, names, y, keys) {
  let x = LEFT - 40

  names.forEach((name, index) => {
    drawing.add(keys[index](x, y))
    drawing.text(name, x + 22, y + 4, { kind: 'label', room: WIDTH - RIGHT - x - 22 })
    x += 22 + textWidth(name, 12) + 20
  })
}

const lineKey = (slot) => (x, y) => `<line x1="${at(x)}" y1="${at(y)}" x2="${at(x + 16)}" y2="${at(y)}" class="${slot}-line" stroke-width="2" stroke-linecap="round"/>`
const boxKey = (slot) => (x, y) => `<rect x="${at(x + 2)}" y="${at(y - 6)}" width="12" height="12" rx="3" class="${slot}"/>`

/** The x of each step, evenly spaced across the plot. */
const stepsAt = (count, left, right) => Array.from({ length: count }, (_, index) => left + ((index + 0.5) * (right - left)) / count)

/** Chart: the response time of the answered requests by step, on a logarithmic scale, against the latency objective. */
export function latencyChart(run, language) {
  const words = WORDS[language].latency
  const steps = run.steps.runs
  const series = ['p50', 'p95', 'p99']
  const objective = run.config.objectives.latency_milliseconds
  const values = steps.flatMap((step) => series.map((key) => step.latency_ms[key])).filter((value) => value !== null)
  const low = 10 ** Math.floor(Math.log10(Math.min(...values, objective)))
  const high = 10 ** Math.ceil(Math.log10(Math.max(...values, objective) * 1.0001))
  const drawing = new Drawing()
  const height = 420
  const top = 104
  const bottom = height - 64
  const right = WIDTH - RIGHT - 150
  const y = (value) => bottom - ((Math.log10(value) - Math.log10(low)) / (Math.log10(high) - Math.log10(low))) * (bottom - top)
  const xs = stepsAt(steps.length, LEFT, right)

  drawing.text(words.title, LEFT - 40, 32, { kind: 'title', room: WIDTH - LEFT })
  drawing.text(words.subtitle(run.run), LEFT - 40, 52, { kind: 'subtitle', tone: 'muted', room: WIDTH - LEFT })
  legend(drawing, words.series, 78, ['s1', 's2', 's3'].map(lineKey))

  for (let tick = low; tick <= high; tick *= 10) {
    drawing.line(LEFT, y(tick), right, y(tick), 'grid')
    drawing.text(duration(tick, language), LEFT - 8, y(tick) + 4, { kind: 'tick', tone: 'muted', anchor: 'end', room: LEFT - 20 })
  }

  drawing.line(LEFT, bottom, right, bottom, 'axis')
  steps.forEach((step, index) => drawing.text(figure(step.rate, language), xs[index], bottom + 20, { kind: 'tick', tone: 'muted', anchor: 'middle', room: (right - LEFT) / steps.length }))
  drawing.text(words.axis, (LEFT + right) / 2, bottom + 44, { kind: 'label', tone: 'muted', anchor: 'middle', room: right - LEFT })

  // The objective: a dashed reference line across the plot, with its name and number at its end.
  drawing.line(LEFT, y(objective), right, y(objective), 'reference', ' stroke-width="1.5" stroke-dasharray="6 4"')
  const rules = [figure(objective / 1000, language), figure(run.config.objectives.latency * 100, language)]
  const [name, rule] = words.objective(...rules)
  drawing.text(name, right + 8, y(objective) - 4, { kind: 'label', tone: 'muted', room: WIDTH - RIGHT - right - 8 })
  drawing.text(rule, right + 8, y(objective) + 12, { kind: 'label', tone: 'muted', room: WIDTH - RIGHT - right - 8 })

  series.forEach((key, slot) => {
    const points = steps.map((step, index) => [xs[index], step.latency_ms[key]]).filter(([, value]) => value !== null)
    drawing.add(`<polyline points="${points.map(([x, value]) => `${at(x)},${at(y(value))}`).join(' ')}" class="s${slot + 1}-line" fill="none" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`)
    points.forEach(([x, value]) => drawing.add(`<circle cx="${at(x)}" cy="${at(y(value))}" r="4" class="s${slot + 1} ring" stroke-width="2"/>`))
  })

  // The one direct label: the 99th percentile at the last step, the figure the story is about, to the left of its
  // point, above it, or below it when above would cross the objective's line. The objective's name keeps the right.
  const last = steps.at(-1)
  const label = duration(last.latency_ms.p99, language)
  const box = boxOf(label, xs.at(-1) - 10, y(last.latency_ms.p99) - 8, { size: SIZES.label, anchor: 'end', bold: true })
  const above = box.y0 > y(objective) + 1 || box.y1 < y(objective) - 1
  drawing.text(label, xs.at(-1) - 10, y(last.latency_ms.p99) + (above ? -8 : 18), { kind: 'label', anchor: 'end', bold: true, room: xs.at(-1) - 10 - xs.at(-2) })

  const points = steps.map((step) => `${figure(step.rate, language)}: ${duration(step.latency_ms.p99, language)}`).join(', ')

  return { svg: drawing.svg({ width: WIDTH, height, title: words.title, description: words.description(run.run, points, rules) }), texts: drawing.texts, references: drawing.references }
}

/** A clean top for a linear axis: 1, 2 or 5 times a power of ten, at or above the value. */
function niceTop(value) {
  const power = 10 ** Math.floor(Math.log10(Math.max(value, 1)))

  return [1, 2, 5, 10].map((step) => step * power).find((top) => top >= value)
}

/** A column grown from the baseline: square at it, its top rounded by 4 pixels. */
function column(x, top, width, bottom, slot) {
  const height = bottom - top

  if (height <= 0) {
    return ''
  }

  const radius = Math.min(4, height, width / 2)

  return `<path d="M${at(x)},${at(bottom)}V${at(top + radius)}Q${at(x)},${at(top)} ${at(x + radius)},${at(top)}H${at(x + width - radius)}Q${at(x + width)},${at(top)} ${at(x + width)},${at(top + radius)}V${at(bottom)}Z" class="${slot}"/>`
}

/** Chart: the documents issued and accepted during each step, with the step at which the chain falls behind. */
export function chainChart(run, language) {
  const words = WORDS[language].chain
  const steps = run.steps.runs
  const behind = steps.findIndex((step) => step.label === run.steps.verdict.falling_behind)
  const top = niceTop(Math.max(...steps.map((step) => step.chain.issued ?? 0)))
  const drawing = new Drawing()
  const height = 400
  const plotTop = 104
  const bottom = height - 64
  const right = WIDTH - RIGHT
  const y = (value) => bottom - (value / top) * (bottom - plotTop)
  const xs = stepsAt(steps.length, LEFT, right)
  const band = (right - LEFT) / steps.length
  const bar = Math.min(24, (band - 2) / 2 - 8)

  drawing.text(words.title, LEFT - 40, 32, { kind: 'title', room: WIDTH - LEFT })
  drawing.text(words.subtitle(run.run), LEFT - 40, 52, { kind: 'subtitle', tone: 'muted', room: WIDTH - LEFT })
  legend(drawing, words.series, 78, ['s1', 's2'].map(boxKey))

  for (let tick = 0; tick <= 4; tick++) {
    const value = (top / 4) * tick
    drawing.line(LEFT, y(value), right, y(value), tick === 0 ? 'axis' : 'grid')
    drawing.text(figure(value, language), LEFT - 8, y(value) + 4, { kind: 'tick', tone: 'muted', anchor: 'end', room: LEFT - 12 })
  }

  steps.forEach((step, index) => {
    drawing.add(column(xs[index] - bar - 1, y(step.chain.issued ?? 0), bar, bottom, 's1'))
    drawing.add(column(xs[index] + 1, y(step.chain.accepted ?? 0), bar, bottom, 's2'))
    drawing.text(figure(step.rate, language), xs[index], bottom + 20, { kind: 'tick', tone: 'muted', anchor: 'middle', room: band })
  })

  drawing.text(words.axis, (LEFT + right) / 2, bottom + 44, { kind: 'label', tone: 'muted', anchor: 'middle', room: right - LEFT })

  // Where the chain falls behind: a dashed line between the last step it kept up with and the first it did not.
  if (behind > 0) {
    const x = LEFT + behind * band
    drawing.line(x, plotTop - 6, x, bottom, 'reference', ' stroke-width="1.5" stroke-dasharray="6 4"')
    drawing.text(words.behind, x + 8, plotTop + 8, { kind: 'label', tone: 'muted', room: right - x - 8 })
  }

  const points = steps.map((step) => words.point(figure(step.rate, language), figure(step.chain.issued ?? 0, language), figure(step.chain.accepted ?? 0, language))).join('; ')

  return { svg: drawing.svg({ width: WIDTH, height, title: words.title, description: words.description(run.run, points) }), texts: drawing.texts, references: drawing.references }
}

/** MiB in a language's notation. */
const mebibytes = (bytes, language) => `${figure(bytes / 2 ** 20, language)} MiB`

/**
 * Chart: the highest memory of each of the stack's containers, those with a limit in the saved run, during the steps
 * and during the sustained load, as a share of its limit. k6 and the samplers are the load's own containers.
 */
export function memoryChart(run, language) {
  const words = WORDS[language].memory
  const names = Object.keys(run.limits)
    .filter((name) => run.steps.containers[name]?.memory_limit > 0)
    .sort()
  const drawing = new Drawing()
  const rowHeight = 34
  const plotTop = 112
  const height = plotTop + names.length * rowHeight + 52
  const labels = 150
  const left = LEFT - 40 + labels
  const right = WIDTH - RIGHT - 84
  const x = (share) => left + share * (right - left)
  const bottom = plotTop + names.length * rowHeight

  drawing.text(words.title, LEFT - 40, 32, { kind: 'title', room: WIDTH - LEFT })
  drawing.text(words.subtitle(run.run), LEFT - 40, 52, { kind: 'subtitle', tone: 'muted', room: WIDTH - LEFT })
  legend(drawing, words.series, 78, ['s1', 's2'].map(boxKey))

  for (let tick = 0; tick <= 4; tick++) {
    drawing.line(x(tick / 4), plotTop - 8, x(tick / 4), bottom, tick === 0 ? 'axis' : 'grid')
    drawing.text(`${figure(tick * 25, language)} %`, x(tick / 4), bottom + 20, { kind: 'tick', tone: 'muted', anchor: 'middle', room: (right - left) / 4 })
  }

  // The limit: a dashed reference line at 100 %, with its name at its foot.
  drawing.line(x(1), plotTop - 8, x(1), bottom, 'reference', ' stroke-width="1.5" stroke-dasharray="6 4"')
  drawing.text(words.limit, x(1), plotTop - 14, { kind: 'label', tone: 'muted', anchor: 'middle', room: 2 * (WIDTH - RIGHT - x(1)) })

  names.forEach((name, index) => {
    const steps = run.steps.containers[name]
    const sustained = run.sustained.containers[name]
    const middle = plotTop + index * rowHeight + rowHeight / 2
    const bars = [[steps, 's1', middle - 11], [sustained, 's2', middle + 1]]

    drawing.text(name, LEFT - 40, middle - 2, { kind: 'label', room: labels - 12 })
    drawing.text(mebibytes(steps.memory_limit, language), LEFT - 40, middle + 12, { kind: 'tick', tone: 'muted', room: labels - 12 })

    bars.forEach(([figures, slot, top]) => {
      if (figures !== undefined && figures.memory_limit > 0) {
        const width = Math.max(2, Math.min(1, figures.memory_peak / figures.memory_limit) * (right - left))
        const radius = Math.min(4, width / 2)
        drawing.add(`<path d="M${at(left)},${at(top)}H${at(left + width - radius)}Q${at(left + width)},${at(top)} ${at(left + width)},${at(top + radius)}V${at(top + 10 - radius)}Q${at(left + width)},${at(top + 10)} ${at(left + width - radius)},${at(top + 10)}H${at(left)}Z" class="${slot}"/>`)
      }
    })

    // The one number of the row: the higher of its two bars, at the end of that bar, or past the limit's line when the
    // bar ends too close to it for the number to fit before it.
    const [figures, baseline] = sustained !== undefined && sustained.memory_peak > steps.memory_peak ? [sustained, middle + 10] : [steps, middle - 2]
    const label = mebibytes(figures.memory_peak, language)
    const end = x(Math.min(1, figures.memory_peak / figures.memory_limit)) + 8
    const from = end + textWidth(label, SIZES.tick) < x(1) - 4 ? end : x(1) + 8
    drawing.text(label, from, baseline, { kind: 'tick', room: WIDTH - RIGHT - from })
  })

  const points = names.map((name) => words.point(name, mebibytes(run.steps.containers[name].memory_peak, language), mebibytes(run.sustained.containers[name]?.memory_peak ?? 0, language), mebibytes(run.steps.containers[name].memory_limit, language))).join('; ')

  return { svg: drawing.svg({ width: WIDTH, height, title: words.title, description: words.description(run.run, points) }), texts: drawing.texts, references: drawing.references }
}

/** The charts of a saved run: each file's name and drawing, for one language. */
export function chartsOf(run, language) {
  return [
    { name: 'performance-latency.svg', ...latencyChart(run, language) },
    { name: 'performance-chain.svg', ...chainChart(run, language) },
    { name: 'performance-memory.svg', ...memoryChart(run, language) },
  ]
}
