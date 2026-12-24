import type { Page } from '@playwright/test'
import type { Language } from './messages'
import { t } from './messages'
import { LONG_NUMBER, LONG_TEXT, stretch, untouched } from './longest'
import { expect, test } from './policy'
import { routesOf } from './routes'

// Nothing of the web app spills out of its box, in English and in Spanish, on four desktop windows (1024×768, 1280×720,
// 1440×900 and 1920×1080), with the synthetic demo data of make demo (or make cloud-demo behind the edge): every route the
// router declares, the dashboard included, read from the running app; a rejected and a failed invoice; an invoice whose
// delivery does not apply, since its customer has no valid email address, with its dialogs; a draft invoice and a draft
// credit note in the editor; the invoices a new credit note can correct; the payment editor with a customer's open
// invoices; the user menu and the company switcher; and the main dialogs, as the tour of make cloud-e2e opens them, with
// Send again also while it sends. The measure is the DOM's, one element and one text at a time, a text from its first
// letter to its last:
// - the page never scrolls sideways;
// - no visible element or text sticks out of the box that holds it: a card, a dialog, a table container or a panel (a
//   sheet, the sidebar, a menu, a list, or anything drawn with a border on both sides);
// - no visible element or text is cut by its box, or by any container that clips, where the reader cannot scroll to it;
// - no icon is cut by a container that cuts its text with an ellipsis or a line clamp: they stand for letters, not for it;
// - no text runs sideways out of its own element, over what lies beside it, unless that element scrolls, clips or trims it;
// - every dialog fits the window.
// A drawing counts as one element: the texts of a chart's SVG are not measured one by one. A text for screen readers only
// (sr-only) is not drawn, and not measured.
// Not a fault: a text cut on purpose with an ellipsis or a line clamp that the browser draws, and a zone that scrolls
// sideways itself, such as a wide table or the XML of a document, as long as that zone fits in its box. A text cut without
// its ellipsis is a fault: the browser draws one only in a block container, and a line clamp only in a -webkit-box, on a
// text that wraps. On top of that, every list fits a window of
// 1440×900 or more without scrolling sideways: a name that does not fit is cut with an ellipsis before a column is pushed
// out of view.
//
// Then the same pages, menus and dialogs again, after signing in, with the longest values the API accepts in place of the
// demo's (longest.ts): the check puts them in the API's responses before they reach the page, and stores nothing. The
// editor sends them only to the API's preview of the totals, which stores nothing either, and the only form the check
// submits after signing in, Send again's, never reaches the API. The same rules hold, except for the one on lists, and
// three more:
// - an amount is never cut with an ellipsis or a line clamp, and its figure is never split across lines;
// - a long text cut with an ellipsis or a line clamp has its whole value in a tooltip: a title on its element or on one
//   that holds it;
// - a list may scroll sideways in its box, but draws no long text whole on one line: the text is cut with an ellipsis or
//   a line clamp, or wraps.
// The longest amounts do not fit every list of a 1440×900 window: the receivables report alone has seven columns of them.
// Each page, dialog and menu shows at least one of those values, or the check knows why it shows none (PLAIN). The top
// bar does not count: it shows the company's name on every page.

// The synthetic demo account of make demo, owner of Demo Comercial SAS.
const DEMO = { email: 'demo@example.com', password: 'password', company: 'Demo Comercial SAS' }
const ORIGIN = 'http://localhost:8601'

/**
 * The windows of the check, from the smallest: the narrowest desktop window, the first where the sidebar is on the screen
 * (frontend/src/components/ui/sidebar/utils.ts), a laptop, the size of the screenshots, a full HD monitor.
 */
const WINDOWS = [
  { width: 1024, height: 768 },
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
] as const

/** The data the check measures with: the demo's, or the longest values the API accepts in their place. */
type Data = 'demo' | 'longest'

/** The elements a fault may name and the check lets pass, each with its reason. */
const EXCEPTIONS: readonly { readonly selector: string; readonly reason: string }[] = [
  {
    selector: 'aside > div.pointer-events-none[aria-hidden="true"]',
    reason: 'The two circles of the brand panel on the sign-in screens are decoration, hidden from assistive technology: the panel cuts them on purpose.',
  },
  {
    selector: '[data-slot="sidebar-rail"]',
    reason: 'The sidebar rail is an invisible handle that straddles the sidebar’s edge by design: a click on it folds the sidebar.',
  },
]

/** The pages that show at least one list: each must have drawn its data before it is measured. */
const LISTS = new Set([
  '/invoices',
  '/invoices/credit-notes',
  '/invoices/debit-notes',
  '/invoices/:id',
  '/invoices/credit-notes/:id',
  '/payments',
  '/payments/receivables',
  '/payments/:id',
  '/contacts',
  '/items',
  '/settings/taxes',
  '/settings/withholdings',
  '/settings/numbering',
  '/settings/dian',
  '/settings/team',
  '/settings/developers',
])

/** The buttons of each route that open its main dialogs (message keys); each opens, and closes with Escape. */
const DIALOGS: Readonly<Record<string, readonly string[]>> = {
  '/items': ['items.new'],
  '/settings/taxes': ['taxes.new'],
  '/settings/withholdings': ['withholdings.new'],
  '/settings/numbering': ['numbering.new'],
  '/settings/dian': ['settings.dian.certificate.upload'],
  '/settings/team': ['team.invite.action'],
  '/settings/developers': ['developers.keys.new', 'developers.webhooks.new'],
  '/invoices/:id': ['invoices.delivery.viewPdf', 'invoices.dian.viewXml', 'invoices.dian.viewResponse', 'invoices.delivery.sendAgain'],
  '/payments/:id': ['payments.void.open'],
}

