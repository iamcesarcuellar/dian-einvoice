import type { Calculation, Contact, Invoice, InvoiceInput, Item, NumberTemplate, Paginated, Problem, Reference, Tax } from '@/api/types'
import type { VueWrapper } from '@vue/test-utils'
import type { RouteRecordRaw, Router } from 'vue-router'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { ApiError } from '@/api/client'
import InvoiceEditor from '@/components/invoice/InvoiceEditor.vue'
import TotalsPanel from '@/components/invoice/TotalsPanel.vue'
import { useConfirmState } from '@/composables/useConfirm'
import { i18n } from '@/i18n'
import { queryClient } from '@/lib/query'
import { useSessionStore } from '@/stores/session'

// The API of the editor, faked: the catalogs it loads, the preview that gets the draft, and the
// draft saved and issued. The preview charges 1.000 per line it gets, so the totals on screen tell
// how many lines were sent.
const fake = vi.hoisted(() => {
  function page<T>(data: T[]): Paginated<T> {
    return { data, meta: { current_page: 1, last_page: 1, per_page: 100, total: data.length, from: data.length > 0 ? 1 : null, to: data.length } }
  }

  function tax(id: string, name: string, rate: string, dianCode = '01'): Tax {
    return { id, dian_code: dianCode, name, rate, is_active: true, is_system: true, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z' }
  }

  function calculation(input: InvoiceInput): Calculation {
    const amount = (input.lines.length * 1000).toFixed(2)

    return {
      lines: input.lines.map((_, index) => ({ position: index + 1, discount_amount: '0.00', line_extension_amount: '1000.00', tax_amount: '0.00' })),
      taxes: [],
      withholdings: [],
      totals: {
        subtotal_amount: amount,
        discount_total: '0.00',
        line_extension_amount: amount,
        tax_exclusive_amount: amount,
        tax_total: '0.00',
        tax_inclusive_amount: amount,
        payable_amount: amount,
        withholding_total: '0.00',
        amount_due: amount,
      },
    }
  }

  const template: NumberTemplate = {
    id: 'template-setp',
    document_type: 'invoice',
    prefix: 'SETP',
    from_number: 990000000,
    to_number: 995000000,
    next_number: 990000046,
    resolution_number: '18760000001',
    resolution_date: '2019-01-19',
    valid_from: '2019-01-19',
    valid_to: '2030-01-19',
    technical_key_set: true,
    technical_key_last4: 'c3e0',
    is_default: true,
    is_active: true,
    status: 'active',
    usage: { used: 45, total: 5000001 },
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
  }

  const reference: Reference = {
    identification_types: [],
    organization_types: [],
    fiscal_responsibilities: [],
    tax_schemes: [],
    tax_types: [],
    withholding_types: [],
    units: [{ code: '94', name: 'Unit' }],
    payment_forms: [
      { code: '1', name: 'Cash' },
      { code: '2', name: 'Credit' },
    ],
    payment_means: [{ code: '10', name: 'Cash' }],
    credit_note_concepts: [],
    debit_note_concepts: [],
    departments: [],
  }

  /** The draft the API answers with once it is saved. */
  function draft(id: string): Invoice {
    return { id, status: 'draft', full_number: null } as Invoice
  }

  // The numbering, the taxes and the save answer at once, unless a test holds them back, as a cold function would.
  const late = { numbering: Promise.resolve(), taxes: Promise.resolve(), save: Promise.resolve() }

  /** Holds back the numbering, the taxes or the save until the returned function is called. */
  function hold(response: keyof typeof late): () => void {
    let release!: () => void
    late[response] = new Promise<void>((resolve) => {
      release = resolve
    })

    return release
  }

  return {
    page,
    contacts: [] as Contact[],
    items: [] as Item[],
    // Sorted by rate, as the API sends them: new lines take the first active IVA.
    taxes: [tax('tax-iva-19', 'IVA 19 %', '19.0000'), tax('tax-iva-5', 'IVA 5 %', '5.0000'), tax('tax-inc-8', 'INC 8 %', '8.0000', '04')],
    template,
    reference,
    late,
    hold,
    preview: vi.fn((input: InvoiceInput) => Promise.resolve(calculation(input))),
    create: vi.fn<(input: InvoiceInput) => Promise<Invoice>>(() => late.save.then(() => draft('invoice-draft'))),
    update: vi.fn<(id: string, input: InvoiceInput) => Promise<Invoice>>((id) => late.save.then(() => draft(id))),
    issue: vi.fn((id: string) => Promise.resolve({ id, status: 'issued', full_number: 'SETP990000046' } as Invoice)),
  }
})

vi.mock('@/api/resources', () => ({
  contactsApi: { list: () => Promise.resolve(fake.page(fake.contacts)) },
  itemsApi: { list: () => Promise.resolve(fake.page(fake.items)) },
  numberTemplatesApi: { list: () => fake.late.numbering.then(() => fake.page([fake.template])) },
  taxesApi: { list: () => fake.late.taxes.then(() => fake.page(fake.taxes)) },
  withholdingsApi: { list: () => Promise.resolve(fake.page([])) },
  documentsApi: () => ({ preview: fake.preview, create: fake.create, update: fake.update, issue: fake.issue, remove: vi.fn() }),
}))

vi.mock('@/api/reference', () => ({
  referenceApi: { get: () => Promise.resolve(fake.reference) },
}))

enableAutoUnmount(afterEach)

// The draft goes to the preview 350 ms after the last change: the tests move the clock instead.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})

// The query client is the app's, so what the editor refreshes after a save or an issue is refetched
// as in the app; each test starts with it empty, and answers a question left open.
afterEach(() => {
  vi.useRealTimers()
  queryClient.clear()
  // What a test makes the preview or the save answer ends with it.
  fake.preview.mockReset()
  fake.create.mockReset()
  fake.contacts = []
  fake.items = []
  fake.late.numbering = Promise.resolve()
  fake.late.taxes = Promise.resolve()
  fake.late.save = Promise.resolve()
  useConfirmState().settle(false)
})

/** The numbering and the taxes answer two seconds after the editor opens, as cold functions do, or when the test lets them. */
function lateOptions(): { numbering: () => void; taxes: () => void } {
  const late = { numbering: fake.hold('numbering'), taxes: fake.hold('taxes') }
  setTimeout(late.numbering, 2_000)
  setTimeout(late.taxes, 2_000)

  return late
}

/** Lets the debounce of the preview run, and the answer reach the screen. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(400)
  await flushPromises()
}

/** A saved draft of one line, with its numbering and its tax. */
const savedDraft = {
  id: 'invoice-saved',
  type: 'invoice',
  status: 'draft',
  full_number: null,
  number_template_id: 'template-setp',
  contact: null,
  payment_form: '1',
  payment_means_code: '10',
  due_date: null,
  notes: null,
  lines: [
    {
      id: 'line-saved',
      position: 1,
      item_id: null,
      item: null,
      code: null,
      description: 'Consulting, November',
      unit_code: '94',
      quantity: '1.000000',
      unit_price: '1000.00',
      discount_rate: '0.0000',
      discount_amount: '0.00',
      line_extension_amount: '1000.00',
      tax_id: 'tax-iva-19',
      tax_code: '01',
      tax_name: 'IVA 19 %',
      tax_rate: '19.0000',
      tax_amount: '190.00',
    },
  ],
  withholdings: [],
  related_document_id: null,
  related_document: null,
  reason_code: null,
  reason_text: null,
} as unknown as Invoice

/** The editor of a new invoice at its route, with the plugins of the app. */
function openNewInvoice(): Promise<{ wrapper: VueWrapper; router: Router }> {
  return openEditor(null)
}

/**
 * The editor at its route, with the plugins of the app: of a new invoice, or of a saved draft. A new invoice, once
 * saved, opens at its own address, where nothing is mounted.
 */
async function openEditor(saved: Invoice | null): Promise<{ wrapper: VueWrapper; router: Router }> {
  const Elsewhere = defineComponent({ render: () => null })
  const detail: RouteRecordRaw = saved
    ? { path: '/invoices/:id', name: 'invoice', component: InvoiceEditor, props: { invoice: saved } }
    : { path: '/invoices/:id', name: 'invoice', component: Elsewhere }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/invoices', name: 'invoices', component: Elsewhere },
      { path: '/invoices/new', name: 'invoice-new', component: InvoiceEditor, props: { invoice: null } },
      detail,
    ],
  })
  const pinia = createPinia()

  useSessionStore(pinia).selectCompany('company-demo-comercial')
  await router.push(saved ? `/invoices/${saved.id}` : '/invoices/new')

  // Attached to the document, where the dialogs open.
  const wrapper = mount(RouterView, { attachTo: document.body, global: { plugins: [router, pinia, i18n, [VueQueryPlugin, { queryClient }]] } })
  await settle()

  return { wrapper, router }
}

