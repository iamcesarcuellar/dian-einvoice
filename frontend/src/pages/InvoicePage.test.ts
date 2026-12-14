import type { Calculation, InvoiceInput, Me, NotePrefill, NumberTemplate, Paginated, Reference, Tax } from '@/api/types'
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

  // The prefill answers with the draft, unless a test makes it fail.
  const answers = { prefill: (): Promise<NotePrefill> => Promise.resolve(prefill) }

  return {
    page,
    tax,
    template,
    reference,
    prefill,
    answers,
    me: {
      id: 'user-demo',
      name: 'Demo User',
      email: 'demo@example.com',
      companies: [{ id: 'company-demo', name: 'Demo Comercial SAS', permissions: ['manage-documents'] }],
    } as unknown as Me,
    preview: vi.fn((input: InvoiceInput) => Promise.resolve(calculation(input))),
  }
})

vi.mock('@/api/auth', () => ({
  authApi: { me: () => Promise.resolve(fake.me) },
}))

vi.mock('@/api/resources', () => ({
  contactsApi: { list: () => Promise.resolve(fake.page([])) },
  itemsApi: { list: () => Promise.resolve(fake.page([])) },
  numberTemplatesApi: { list: () => Promise.resolve(fake.page([fake.template])) },
  taxesApi: { list: () => Promise.resolve(fake.page([fake.tax])) },
  withholdingsApi: { list: () => Promise.resolve(fake.page([])) },
  documentsApi: () => ({ get: vi.fn(), preview: fake.preview, create: vi.fn(), update: vi.fn(), issue: vi.fn(), remove: vi.fn() }),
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
  useConfirmState().settle(false)
})

/** Lets the debounce of the preview run, and the answer reach the screen. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(400)
  await flushPromises()
}

/** The page of a new credit note for an issued invoice, with the plugins of the app, signed in to the demo company. */
async function openNewCreditNote(): Promise<{ wrapper: VueWrapper; router: Router }> {
  const Elsewhere = defineComponent({ render: () => null })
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