const EMPTY_FORM = 'An empty form: of the API, it shows at most the DIAN’s codes and names, which the check does not lengthen.'
const FILE = 'A file of the document, drawn from the stored data: the check lengthens only the API’s JSON responses.'

/** What the check measured with the longest values and shows none of them, by its key in the check, with its reason. */
const PLAIN: Readonly<Record<string, string>> = {
  '/invoices/credit-notes/new': EMPTY_FORM,
  '/invoices/debit-notes/new': EMPTY_FORM,
  '/payments/new': EMPTY_FORM,
  '/contacts/new': EMPTY_FORM,
  '/settings/numbering': 'A resolution’s prefix, ranges and dates: codes, numbers and dates, which the check does not lengthen.',
  '/settings/dian': 'The company’s DIAN settings: identifiers and codes, which the check does not lengthen.',
  '/settings/taxes taxes.new': EMPTY_FORM,
  '/settings/withholdings withholdings.new': EMPTY_FORM,
  '/settings/numbering numbering.new': EMPTY_FORM,
  '/settings/dian settings.dian.certificate.upload': EMPTY_FORM,
  '/settings/team team.invite.action': EMPTY_FORM,
  '/settings/developers developers.keys.new': EMPTY_FORM,
  '/settings/developers developers.webhooks.new': EMPTY_FORM,
  '/invoices/:id invoices.delivery.viewPdf': FILE,
  '/invoices/:id invoices.dian.viewXml': FILE,
  '/invoices/:id invoices.dian.viewResponse': FILE,
  '/invoices/:id (delivery not applicable) invoices.delivery.viewPdf': FILE,
  '/invoices/:id (delivery not applicable) invoices.dian.viewXml': FILE,
  '/invoices/:id (delivery not applicable) invoices.dian.viewResponse': FILE,
  '/invoices/:id (delivery not applicable) invoices.delivery.sendAgain': 'Its customer has no valid email address, so the address field is empty.',
  '/ (About)': 'The app’s own texts: no value of the API.',
  '/ (New company)': EMPTY_FORM,
}

interface Listed {
  readonly id: string
  readonly [field: string]: unknown
}

/** The state of a document's electronic chain or delivery, as the lists of the API give it. */
function stateOf(value: unknown): string | undefined {
  return (value as { status?: string } | null)?.status
}

/**
 * What spills out of its box in the page as it is drawn now, one line per fault. A fault names the outermost element
 * only: what it holds spills with it.
 */