function descriptionInput(wrapper: VueWrapper, line: number) {
  const input = wrapper.findAll<HTMLInputElement>('input[id$="-description"]')[line - 1]

  if (!input) {
    throw new Error(`There is no line ${line}`)
  }

  return input
}

function descriptions(wrapper: VueWrapper): string[] {
  return wrapper.findAll<HTMLInputElement>('input[id$="-description"]').map((input) => input.element.value)
}

async function typeDescription(wrapper: VueWrapper, line: number, text: string): Promise<void> {
  await descriptionInput(wrapper, line).setValue(text)
  await settle()
}

async function addLine(wrapper: VueWrapper): Promise<void> {
  const button = wrapper.findAll('button').find((candidate) => candidate.text() === 'Add line')

  if (!button) {
    throw new Error('There is no Add line button')
  }

  await button.trigger('click')
  await settle()
}

async function removeLine(wrapper: VueWrapper, line: number): Promise<void> {
  const button = wrapper.findAll('button[aria-label="Remove line"]')[line - 1]

  if (!button) {
    throw new Error(`There is no line ${line}`)
  }

  await button.trigger('click')
  await settle()
}

/** A button of the editor's header, by its text. */
function headerButton(wrapper: VueWrapper, name: string): HTMLButtonElement {
  const button = wrapper.findAll<HTMLButtonElement>('button').find((candidate) => candidate.text() === name)

  if (!button) {
    throw new Error(`There is no ${name} button`)
  }

  return button.element
}

