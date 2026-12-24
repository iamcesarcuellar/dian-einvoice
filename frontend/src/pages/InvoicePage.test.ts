import type { Calculation, Invoice, InvoiceInput, Me, NotePrefill, NumberTemplate, Paginated, Reference, Tax } from '@/api/types'
import type { VueWrapper } from '@vue/test-utils'
import type { Router } from 'vue-router'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { useConfirmState } from '@/composables/useConfirm'
import { i18n } from '@/i18n'
import { invalidateTenant, queryClient, queryKeys } from '@/lib/query'
import InvoicePage from '@/pages/InvoicePage.vue'
import { useSessionStore } from '@/stores/session'

// The API of the page, faked: a user who may manage documents, the options of the editor, its preview, and the draft of
// a credit note that the API prefills from its invoice, until a test makes it fail.
const fake = vi.hoisted(() => {
  function page<T>(data: T[]): Paginated<T> {
    return { data, meta: { current_page: 1, last_page: 1, per_page: 100, total: data.length, from: data.length > 0 ? 1 : null, to: data.length } }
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

  const tax: Tax = {
    id: 'tax-iva-19',
    dian_code: '01',
    name: 'IVA 19 %',
    rate: '19.0000',
    is_active: true,
    is_system: true,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
  }

  const template = {
    id: 'template-nc',
    document_type: 'credit_note',
    prefix: 'NC',
    from_number: 1,
    to_number: 1000,
    is_default: true,
    is_active: true,
  } as NumberTemplate

  const reference = {
    units: [{ code: '94', name: 'Unit' }],
    payment_forms: [{ code: '1', name: 'Cash' }],
    payment_means: [{ code: '10', name: 'Cash' }],
    credit_note_concepts: [{ code: '1', name: 'Partial return' }],
    debit_note_concepts: [],
  } as unknown as Reference

  const prefill = {
    type: 'credit_note',
    status: 'draft',
    related_document_id: 'invoice-issued',
    related_document: {
      id: 'invoice-issued',
      full_number: 'SETP990000044',
      issue_date: '2026-11-02',
      cufe: null,
      customer_name: 'Synthetic Customer SAS',
      payable_amount: '1190.00',
    },
    contact_id: null,
    contact: null,
    customer_name: 'Synthetic Customer SAS',
    currency: 'COP',
    payment_form: '1',
    payment_means_code: '10',
    due_date: null,
    number_template_id: null,
    reason_code: null,
    reason_text: null,
    notes: null,
    lines: [
      {
        id: 'line-prefilled',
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
    balance: {
      total: '1190.00',
      credited: '0.00',
      debited: '0.00',
      balance: '1190.00',
      pending_credits: '0.00',
      remaining_to_credit: '1190.00',
      can_credit: true,
    },
  } as unknown as NotePrefill

  // A draft invoice, as the API answers with it.
  const draft = {
    id: 'invoice-draft',
    type: 'invoice',
    status: 'draft',
    number_template_id: null,
    full_number: null,
    contact_id: null,
    contact: null,
    customer_name: null,
    due_date: null,
    payment_form: '1',
    payment_means_code: '10',
    currency: 'COP',
    notes: null,
    related_document_id: null,
    related_document: null,
    reason_code: null,
    reason_text: null,
    lines: [],
    withholdings: [],
    electronic: null,
    delivery: null,
  } as unknown as Invoice

  const me = {
    id: 'user-demo',
    name: 'Demo User',
    email: 'demo@example.com',
    companies: [{ id: 'company-demo', name: 'Demo Comercial SAS', permissions: ['manage-documents'] }],
  } as unknown as Me

  // The prefill answers with the draft, unless a test makes it fail. The invoice and the signed-in user are as the API
  // has them now.
  const answers = { prefill: (): Promise<NotePrefill> => Promise.resolve(prefill), invoice: draft, me }

  return {
    page,
    tax,
    template,
    reference,
    prefill,
    draft,
    answers,
    me,
    preview: vi.fn((input: InvoiceInput) => Promise.resolve(calculation(input))),
  }
})

vi.mock('@/api/auth', () => ({
  authApi: { me: () => Promise.resolve(fake.answers.me) },
}))

vi.mock('@/api/resources', () => ({
  contactsApi: { list: () => Promise.resolve(fake.page([])) },
  itemsApi: { list: () => Promise.resolve(fake.page([])) },
  numberTemplatesApi: { list: () => Promise.resolve(fake.page([fake.template])) },
  taxesApi: { list: () => Promise.resolve(fake.page([fake.tax])) },
  withholdingsApi: { list: () => Promise.resolve(fake.page([])) },
  documentsApi: () => ({
    get: () => Promise.resolve(fake.answers.invoice),
    preview: fake.preview,
    create: vi.fn(),
    update: vi.fn(),
    issue: vi.fn(),
    remove: vi.fn(),
  }),
  creditNotesApi: { prefill: () => fake.answers.prefill() },
  debitNotesApi: { prefill: vi.fn() },
}))

vi.mock('@/api/reference', () => ({
  referenceApi: { get: () => Promise.resolve(fake.reference) },
}))

enableAutoUnmount(afterEach)

// The draft goes to the preview 350 ms after the last change: the tests move the clock instead.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})

afterEach(() => {
  vi.useRealTimers()
  queryClient.clear()
  fake.answers.prefill = () => Promise.resolve(fake.prefill)
  fake.answers.invoice = fake.draft
  fake.answers.me = fake.me
  useConfirmState().settle(false)
})

/** Lets the debounce of the preview run, and the answer reach the screen. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(400)
  await flushPromises()
}

/** The pages the tests leave the invoice page for: nothing of theirs matters. */
const Elsewhere = defineComponent({ render: () => null })

/** The page of a new credit note for an issued invoice, with the plugins of the app, signed in to the demo company. */
async function openNewCreditNote(): Promise<{ wrapper: VueWrapper; router: Router }> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/invoices', name: 'invoices', component: Elsewhere },
      { path: '/invoices/credit-notes', name: 'credit-notes', component: Elsewhere },
      { path: '/invoices/credit-notes/new', name: 'credit-note-new', component: InvoicePage, props: { kind: 'credit_note' } },
      { path: '/invoices/credit-notes/:id', name: 'credit-note', component: Elsewhere },
      { path: '/invoices/:id', name: 'invoice', component: Elsewhere },
    ],
  })
  const pinia = createPinia()

  useSessionStore(pinia).selectCompany('company-demo')
  queryClient.setQueryData(queryKeys.me, fake.me)
  await router.push('/invoices/credit-notes/new?invoice=invoice-issued')

  const wrapper = mount(RouterView, { attachTo: document.body, global: { plugins: [router, pinia, i18n, [VueQueryPlugin, { queryClient }]] } })
  await settle()

  return { wrapper, router }
}