async function spills(page: Page, exceptions: readonly string[]): Promise<string[]> {
  return page.evaluate((excepted) => {
    // Subpixel rounding.
    const SLACK = 1
    const BOXES = [
      '[data-slot="card"]',
      '[data-slot="table-container"]',
      '[role="dialog"]',
      '[role="alertdialog"]',
      '[data-slot="sidebar-inner"]',
      '[data-slot="dropdown-menu-content"]',
      '[data-slot="select-content"]',
      '[data-slot="tooltip-content"]',
      '[role="menu"]',
      '[role="listbox"]',
    ].join(', ')
    const styles = new Map<Element, CSSStyleDeclaration>()
    const style = (element: Element): CSSStyleDeclaration => {
      let found = styles.get(element)

      if (found === undefined) {
        found = getComputedStyle(element)
        styles.set(element, found)
      }

      return found
    }
    const px = (value: string): number => Number.parseFloat(value) || 0
    const bordered = (element: Element): boolean => {
      const own = style(element)

      return px(own.borderLeftWidth) > 0 && px(own.borderRightWidth) > 0 && own.borderLeftStyle !== 'none' && own.borderRightStyle !== 'none'
    }
    const isBox = (element: Element): boolean => element.matches(BOXES) || bordered(element)
    const text = (element: Element | null | undefined): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim()
    const short = (value: string): string => (value.length > 48 ? `${value.slice(0, 47)}…` : value)

    /** An element as a reader of the report finds it: its tag, slot or role, first classes and, unless left out, first words. */
    const describe = (element: Element, withWords = true): string => {
      const slot = element.getAttribute('data-slot') ?? element.getAttribute('role')
      const classes = (element.getAttribute('class') ?? '')
        .split(/\s+/)
        .filter((name) => name !== '' && !/[:[\]/()]/.test(name))
        .slice(0, 3)
      const words = withWords ? short(text(element)) : ''

      return `${element.tagName.toLowerCase()}${slot ? `[${slot}]` : ''}${classes.map((name) => `.${name}`).join('')}${words ? ` “${words}”` : ''}`
    }

    /** A box by its kind and title: the card "Electronic documents", the dialog "XML of SETP990000001". */
    const nameBox = (box: Element): string => {
      const title = text(box.querySelector('[data-slot="card-title"], [data-slot="dialog-title"], [data-slot="sheet-title"]'))

      if (box.matches('[data-slot="card"]')) {
        return `the card${title ? ` “${short(title)}”` : ''}`
      }

      if (box.matches('[role="dialog"], [role="alertdialog"]')) {
        return `the dialog${title ? ` “${short(title)}”` : ''}`
      }

      if (box.matches('[data-slot="table-container"]')) {
        return `the table container of ${short(
          [...box.querySelectorAll('th')]
            .map((header) => text(header))
            .filter(Boolean)
            .join(', '),
        )}`
      }

      return `the panel ${describe(box)}`
    }

    /** The card or dialog around an element, for the report. */
    const around = (element: Element): string => {
      const box = element.parentElement?.closest('[data-slot="card"], [role="dialog"], [role="alertdialog"]')

      return box ? `, in ${nameBox(box)}` : ''
    }

    /** Whether the reader sees the element: drawn, with a size, not transparent; inside a drawing, the drawing counts. */
    const shown = (element: Element): boolean => {
      if (element instanceof SVGElement && !(element instanceof SVGSVGElement)) {
        return false
      }

      const rect = element.getBoundingClientRect()

      return rect.width >= 2 && rect.height >= 2 && element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    }

    type Holder = { readonly element: Element | null; readonly clips: boolean } | 'scrolls' | 'trimmed'

    /**
     * Whether an element that clips shows where it cuts: with an ellipsis, which only a block container draws, or with a
     * line clamp, which only a -webkit-box draws (Chromium computes it as flow-root), and only on a text that wraps.
     */
    const trims = (own: CSSStyleDeclaration): boolean =>
      (own.textOverflow === 'ellipsis' && ['block', 'inline-block', 'flow-root', 'list-item', 'table-cell'].includes(own.display)) ||
      (own.getPropertyValue('-webkit-line-clamp') !== 'none' &&
        (own.display === 'flow-root' || own.display.includes('-webkit-box')) &&
        !['nowrap', 'pre'].includes(own.whiteSpace))

    /**
     * What holds an element along one axis: the nearest container that scrolls, clips, or is a box; else the page. An
     * ellipsis or a line clamp stands for the letters it cuts, not for an icon: what trims a text only clips a drawing.
     */
    const holderOf = (element: Element, axis: 'x' | 'y'): Holder => {
      const drawing = element instanceof SVGSVGElement

      if (style(element).position === 'fixed') {
        return { element: null, clips: false }
      }

      for (let parent = element.parentElement; parent !== null && parent !== document.body; parent = parent.parentElement) {
        const own = style(parent)
        const overflow = axis === 'x' ? own.overflowX : own.overflowY

        if (overflow === 'auto' || overflow === 'scroll') {
          return 'scrolls'
        }

        if (overflow === 'hidden' || overflow === 'clip') {
          return trims(own) && !drawing ? 'trimmed' : { element: parent, clips: true }
        }

        if (isBox(parent)) {
          return { element: parent, clips: false }
        }

        if (own.position === 'fixed') {
          break
        }
      }

      return { element: null, clips: false }
    }

    /** What holds a text along one axis: its own element, when that element scrolls, clips or is a box; else what holds the element. */
    const holderOfText = (element: Element, axis: 'x' | 'y'): Holder => {
      const own = style(element)
      const overflow = axis === 'x' ? own.overflowX : own.overflowY

      if (overflow === 'auto' || overflow === 'scroll') {
        return 'scrolls'
      }

      if (overflow === 'hidden' || overflow === 'clip') {
        return trims(own) ? 'trimmed' : { element, clips: true }
      }

      return isBox(element) ? { element, clips: false } : holderOf(element, axis)
    }

    interface Fault {
      readonly holder: Element | null
      readonly line: string
    }

    const faults = new Map<Node, Fault[]>()
    const width = document.documentElement.clientWidth

    /** Records what sticks out of its holder, or is cut by it, along one axis. */
    const check = (node: Node, name: string, rect: DOMRect, holder: Holder, axis: 'x' | 'y'): void => {
      if (holder === 'scrolls' || holder === 'trimmed' || (holder.element === null && axis === 'y')) {
        return
      }

      // A box that clips cuts at its padding edge; one that does not is left at its border edge.
      let edges = { left: 0, right: width, top: 0, bottom: 0 }

      if (holder.element !== null) {
        const box = holder.element.getBoundingClientRect()
        const own = style(holder.element)
        const inset = holder.clips
          ? { left: px(own.borderLeftWidth), right: px(own.borderRightWidth), top: px(own.borderTopWidth), bottom: px(own.borderBottomWidth) }
          : { left: 0, right: 0, top: 0, bottom: 0 }
        edges = { left: box.left + inset.left, right: box.right - inset.right, top: box.top + inset.top, bottom: box.bottom - inset.bottom }
      }

      const sides =
        axis === 'x'
          ? [
              ['left', edges.left - rect.left],
              ['right', rect.right - edges.right],
            ]
          : [
              ['top', edges.top - rect.top],
              ['bottom', rect.bottom - edges.bottom],
            ]

      for (const [side, by] of sides as [string, number][]) {
        if (by <= SLACK) {
          continue
        }

        const amount = `${Math.round(by)} px on the ${side}`
        const line =
          holder.element === null
            ? `${name} goes past the window’s edge by ${amount}`
            : holder.clips
              ? `${name} is cut by ${isBox(holder.element) ? nameBox(holder.element) : describe(holder.element)} by ${amount}, with no way to scroll to it${around(holder.element)}`
              : `${name} sticks out of ${nameBox(holder.element)} by ${amount}${around(holder.element)}`
        faults.set(node, [...(faults.get(node) ?? []), { holder: holder.element, line }])
      }
    }

    const visible = new Map<Element, boolean>()

    for (const element of document.body.querySelectorAll('*')) {
      visible.set(element, shown(element))

      if (!visible.get(element) || excepted.some((selector) => element.matches(selector))) {
        continue
      }

      const rect = element.getBoundingClientRect()

      for (const axis of ['x', 'y'] as const) {
        check(element, describe(element), rect, holderOf(element, axis), axis)
      }
    }

    /** Whether an element, or one around it, hides what it holds from the eye, as sr-only does with clip-path: inset(50%). */
    const unseen = new Map<Element, boolean>()
    const hidden = (element: Element | null): boolean => {
      if (element === null || element === document.body) {
        return false
      }

      let found = unseen.get(element)

      if (found === undefined) {
        found = style(element).clipPath === 'inset(50%)' || hidden(element.parentElement)
        unseen.set(element, found)
      }

      return found
    }

    // Each text, from its first letter to its last, held as its element is: a word longer than its line, or a line that
    // does not wrap, runs out of its element while the element itself stays in its box. A text for screen readers only is
    // not drawn.
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    const range = document.createRange()

    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const element = node.parentElement
      const content = node.textContent ?? ''
      const first = content.search(/\S/)

      if (element === null || first === -1 || !visible.get(element) || excepted.some((selector) => element.matches(selector)) || hidden(element)) {
        continue
      }

      range.setStart(node, first)
      range.setEnd(node, content.trimEnd().length)
      const rect = range.getBoundingClientRect()

      if (rect.width < 1 && rect.height < 1) {
        continue
      }

      const name = `the text “${short(content.replace(/\s+/g, ' ').trim())}” of ${describe(element, false)}`

      for (const axis of ['x', 'y'] as const) {
        check(node, name, rect, holderOfText(element, axis), axis)
      }

      // Nor does a text run sideways out of its own element, over what lies beside it in the same box, unless its element
      // scrolls, clips or trims it, or a container around it trims it.
      if (faults.has(node) || style(element).overflowX !== 'visible' || holderOfText(element, 'x') === 'trimmed') {
        continue
      }

      const bounds = element.getBoundingClientRect()
      const sides: [string, number][] = [
        ['left', bounds.left - rect.left],
        ['right', rect.right - bounds.right],
      ]

      for (const [side, by] of sides) {
        if (by > SLACK) {
          faults.set(node, [
            ...(faults.get(node) ?? []),
            { holder: element, line: `${name} runs out of its element by ${Math.round(by)} px on the ${side}${around(element)}` },
          ])
        }
      }
    }

    // The outermost element of each fault: one whose container spills out of the same holder already says it.
    const lines: string[] = []

    for (const [element, own] of faults) {
      for (const fault of own) {
        let inherited = false

        for (let parent = element.parentElement; parent !== null && parent !== fault.holder; parent = parent.parentElement) {
          if ((faults.get(parent) ?? []).some((other) => other.holder === fault.holder)) {
            inherited = true
            break
          }
        }

        if (!inherited) {
          lines.push(fault.line)
        }
      }
    }

    // The page itself, and every dialog against the window.
    const sideways = document.documentElement.scrollWidth - document.documentElement.clientWidth

    if (sideways > SLACK) {
      lines.push(`the page scrolls sideways by ${sideways} px`)
    }

    for (const dialog of document.querySelectorAll('[role="dialog"], [role="alertdialog"]')) {
      const rect = dialog.getBoundingClientRect()

      if (!shown(dialog)) {
        continue
      }

      if (rect.left < -SLACK || rect.top < -SLACK || rect.right > window.innerWidth + SLACK || rect.bottom > window.innerHeight + SLACK) {
        lines.push(`${nameBox(dialog)} (${Math.round(rect.width)}×${Math.round(rect.height)}) does not fit the window`)
      }
    }

    return [...new Set(lines)]
  }, exceptions)
}