/** A button of the open dialog, by its text. */
function dialogButton(name: string): HTMLButtonElement {
  const button = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((candidate) => candidate.textContent?.trim() === name)

  if (!button) {
    throw new Error(`There is no ${name} button in a dialog`)
  }

  return button
}

/** Clicks a button as soon as it is enabled, as someone who does not wait for the page would; the clock moves until then. */
async function clickWhenEnabled(button: HTMLButtonElement): Promise<void> {
  for (let waited = 0; button.disabled; waited += 100) {
    if (waited >= 5_000) {
      throw new Error(`${button.textContent?.trim()} stayed disabled`)
    }

    await vi.advanceTimersByTimeAsync(100)
    await flushPromises()
  }

  button.click()
  await settle()
}

/** The lines of the last draft the editor sent to the preview. */
function previewedLines(): Array<Pick<InvoiceInput['lines'][number], 'description' | 'tax_id'>> {
  const input = fake.preview.mock.lastCall?.[0]

  return (input?.lines ?? []).map((line) => ({ description: line.description, tax_id: line.tax_id }))
}

function subtotal(wrapper: VueWrapper): string | undefined {
  const row = wrapper
    .getComponent(TotalsPanel)
    .findAll('dl > div')
    .find((candidate) => candidate.get('dt').text() === 'Subtotal')

  return row?.get('dd').text()
}

/** Leaves the editor for the list of invoices: true when it asks "Leave without saving?" first. The question stays open. */
async function asksToLeave(router: Router): Promise<boolean> {
  void router.push('/invoices')
  await flushPromises()

  return useConfirmState().state.open
}

/** The fields and buttons of the editor that are not disabled, by id, name or text. */
function enabledFields(wrapper: VueWrapper): string[] {
  return wrapper
    .findAll<HTMLInputElement | HTMLTextAreaElement | HTMLButtonElement>('input, textarea, button')
    .filter((field) => !field.element.disabled)
    .map((field) => field.element.id || field.attributes('aria-label') || field.text())
}

describe('InvoiceEditor lines', () => {
  it('adds lines at the end and below the current one, removes one, and sends the rest in order', async () => {
    const { wrapper } = await openNewInvoice()

    expect(descriptions(wrapper)).toEqual([''])

    await typeDescription(wrapper, 1, 'Ergonomic office chair')
    await addLine(wrapper)
    await typeDescription(wrapper, 2, 'Letter paper, 500 sheets')

    // Enter in a line adds a blank one right below it; a blank line is not sent.
    await descriptionInput(wrapper, 1).trigger('keydown', { key: 'Enter' })
    await settle()

    expect(descriptions(wrapper)).toEqual(['Ergonomic office chair', '', 'Letter paper, 500 sheets'])
    expect(previewedLines().map((line) => line.description)).toEqual(['Ergonomic office chair', 'Letter paper, 500 sheets'])

    await typeDescription(wrapper, 2, 'Local delivery')
    await removeLine(wrapper, 1)

    expect(descriptions(wrapper)).toEqual(['Local delivery', 'Letter paper, 500 sheets'])
    // Every new line took the default tax, the first active IVA.
    expect(previewedLines()).toEqual([
      { description: 'Local delivery', tax_id: 'tax-iva-19' },
      { description: 'Letter paper, 500 sheets', tax_id: 'tax-iva-19' },
    ])
    expect(subtotal(wrapper)).toBe('$ 2.000,00')
  })

  it('keeps one blank line when the last one is removed, and its amount leaves the totals', async () => {
    const { wrapper } = await openNewInvoice()

    await typeDescription(wrapper, 1, 'Ergonomic office chair')

    expect(subtotal(wrapper)).toBe('$ 1.000,00')

    await removeLine(wrapper, 1)

    expect(descriptions(wrapper)).toEqual([''])
    expect(subtotal(wrapper)).toBe('$ 0,00')
  })
})