/** The page of a new invoice, with the plugins of the app, signed in to the demo company. */
async function openNewInvoice(): Promise<{ wrapper: VueWrapper; router: Router }> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/invoices', name: 'invoices', component: Elsewhere },
      { path: '/invoices/new', name: 'invoice-new', component: InvoicePage },
      { path: '/invoices/:id', name: 'invoice', component: Elsewhere },
    ],
  })
  const pinia = createPinia()

  useSessionStore(pinia).selectCompany('company-demo')
  queryClient.setQueryData(queryKeys.me, fake.me)
  await router.push('/invoices/new')

  const wrapper = mount(RouterView, { attachTo: document.body, global: { plugins: [router, pinia, i18n, [VueQueryPlugin, { queryClient }]] } })
  await settle()

  return { wrapper, router }
}

/** The page of the draft invoice, with the plugins of the app, signed in to the demo company; the read-only view stays out. */
async function openDraft(): Promise<{ wrapper: VueWrapper; router: Router }> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/invoices', name: 'invoices', component: Elsewhere },
      { path: '/invoices/new', name: 'invoice-new', component: Elsewhere },
      { path: '/invoices/:id', name: 'invoice', component: InvoicePage },
    ],
  })
  const pinia = createPinia()

  useSessionStore(pinia).selectCompany('company-demo')
  queryClient.setQueryData(queryKeys.me, fake.me)
  await router.push('/invoices/invoice-draft')

  const wrapper = mount(RouterView, {
    attachTo: document.body,
    global: { plugins: [router, pinia, i18n, [VueQueryPlugin, { queryClient }]], stubs: { InvoiceView: true } },
  })
  await settle()

  return { wrapper, router }
}