/** Each list of the page that scrolls sideways in its box, by its header, with how many pixels it overflows. */
async function wideLists(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-slot="table-container"]')]
      .filter((container) => container.offsetParent !== null && container.scrollWidth > container.clientWidth + 1)
      .map((container) => {
        const widths = [...container.querySelectorAll('th')].map(
          (header) => `${header.textContent?.trim() || '·'}=${Math.round(header.getBoundingClientRect().width)}`,
        )

        return `the list of ${widths.join(' ')} scrolls sideways by ${container.scrollWidth - container.clientWidth} px in its box of ${container.clientWidth}`
      }),
  )
}

/**
 * Each long amount or quantity the page cuts with an ellipsis or a line clamp, or splits: its text runs past the content
 * edge of the nearest container that clips it, and that container trims its text; or its figure, from its first digit to
 * its last, is drawn on more than one line. The longest values make every amount and quantity recognizable in the page's
 * text (LONG_NUMBER).
 */
async function cutAmounts(page: Page): Promise<string[]> {
  return page.evaluate((number) => {
    // Subpixel rounding.
    const SLACK = 1
    const pattern = new RegExp(number)
    const px = (value: string): number => Number.parseFloat(value) || 0
    const faults: string[] = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)

    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.textContent ?? ''
      const found = pattern.exec(text)

      if (found === null) {
        continue
      }

      // Each figure of the text on one line: the tops of the boxes it is drawn in, a line per top.
      for (const figure of text.matchAll(new RegExp(number, 'g'))) {
        const range = document.createRange()
        range.setStart(node, figure.index ?? 0)
        range.setEnd(node, (figure.index ?? 0) + figure[0].length)
        const tops = [...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => rect.top)
        const lines = tops.filter((top, index) => tops.findIndex((other) => Math.abs(other - top) <= SLACK) === index).length

        if (lines > 1) {
          const words = (node.parentElement?.textContent ?? '').replace(/\s+/g, ' ').trim()
          faults.push(
            `the amount ${figure[0]} is split across ${lines} lines in ${node.parentElement?.tagName.toLowerCase()} “${words.length > 48 ? `${words.slice(0, 47)}…` : words}”`,
          )
        }
      }

      for (let box = node.parentElement; box !== null && box !== document.body; box = box.parentElement) {
        const own = getComputedStyle(box)

        if (![own.overflowX, own.overflowY].some((overflow) => overflow === 'hidden' || overflow === 'clip')) {
          continue
        }

        const ellipsis = own.textOverflow === 'ellipsis'

        if (ellipsis || own.getPropertyValue('-webkit-line-clamp') !== 'none') {
          const range = document.createRange()
          range.selectNodeContents(node)
          const drawn = range.getBoundingClientRect()
          const edge = box.getBoundingClientRect()
          const right = edge.right - px(own.borderRightWidth) - px(own.paddingRight)
          const bottom = edge.bottom - px(own.borderBottomWidth) - px(own.paddingBottom)

          if (drawn.width > 0 && (drawn.right > right + SLACK || drawn.bottom > bottom + SLACK)) {
            const words = (box.textContent ?? '').replace(/\s+/g, ' ').trim()
            faults.push(
              `the amount ${found[0]} is cut with ${ellipsis ? 'an ellipsis' : 'a line clamp'} by ${box.tagName.toLowerCase()} “${words.length > 48 ? `${words.slice(0, 47)}…` : words}”`,
            )
          }
        }

        break
      }
    }

    return [...new Set(faults)]
  }, LONG_NUMBER)
}