// The lists of customers and items cut a name that does not fit in a line, which stays whole in its tooltip.
describe('InvoiceEditor option lists', () => {
  /** Opens the list of a search field: the name each option shows, and its tooltip. */
  async function namesIn(wrapper: VueWrapper, field: string): Promise<Array<{ name: string | null; tooltip: string | null | undefined }>> {
    await wrapper.get(field).trigger('click')
    await settle()

    return [...document.querySelectorAll('[role="option"]')].map((option) => {
      const name = option.querySelector('.truncate')

      return { name: name?.textContent ?? null, tooltip: name?.getAttribute('title') }
    })
  }

  it('leaves the whole name of each customer in its tooltip', async () => {
    const names = ['Synthetic Customer SAS', 'Synthetic Distribution and Logistics Services of the Northern Aburrá Valley SAS']
    fake.contacts = names.map((name, index) => ({ id: `contact-${index}`, legal_name: name, identification_number: `90012345${index}` }) as Contact)
    const { wrapper } = await openNewInvoice()

    expect(await namesIn(wrapper, '#invoice-customer')).toEqual(names.map((name) => ({ name, tooltip: name })))
  })

  it('leaves the whole name of each item in its tooltip', async () => {
    const names = ['Ergonomic office chair', 'Ergonomic office chair with adjustable armrests, lumbar support and a five-star aluminum base']
    fake.items = names.map((name, index) => ({ id: `item-${index}`, code: `P-00${index}`, name }) as Item)
    const { wrapper } = await openNewInvoice()

    expect(await namesIn(wrapper, 'input[id$="-item"]')).toEqual(names.map((name) => ({ name, tooltip: name })))
  })
})