// A draft opens in the editor for a user who may change documents. Two limits, kept as they are: when the draft loads
// again issued, or the signed-in user loads again without that permission, the page shows the document read-only in
// place of the editor. What was written in the editor goes with it, and leaving asks nothing.
describe('InvoicePage when a draft loads again and can no longer be changed', () => {
  it('shows the issued invoice in place of the editor and what was written in it', async () => {
    const { wrapper, router } = await openDraft()

    await wrapper.get('#invoice-notes').setValue('Delivered on Thursday')
    fake.answers.invoice = { ...fake.draft, status: 'issued', full_number: 'SETP990000046' }
    await invalidateTenant('invoices')
    await settle()

    expect(wrapper.find('#invoice-notes').exists(), 'the editor').toBe(false)
    expect(wrapper.findComponent({ name: 'InvoiceView' }).exists(), 'the read-only view').toBe(true)

    void router.push('/invoices')
    await settle()

    expect(useConfirmState().state.open, 'the "Leave without saving?" question').toBe(false)
  })

  it('shows the draft read-only in place of the editor and what was written in it once the permission is gone', async () => {
    const { wrapper, router } = await openDraft()

    await wrapper.get('#invoice-notes').setValue('Delivered on Thursday')
    fake.answers.me = { ...fake.me, companies: [{ id: 'company-demo', name: 'Demo Comercial SAS', permissions: [] }] } as unknown as Me
    await queryClient.invalidateQueries({ queryKey: queryKeys.me })
    await settle()

    expect(wrapper.find('#invoice-notes').exists(), 'the editor').toBe(false)
    expect(wrapper.findComponent({ name: 'InvoiceView' }).exists(), 'the read-only view').toBe(true)

    void router.push('/invoices')
    await settle()

    expect(useConfirmState().state.open, 'the "Leave without saving?" question').toBe(false)
  })
})

// A new document opens in the editor for a user who may change documents. A limit, kept as it is: when the signed-in
// user loads again without that permission, the page says so in place of the editor. What was written in the editor
// goes with it, and leaving asks nothing.
describe('InvoicePage when a new document loads the user again without the permission to change documents', () => {
  it.each([
    { document: 'an invoice', open: openNewInvoice, field: '#invoice-notes', notice: 'invoices.editor.readOnly' },
    { document: 'a credit note', open: openNewCreditNote, field: '#note-reason', notice: 'notes.editor.readOnly.credit_note' },
  ])('shows a notice in place of the editor of $document and what was written in it', async ({ open, field, notice }) => {
    const { wrapper, router } = await open()

    await wrapper.get(field).setValue('Delivered on Thursday')
    fake.answers.me = { ...fake.me, companies: [{ id: 'company-demo', name: 'Demo Comercial SAS', permissions: [] }] } as unknown as Me
    await queryClient.invalidateQueries({ queryKey: queryKeys.me })
    await settle()

    expect(wrapper.find(field).exists(), 'the editor').toBe(false)
    expect(wrapper.text()).toContain(i18n.global.t(notice))

    void router.push('/invoices')
    await settle()

    expect(useConfirmState().state.open, 'the "Leave without saving?" question').toBe(false)
  })
})

// A new note's editor opens with the draft the API prefills from its invoice. The page asks for that draft again when
// the documents change or the network comes back. New data never replaces text that was not sent, and neither does a
// request that fails.
describe('InvoicePage when a new note loads its prefill again', () => {
  it('keeps the editor and what was written when the prefill fails the second time', async () => {
    const { wrapper, router } = await openNewCreditNote()

    await wrapper.get('#note-reason').setValue('Two hours were not delivered')
    fake.answers.prefill = () => Promise.reject(new Error('The API could not be reached.'))
    await invalidateTenant('credit-notes')
    await settle()

    expect(wrapper.find('#note-reason').exists(), 'the editor').toBe(true)
    expect(wrapper.get<HTMLTextAreaElement>('#note-reason').element.value).toBe('Two hours were not delivered')

    void router.push('/invoices/credit-notes')
    await settle()

    expect(useConfirmState().state.open, 'the "Leave without saving?" question').toBe(true)
  })
})