/**
 * Each long text that a list which scrolls sideways draws whole on one line. With the longest values a list may scroll
 * sideways in its box, since its amounts are never cut; a long text in it is cut with an ellipsis or a line clamp, or
 * wraps.
 */
async function pushingTexts(page: Page): Promise<string[]> {
  return page.evaluate((text) => {
    const pattern = new RegExp(text, 'i')
    const faults: string[] = []
    const short = (value: string): string => (value.length > 48 ? `${value.slice(0, 47)}…` : value)

    for (const container of document.querySelectorAll<HTMLElement>('[data-slot="table-container"]')) {
      if (container.offsetParent === null || container.scrollWidth <= container.clientWidth + 1) {
        continue
      }

      const headers = [...container.querySelectorAll('th')].map((header) => (header.textContent ?? '').trim()).filter(Boolean)
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)

      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const value = (node.textContent ?? '').replace(/\s+/g, ' ').trim()

        if (!pattern.test(value) || node.parentElement === null || !node.parentElement.checkVisibility()) {
          continue
        }

        // Cut on purpose, with an ellipsis or a line clamp, on the way to the list.
        let cut = false

        for (let box: HTMLElement | null = node.parentElement; box !== null && box !== container; box = box.parentElement) {
          const own = getComputedStyle(box)

          if (
            (own.overflowX === 'hidden' || own.overflowX === 'clip') &&
            (own.textOverflow === 'ellipsis' || own.getPropertyValue('-webkit-line-clamp') !== 'none')
          ) {
            cut = true
            break
          }
        }

        const range = document.createRange()
        range.selectNodeContents(node)
        const lines = new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top)))

        if (!cut && lines.size === 1) {
          faults.push(`the text “${short(value)}” is drawn whole on one line in the list of ${headers.join(', ')}, which scrolls sideways`)
        }
      }
    }

    return [...new Set(faults)]
  }, LONG_TEXT)
}

/**
 * Each long text cut with an ellipsis or a line clamp that no tooltip gives whole: neither its element nor one that holds
 * it has a title with the whole text.
 */
async function untitled(page: Page): Promise<string[]> {
  return page.evaluate((text) => {
    // Subpixel rounding.
    const SLACK = 1
    const pattern = new RegExp(text, 'i')
    const px = (value: string): number => Number.parseFloat(value) || 0
    const normal = (value: string): string => value.replace(/\s+/g, ' ').trim()
    const faults: string[] = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)

    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const value = normal(node.textContent ?? '')
      const parent = node.parentElement

      if (!pattern.test(value) || parent === null || !parent.checkVisibility()) {
        continue
      }

      for (let box: Element | null = parent; box !== null && box !== document.body; box = box.parentElement) {
        const own = getComputedStyle(box)

        if (![own.overflowX, own.overflowY].some((overflow) => overflow === 'hidden' || overflow === 'clip')) {
          continue
        }

        if (own.textOverflow === 'ellipsis' || own.getPropertyValue('-webkit-line-clamp') !== 'none') {
          const range = document.createRange()
          range.selectNodeContents(node)
          const drawn = range.getBoundingClientRect()
          const edge = box.getBoundingClientRect()
          const right = edge.right - px(own.borderRightWidth) - px(own.paddingRight)
          const bottom = edge.bottom - px(own.borderBottomWidth) - px(own.paddingBottom)
          let titled = false

          for (let holder: Element | null = parent; holder !== null && !titled; holder = holder.parentElement) {
            titled = normal(holder.getAttribute('title') ?? '').includes(value)
          }

          if (drawn.width > 0 && (drawn.right > right + SLACK || drawn.bottom > bottom + SLACK) && !titled) {
            faults.push(
              `the text “${value.length > 48 ? `${value.slice(0, 47)}…` : value}” is cut by ${box.tagName.toLowerCase()}, and no tooltip gives it whole`,
            )
          }
        }

        break
      }
    }

    return [...new Set(faults)]
  }, LONG_TEXT)
}