// The preview refuses a draft with 422: on the field of a line, on lines (their total) or on a field of the document. Its
// errors highlight nothing: only those of a save or an issue do.
describe('InvoiceEditor when the preview refuses the draft', () => {
  const FIX = 'Fix the highlighted values to see the totals.'

  /** The API's response to an invalid draft: its messages, by field. */
  function refusal(errors: Record<string, string[]>): ApiError {
    return new ApiError({ type: 'about:blank', title: 'Unprocessable Content', status: 422, detail: 'The request has invalid values.', errors })
  }

  /** What the totals say instead of the figures. */
  function notice(wrapper: VueWrapper): string | undefined {
    const text = wrapper.getComponent(TotalsPanel).find('[data-slot="card-content"] > p')

    return text.exists() ? text.text() : undefined
  }

  /** The fields highlighted as invalid, by id without their line's key. */
  function highlighted(wrapper: VueWrapper): string[] {
    return wrapper.findAll('[aria-invalid="true"]').map((field) => (field.attributes('id') ?? '').replace(/^line-\d+-/, ''))
  }

  const quantity = 'The line comes to $ 99.999.999.999.999.999,99, more than the largest amount a document can hold.'

  it('says what the API says while no value is highlighted, and to fix them once a save highlights one', async () => {
    fake.preview.mockRejectedValue(refusal({ 'lines.0.quantity': [quantity] }))
    fake.create.mockRejectedValueOnce(refusal({ 'lines.0.quantity': [quantity] }))
    const { wrapper } = await openNewInvoice()
    await typeDescription(wrapper, 1, 'Consulting, November')

    expect.soft(highlighted(wrapper)).toEqual([])
    expect.soft(notice(wrapper)).toBe(quantity)

    headerButton(wrapper, 'Save draft').click()
    await settle()

    expect.soft(highlighted(wrapper)).toEqual(['quantity'])
    expect.soft(notice(wrapper)).toBe(FIX)

    // The line highlighted goes, and the preview refuses the next one.
    await addLine(wrapper)
    await typeDescription(wrapper, 2, 'Consulting, December')
    await removeLine(wrapper, 1)

    expect.soft(highlighted(wrapper)).toEqual([])
    expect.soft(notice(wrapper)).toBe(quantity)
  })

  it('says what the API says of the lines together, which a save highlights nowhere', async () => {
    const total = 'The total comes to $ 99.999.999.999.999.999,99, more than the largest amount a document can hold.'
    fake.preview.mockRejectedValue(refusal({ lines: [total] }))
    fake.create.mockRejectedValueOnce(refusal({ lines: [total] }))
    const { wrapper } = await openNewInvoice()
    await typeDescription(wrapper, 1, 'Consulting, November')
    headerButton(wrapper, 'Save draft').click()
    await settle()

    expect.soft(highlighted(wrapper)).toEqual([])
    expect.soft(notice(wrapper)).toBe(total)
  })

  it('says to fix the notes once a save shows their error', async () => {
    const notes = 'The notes may not be longer than 2000 characters.'
    fake.preview.mockRejectedValue(refusal({ notes: [notes] }))
    fake.create.mockRejectedValueOnce(refusal({ notes: [notes] }))
    const { wrapper } = await openNewInvoice()
    await typeDescription(wrapper, 1, 'Consulting, November')

    expect.soft(notice(wrapper)).toBe(notes)

    headerButton(wrapper, 'Save draft').click()
    await settle()

    expect.soft(notice(wrapper)).toBe(FIX)
  })

  it('says what went wrong when the API did not refuse the draft: its problem, that the connection failed, or that something did', async () => {
    const detail = 'Too many attempts. Try again in 12 seconds.'
    fake.preview.mockRejectedValue(new ApiError({ type: 'about:blank', title: 'Too Many Requests', status: 429, detail }))
    const { wrapper } = await openNewInvoice()

    expect.soft(notice(wrapper)).toBe(detail)

    fake.preview.mockRejectedValue(new TypeError('Failed to fetch'))
    await typeDescription(wrapper, 1, 'Consulting, November')

    expect.soft(notice(wrapper)).toBe(i18n.global.t('errors.network'))

    // JSON that is not a problem of the API gives no reason, and the totals may not pass for zeros.
    fake.preview.mockRejectedValue(new ApiError({ status: 503 } as Problem))
    await typeDescription(wrapper, 1, 'Consulting, December')

    expect.soft(notice(wrapper)).toBe(i18n.global.t('errors.generic'))
  })
})

// The numbering and the taxes answer late, and the user saves or issues as soon as the editor lets
// them. A line written by hand takes the default tax, the first active IVA, and a new invoice the
// default numbering.
describe('InvoiceEditor while its numbering and taxes load', () => {
  const sent = { number_template_id: 'template-setp', lines: [{ description: 'Consulting, November', tax_id: 'tax-iva-19' }] }

  it('saves a draft only once they are in, with them, and opens it without asking to leave', async () => {
    const late = lateOptions()
    const { wrapper, router } = await openNewInvoice()

    await typeDescription(wrapper, 1, 'Consulting, November')
    await clickWhenEnabled(headerButton(wrapper, 'Save draft'))
    // Whatever is still late answers after the save.
    late.numbering()
    late.taxes()
    await settle()

    expect.soft(fake.create).toHaveBeenCalledTimes(1)
    expect.soft(fake.create.mock.calls[0]?.[0]).toMatchObject(sent)
    expect.soft(useConfirmState().state.open, 'the "Leave without saving?" question').toBe(false)
    expect.soft(router.currentRoute.value.fullPath).toBe('/invoices/invoice-draft')
  })

  it('issues an invoice only once they are in, with them, and opens it without asking to leave', async () => {
    const late = lateOptions()
    const { wrapper, router } = await openNewInvoice()

    await typeDescription(wrapper, 1, 'Consulting, November')
    await clickWhenEnabled(headerButton(wrapper, 'Issue invoice'))
    await clickWhenEnabled(dialogButton('Issue invoice'))
    // Whatever is still late answers after the issue: first the numbering, which the editor
    // refreshes before it opens the invoice, then the taxes.
    late.numbering()
    await settle()
    late.taxes()
    await settle()

    expect.soft(fake.create).toHaveBeenCalledTimes(1)
    expect.soft(fake.create.mock.calls[0]?.[0]).toMatchObject(sent)
    expect.soft(fake.issue).toHaveBeenCalledWith('invoice-draft')
    expect.soft(useConfirmState().state.open, 'the "Leave without saving?" question').toBe(false)
    expect.soft(router.currentRoute.value.fullPath).toBe('/invoices/invoice-draft')
  })

  it('takes them as defaults, not as changes: leaving asks nothing', async () => {
    lateOptions()
    const { router } = await openNewInvoice()

    await vi.advanceTimersByTimeAsync(2_000)
    await settle()

    expect(fake.preview.mock.lastCall?.[0].number_template_id).toBe('template-setp')

    await router.push('/invoices')
    await settle()

    expect(useConfirmState().state.open).toBe(false)
    expect(router.currentRoute.value.fullPath).toBe('/invoices')
  })
})