/**
 * Whether what the check measures shows one of the longest values, in its text or in a field: the menu or the list of
 * options a selector names, or else the dialog open on the page, or else the page's own content. The top bar and the
 * footer do not count: the top bar shows the company's name on every page.
 */
async function showsLong(page: Page, scope: string | null): Promise<boolean> {
  return page.evaluate(
    ({ text, number, selector }) => {
      const pattern = new RegExp(`${text}|${number}`, 'i')
      const open = [...document.querySelectorAll<HTMLElement>(selector ?? '[role="dialog"], [role="alertdialog"]')]
        .filter((element) => element.checkVisibility())
        .at(-1)
      const main = document.querySelector('main')
      const scopes =
        open !== undefined
          ? [open]
          : main === null
            ? [document.body]
            : [...main.children].filter(
                (child): child is HTMLElement => child instanceof HTMLElement && child.tagName !== 'HEADER' && child.tagName !== 'FOOTER',
              )

      return scopes.some(
        (element) =>
          pattern.test(element.innerText) ||
          [...element.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')].some(
            (field) => field.checkVisibility() && pattern.test(field.value),
          ),
      )
    },
    { text: LONG_TEXT, number: LONG_NUMBER, selector: scope },
  )
}

/** Waits until the page is drawn and still: its fonts loaded, its finite animations over, and two frames after. */
async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    await document.fonts.ready
    await frame()
    const running = document
      .getAnimations()
      .filter((animation) => animation.playState === 'running' && Number.isFinite(Number(animation.effect?.getComputedTiming().endTime)))
    await Promise.race([
      Promise.all(running.map((animation) => animation.finished.catch(() => undefined))),
      new Promise((resolve) => setTimeout(resolve, 3_000)),
    ])
    await frame()
    await frame()
  })
}

/** Puts the longest values the API accepts in every response of the API that holds a value a person wrote. */
async function lengthen(page: Page): Promise<void> {
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/') && !untouched(url.pathname),
    async (route) => {
      const response = await route.fetch()
      // A PDF, an XML or a zip, or a response without a body, as it came.
      const body = (response.headers()['content-type'] ?? '').includes('json') ? await response.text() : ''

      if (body === '') {
        await route.fulfill({ response })

        return
      }

      await route.fulfill({ response, json: stretch(JSON.parse(body)) })
    },
  )
}