// What the user writes when it could slip past the unsaved changes warning: before the numbering and the taxes are in,
// and while a save is on its way, which the tests hold until they let it go. Nothing written is lost without the
// question, or taken as saved without being sent.
describe('InvoiceEditor unsaved changes', () => {
  it('counts what is written in a new draft before its numbering and taxes are in', async () => {
    const late = { numbering: fake.hold('numbering'), taxes: fake.hold('taxes') }
    const { wrapper, router } = await openNewInvoice()

    await typeDescription(wrapper, 1, 'Consulting, November')
    late.numbering()
    late.taxes()
    await settle()

    expect(headerButton(wrapper, 'Save draft').disabled, 'Save draft, once the editor is ready').toBe(false)
    expect(descriptions(wrapper)).toEqual(['Consulting, November'])
    expect(await asksToLeave(router), 'the "Leave without saving?" question').toBe(true)
    expect(router.currentRoute.value.fullPath).toBe('/invoices/new')
  })

  it('counts what is written in a saved draft before its numbering and taxes are in', async () => {
    const late = { numbering: fake.hold('numbering'), taxes: fake.hold('taxes') }
    const { wrapper, router } = await openEditor(savedDraft)

    await typeDescription(wrapper, 1, 'Consulting, December')
    late.numbering()
    late.taxes()
    await settle()

    expect(headerButton(wrapper, 'Save draft').disabled, 'Save draft, once the editor is ready').toBe(false)
    expect(descriptions(wrapper)).toEqual(['Consulting, December'])
    expect(await asksToLeave(router), 'the "Leave without saving?" question').toBe(true)
    expect(router.currentRoute.value.fullPath).toBe('/invoices/invoice-saved')
  })

  it('takes no typing in a new draft while it is saved, then opens the draft with what was sent, without asking', async () => {
    const { wrapper, router } = await openNewInvoice()
    await typeDescription(wrapper, 1, 'Consulting, November')

    const release = fake.hold('save')
    headerButton(wrapper, 'Save draft').click()
    await settle()

    // The draft opens at its own address once saved, so nothing can be written meanwhile, and it shows: the button
    // says it saves, and every field is disabled.
    expect(headerButton(wrapper, 'Saving…').disabled).toBe(true)
    expect(enabledFields(wrapper)).toEqual([])

    release()
    await settle()

    expect.soft(fake.create).toHaveBeenCalledTimes(1)
    expect.soft(fake.create.mock.calls[0]?.[0].lines.map((line) => line.description)).toEqual(['Consulting, November'])
    expect.soft(useConfirmState().state.open, 'the "Leave without saving?" question').toBe(false)
    expect.soft(router.currentRoute.value.fullPath).toBe('/invoices/invoice-draft')
  })

  it('counts what is written in a saved draft while it is saved, and takes as saved only what was sent', async () => {
    const { wrapper, router } = await openEditor(savedDraft)
    await typeDescription(wrapper, 1, 'Consulting, December')

    const release = fake.hold('save')
    headerButton(wrapper, 'Save draft').click()
    await settle()
    await typeDescription(wrapper, 1, 'Consulting, December and January')
    release()
    await settle()

    expect(fake.update).toHaveBeenCalledTimes(1)
    expect(fake.update.mock.calls[0]?.[1].lines.map((line) => line.description)).toEqual(['Consulting, December'])
    expect(descriptions(wrapper)).toEqual(['Consulting, December and January'])
    expect(await asksToLeave(router), 'the "Leave without saving?" question').toBe(true)
    expect(router.currentRoute.value.fullPath).toBe('/invoices/invoice-saved')
  })
})