for (const [language, locale] of [
  ['en', 'en-US'],
  ['es', 'es-CO'],
] as [Language, string][]) {
  test.describe(locale, () => {
    test.use({ locale, viewport: WINDOWS[0] })

    for (const data of ['demo', 'longest'] as Data[]) {
      const title =
        data === 'demo'
          ? `nothing spills out of its box at ${WINDOWS.map((size) => `${size.width}×${size.height}`).join(', ')} (${language})`
          : `nothing spills out of its box with the longest values the API accepts (${language})`

      test(title, async ({ page }) => {
        test.setTimeout(900_000)
        const say = (key: string, values: Record<string, string | number> = {}) => t(language, key, values)
        const faults: string[] = []
        const measured: string[] = []
        const plain: string[] = []

        // The requests of the page in flight: a dialog or a list loads its data after the page has loaded.
        let inFlight = 0
        let lastRequest = Date.now()
        page.on('request', () => {
          inFlight += 1
          lastRequest = Date.now()
        })

        for (const event of ['requestfinished', 'requestfailed'] as const) {
          page.on(event, () => {
            inFlight = Math.max(0, inFlight - 1)
            lastRequest = Date.now()
          })
        }

        if (data === 'longest') {
          await lengthen(page)
        }

        /** Waits until no request is in flight for a moment and no skeleton is left. */
        const quiet = async (): Promise<void> => {
          await expect.poll(() => inFlight === 0 && Date.now() - lastRequest > 400, { timeout: 30_000, intervals: [100] }).toBe(true)
          await expect(page.locator('[data-slot="skeleton"]:visible')).toHaveCount(0)
        }

        /**
         * Measures the page as it is now on each window, from the smallest, and goes back to the first. The name is how a
         * fault says where it was; the key, how PLAIN names it in both languages; the scope, the menu or list open on the
         * page that is measured, if any.
         */
        const measure = async (where: string, key = where, scope: string | null = null): Promise<void> => {
          if (data === 'longest' && !(await showsLong(page, scope))) {
            plain.push(key)
          }

          for (const size of WINDOWS) {
            await page.setViewportSize(size)
            await settle(page)
            const at = `${where} at ${size.width}×${size.height} (${language})`
            faults.push(
              ...(
                await spills(
                  page,
                  EXCEPTIONS.map((exception) => exception.selector),
                )
              ).map((fault) => `${at}: ${fault}`),
            )

            if (data === 'demo' && size.width >= 1440) {
              faults.push(...(await wideLists(page)).map((fault) => `${at}: ${fault}`))
            }

            if (data === 'longest') {
              faults.push(...(await cutAmounts(page)).map((fault) => `${at}: ${fault}`))
              faults.push(...(await untitled(page)).map((fault) => `${at}: ${fault}`))
              faults.push(...(await pushingTexts(page)).map((fault) => `${at}: ${fault}`))
            }
          }

          await page.setViewportSize(WINDOWS[0])
          await settle(page)
          measured.push(key)
        }

        /** Opens a page, waits until it has drawn its data, and measures it. */
        const visit = async (path: string, route = path): Promise<void> => {
          await page.goto(path)
          await page.waitForLoadState('networkidle')
          await quiet()
          expect(new URL(page.url()).pathname, `${path} was drawn, not redirected`).toBe(path)

          if (LISTS.has(route)) {
            await expect(page.locator('[data-slot="table-container"]:visible').first(), `${path} shows a list`).toBeVisible()
          }

          await measure(route === path ? path : `${route} (${path})`, route)
        }

        /** Opens a dialog with its button, measures it, and closes it with Escape. False when the button is disabled. */
        const dialog = async (where: string, key: string): Promise<boolean> => {
          const label = say(key)
          const button = page.getByRole('button', { name: label, exact: true }).first()
          await expect(button, label).toBeVisible()

          if (!(await button.isEnabled())) {
            return false
          }

          await button.click()
          const open = page.getByRole('dialog').or(page.getByRole('alertdialog')).first()
          await expect(open, label).toBeVisible()
          await quiet()
          await expect(open.getByText(say('common.loading'), { exact: true })).toHaveCount(0)
          await measure(`${where} “${label}”`, `${where} ${key}`)
          await page.keyboard.press('Escape')
          await expect(open, label).toBeHidden()

          return true
        }

        /**
         * Send again while it sends, when its button says the address it sends to. The check holds the request and then drops
         * it, so the API never gets it.
         */
        const sendingAgain = async (where: string): Promise<void> => {
          const label = say('invoices.delivery.sendAgain')
          let drop = (): void => undefined
          const held = new Promise<void>((resolve) => (drop = resolve))
          await page.route('**/deliver', async (route) => {
            await held
            await route.abort()
          })

          await page.getByRole('button', { name: label, exact: true }).click()
          const open = page.getByRole('dialog')
          await quiet()
          const address = await open.getByLabel(say('invoices.delivery.email'), { exact: true }).inputValue()
          await open.getByRole('button', { name: say('invoices.delivery.send'), exact: true }).click()
          await expect(open.getByRole('button', { name: say('invoices.delivery.sending', { email: address }) })).toBeVisible()
          await measure(`${where} “${label}”, while it sends`, `${where} invoices.delivery.sending`)

          drop()
          await quiet()
          await page.keyboard.press('Escape')
          await expect(open).toBeHidden()
          await page.unroute('**/deliver')
        }

        // The routes of the router, and the pages of visitors without a session first, with the demo data only. None shows
        // a value of the API here: the invitation page, which would show its company, its inviter and its address, gets a
        // made-up link, as the reset password page does. So the longest values would have nothing to put in them.
        await page.goto('/login')
        await page.waitForLoadState('networkidle')
        const routes = await routesOf(page)
        expect(routes.length).toBeGreaterThan(25)

        if (data === 'demo') {
          for (const route of routes.filter((candidate) => candidate.guest || candidate.public)) {
            await visit(route.path.replace(/:[a-z]+/i, 'a-link-of-the-check-that-is-not-a-token'), route.path)
          }
        }

        await test.step('sign in and work in Demo Comercial SAS', async () => {
          await page.goto('/login')
          await page.getByLabel(say('fields.email'), { exact: true }).fill(DEMO.email)
          await page.getByLabel(say('fields.password'), { exact: true }).fill(DEMO.password)
          await page.getByRole('button', { name: say('auth.login.submit') }).click()

          const switcher = page.getByRole('button', { name: say('companies.switcher.trigger') })
          await switcher.click()
          await page.getByRole('menuitem', { name: new RegExp(DEMO.company) }).click()
          await expect(switcher).toContainText(DEMO.company)
        })

        const companyId = await page.evaluate(() => localStorage.getItem('dian-einvoice.current-company'))
        const first = async (resource: string, accept: (item: Listed) => boolean = () => true): Promise<string> => {
          const response = await page.request.get(`/api/v1/${resource}?per_page=100`, {
            headers: { Accept: 'application/json', Referer: `${ORIGIN}/`, 'X-Company-Id': companyId ?? '' },
          })
          expect(response.ok(), resource).toBe(true)
          const found = ((await response.json()) as { data: Listed[] }).data.find(accept)
          expect(found, `the demo data has ${resource} for this check`).toBeDefined()

          return (found as Listed).id
        }

        // The value of each parameter: the fullest object of the demo data. The invoice was accepted and delivered, has
        // payments and a credit note, so its page shows every table it can have and every dialog opens.
        const parameters: Readonly<Record<string, () => Promise<string>>> = {
          '/invoices/:id': () =>
            first(
              'invoices',
              (item) =>
                item.payment_status !== 'unpaid' &&
                item.balance_status === 'partially_credited' &&
                stateOf(item.electronic) === 'accepted' &&
                stateOf(item.delivery) === 'delivered',
            ),
          '/invoices/credit-notes/:id': () => first('credit-notes', (item) => item.status === 'issued'),
          '/invoices/debit-notes/:id': () => first('debit-notes'),
          '/payments/:id': () => first('payments', (item) => item.status !== 'voided'),
          '/contacts/:id': () => first('contacts'),
        }
        const signedIn = routes.filter((route) => !route.guest && !route.public)
        expect(
          signedIn.filter((route) => route.path.includes(':') && parameters[route.path] === undefined).map((route) => route.path),
          'every route with a parameter has a value in the check',
        ).toEqual([])

        for (const route of signedIn) {
          const parameter = parameters[route.path]
          await visit(parameter === undefined ? route.path : route.path.replace(/:[a-z]+/i, await parameter()), route.path)

          for (const key of DIALOGS[route.path] ?? []) {
            await dialog(route.path, key)
          }

          if (route.path === '/invoices/:id') {
            await sendingAgain(route.path)
          }
        }

        // The page of an invoice the DIAN simulator rejected, and of one whose chain failed: their reasons are the longest.
        for (const state of ['rejected', 'failed']) {
          const id = await first('invoices', (item) => stateOf(item.electronic) === state)
          await visit(`/invoices/${id}`, '/invoices/:id')
        }

        // The page of an invoice whose delivery does not apply, since its customer has no valid email address, as the final
        // consumer has none, and the dialogs it opens: its delivery card and Send again say so.
        const notApplicable = await first('invoices', (item) => stateOf(item.electronic) === 'accepted' && stateOf(item.delivery) === 'not_applicable')
        await visit(`/invoices/${notApplicable}`, '/invoices/:id')

        for (const key of DIALOGS['/invoices/:id'] ?? []) {
          await dialog('/invoices/:id (delivery not applicable)', key)
        }

        // A draft invoice and a draft credit note, each in the editor with its customer and its lines, and the note with the
        // invoice it corrects. Nothing is saved: the editor sends its values only to the API's preview of the totals.
        await visit(`/invoices/${await first('invoices', (item) => item.status === 'draft')}`, '/invoices/:id (draft)')
        await visit(`/invoices/credit-notes/${await first('credit-notes', (item) => item.status === 'draft')}`, '/invoices/credit-notes/:id (draft)')

        // The invoices a new credit note can correct, as its picker lists them.
        await page.goto('/invoices/credit-notes/new')
        await quiet()
        await page.getByRole('combobox', { name: say('notes.pick.label') }).click()
        await expect(page.getByRole('listbox').getByRole('option').first()).toBeVisible()
        await quiet()
        await measure('/invoices/credit-notes/new (the invoices a credit note can correct)', '/invoices/credit-notes/new (its invoices)', '[role="listbox"]')
        await page.keyboard.press('Escape')
        await expect(page.getByRole('listbox')).toBeHidden()

        // The open invoices of a customer in the payment editor.
        await page.goto('/payments/new')
        await quiet()
        const customer = page.getByRole('combobox', { name: say('payments.editor.customer') })
        await customer.click()
        await customer.fill('Tamarindo')
        await page.getByRole('option', { name: /Comercializadora Tamarindo Azul SAS/ }).click()
        await expect(page.getByRole('button', { name: new RegExp(`^${say('payments.editor.payInFullFor', { number: 'SETP\\d+' })}$`) }).first()).toBeVisible()
        await quiet()
        await measure('/payments/new (a customer’s open invoices)')

        // On the dashboard: the command palette with results, About and a new company.
        await page.goto('/')
        await quiet()
        await page.getByRole('button', { name: say('palette.open') }).click()
        await expect(page.getByRole('dialog')).toBeVisible()
        await page.keyboard.type('Cordillera')
        // The palette searches 250 ms after the last key: its results, drawn, before the measure.
        await expect(
          page
            .getByRole('dialog')
            .getByRole('option', { name: /Cordillera/ })
            .first(),
        ).toBeVisible()
        await quiet()
        await measure('/ (the command palette)')
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toBeHidden()

        // The user menu, and About from it.
        await page.getByRole('button', { name: say('user.menu') }).click()
        await expect(page.getByRole('menu')).toBeVisible()
        await quiet()
        await measure('/ (the user menu)', '/ (the user menu)', '[role="menu"]')
        await page.getByRole('menuitem', { name: say('user.about') }).click()
        await expect(page.getByRole('dialog')).toBeVisible()
        await quiet()
        await measure('/ (About)')
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toBeHidden()

        // The company switcher, and a new company from it.
        await page.getByRole('button', { name: say('companies.switcher.trigger') }).click()
        await expect(page.getByRole('menu')).toBeVisible()
        await quiet()
        await measure('/ (the company switcher)', '/ (the company switcher)', '[role="menu"]')
        await page.getByRole('menuitem', { name: say('companies.new.action') }).click()
        await expect(page.getByRole('dialog')).toBeVisible()
        await quiet()
        await measure('/ (New company)')
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toBeHidden()

        const values = data === 'demo' ? 'the demo data' : 'the longest values the API accepts'
        console.log(`The check measured ${measured.length} pages, menus and dialogs in ${language} with ${values}, each at ${WINDOWS.length} window sizes.`)

        if (data === 'longest') {
          console.log(`Without a long value (${plain.length}): ${plain.join('; ')}`)
          expect.soft(plain, 'what shows none of the longest values, as PLAIN says').toEqual(measured.filter((key) => key in PLAIN))
        }

        expect(measured.length).toBeGreaterThan((data === 'demo' ? routes.length : signedIn.length) + 12)
        expect(faults, 'what spills out of its box').toEqual([])
      })
    }
  })
}
