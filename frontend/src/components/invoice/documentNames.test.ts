// The PDF opens in a frame, which the simulated browser loads only when told to.
// @vitest-environment-options { "settings": { "enableIframePageLoading": true } }
import type { DocumentType, Invoice, Me, NumberTemplate, Paginated, Reference, Tax } from '@/api/types'
import type { Language } from '@/i18n'
import type { VueWrapper } from '@vue/test-utils'
import type { Component } from 'vue'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import DeliveryCard from '@/components/invoice/DeliveryCard.vue'
import ElectronicDocumentCard from '@/components/invoice/ElectronicDocumentCard.vue'
import InvoiceEditor from '@/components/invoice/InvoiceEditor.vue'
import PdfDialog from '@/components/invoice/PdfDialog.vue'
import SendAgainDialog from '@/components/invoice/SendAgainDialog.vue'
import { i18n } from '@/i18n'
import { DOCUMENT_ROUTES } from '@/lib/documents'
import { queryClient, queryKeys } from '@/lib/query'
import InvoicePage from '@/pages/InvoicePage.vue'
import InvoicesPage from '@/pages/InvoicesPage.vue'
import { useSessionStore } from '@/stores/session'

// The API, faked: the documents of the list, a PDF, the options of the editor, and its preview, which never answers.
const fake = vi.hoisted(() => {
  function page<T>(data: T[]): Paginated<T> {
    return { data, meta: { current_page: 1, last_page: 1, per_page: 100, total: data.length, from: data.length > 0 ? 1 : null, to: data.length } }
  }

  const reference = {
    units: [{ code: '94', name: 'Unit' }],
    payment_forms: [{ code: '1', name: 'Cash' }],
    payment_means: [{ code: '10', name: 'Cash' }],
    credit_note_concepts: [{ code: '1', name: 'Partial return' }],
    debit_note_concepts: [{ code: '1', name: 'Interest' }],
  } as unknown as Reference

  return { page, reference, documents: [] as Invoice[] }
})

vi.mock('@/api/auth', () => ({
  authApi: { me: vi.fn() },
}))

vi.mock('@/api/resources', () => ({
  contactsApi: { list: () => Promise.resolve(fake.page([])) },
  itemsApi: { list: () => Promise.resolve(fake.page([])) },
  numberTemplatesApi: { list: () => Promise.resolve(fake.page<NumberTemplate>([])) },
  taxesApi: { list: () => Promise.resolve(fake.page<Tax>([])) },
  withholdingsApi: { list: () => Promise.resolve(fake.page([])) },
  documentsApi: () => ({
    list: () => Promise.resolve(fake.page(fake.documents)),
    pdf: () => Promise.resolve(new Blob(['%PDF-'], { type: 'application/pdf' })),
    preview: () => new Promise(() => undefined),
  }),
  creditNotesApi: {},
  debitNotesApi: {},
}))

vi.mock('@/api/reference', () => ({
  referenceApi: { get: () => Promise.resolve(fake.reference) },
}))

enableAutoUnmount(afterEach)

// The editor's draft goes to the preview 350 ms after the last change: no test lets that time pass.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})

afterEach(() => {
  vi.useRealTimers()
  queryClient.clear()
  fake.documents = []
  i18n.global.locale.value = 'en'
})

const NUMBERS: Record<DocumentType, string> = { invoice: 'SETP990000045', credit_note: 'NC12', debit_note: 'ND3' }

/** The code that identifies a document: the CUFE of an invoice, the CUDE of a note. */
const KEYS = { invoice: 'CUFE', credit_note: 'CUDE', debit_note: 'CUDE' } as const satisfies Record<DocumentType, Invoice['key_name']>

/** What the app calls one document and several, by type. */
const NAMES: Record<Language, Record<DocumentType, { one: string; many: string }>> = {
  en: {
    invoice: { one: 'invoice', many: 'invoices' },
    credit_note: { one: 'credit note', many: 'credit notes' },
    debit_note: { one: 'debit note', many: 'debit notes' },
  },
  es: {
    invoice: { one: 'factura', many: 'facturas' },
    credit_note: { one: 'nota crédito', many: 'notas crédito' },
    debit_note: { one: 'nota débito', many: 'notas débito' },
  },
}

/** Each text that names the document, whole, for a document of a type. */
function expected(language: Language, type: DocumentType) {
  const { one, many } = NAMES[language][type]
  const number = NUMBERS[type]
  const key = KEYS[type]

  return language === 'en'
    ? {
        electronic: `${key}, verification QR code, the UBL 2.1 XML signed with the company's certificate (XAdES-EPES), and the local DIAN simulator's response.`,
        resend: `The XML is generated and signed again with the current settings, so the ${key} can change. Then it goes to the local simulator once more.`,
        delivery: `Once the local simulator accepts the ${one}, its AttachedDocument and PDF go to the customer by email, in one zip.`,
        notStarted: `Not started: It starts when the local simulator accepts the ${one}`,
        waiting: `The delivery starts once the local simulator accepts the ${one}.`,
        pdf: `The ${one}'s graphic representation: a test document validated by a local simulator, with no tax validity.`,
        pdfFrame: `PDF of ${one} ${number}`,
        send: `Send the ${one} again`,
        email: `The customer's email, frozen on the ${one}. Change it to send the ${one} to another address.`,
        qr: `QR code with the verification URL for ${one} ${number}`,
        numbering: `The number is assigned when the ${one} is issued.`,
        notes: `Shown on the ${one}.`,
        readOnly: `Your role can view ${many} but not create or change them.`,
      }
    : {
        electronic: `${key}, código QR de verificación, el XML UBL 2.1 firmado con el certificado de la empresa (XAdES-EPES) y la respuesta del simulador local de la DIAN.`,
        resend: `El XML se genera y se firma de nuevo con la configuración actual, así que el ${key} puede cambiar. Luego va otra vez al simulador local.`,
        delivery: `Cuando el simulador local acepta la ${one}, su AttachedDocument y su PDF le llegan al cliente por correo, en un solo zip.`,
        notStarted: `Sin iniciar: Empieza cuando el simulador local acepte la ${one}`,
        waiting: `La entrega empieza cuando el simulador local acepte la ${one}.`,
        pdf: `La representación gráfica de la ${one}: un documento de prueba validado por un simulador local, sin validez tributaria.`,
        pdfFrame: `PDF de la ${one} ${number}`,
        send: `Enviar de nuevo la ${one}`,
        email: `El correo del cliente, congelado en la ${one}. Cámbialo para enviar la ${one} a otra dirección.`,
        qr: `Código QR con la URL de verificación de la ${one} ${number}`,
        numbering: `El número se asigna al emitir la ${one}.`,
        notes: `Aparecen en la ${one}.`,
        readOnly: `Tu rol puede ver las ${many}, pero no crearlas ni cambiarlas.`,
      }
}

/** An issued and accepted document with its PDF, whose delivery has not started yet. */
function issued(type: DocumentType): Invoice {
  return {
    id: `${type}-issued`,
    type,
    status: 'issued',
    full_number: NUMBERS[type],
    customer_name: 'Synthetic Customer SAS',
    issue_date: '2026-11-19',
    related_document: null,
    reason_code: null,
    totals: { payable_amount: '1190.00' },
    receivable_amount: null,
    cufe: 'f'.repeat(96),
    key_name: KEYS[type],
    qr_url: 'https://verification.example/document',
    xml: { available: false },
    electronic: { status: 'accepted', final: true, result: null, can_retry: false, can_resend: false },
    delivery: {
      status: null,
      final: false,
      recipient: null,
      customer_email: 'billing@synthetic-customer.example',
      files: {
        attached_document: null,
        pdf: { file_name: `${NUMBERS[type]}.pdf`, package_name: 'synthetic.pdf', size: 1024, sha256: 'a'.repeat(64), pages: 1 },
        package: null,
      },
    },
  } as unknown as Invoice
}

/** A saved draft; a note's, with the invoice it corrects. */
function draft(type: DocumentType): Invoice {
  return {
    id: `${type}-draft`,
    type,
    status: 'draft',
    full_number: null,
    number_template_id: null,
    contact: null,
    payment_form: '1',
    payment_means_code: '10',
    due_date: null,
    notes: null,
    lines: [],
    withholdings: [],
    related_document_id: type === 'invoice' ? null : 'invoice-issued',
    related_document:
      type === 'invoice'
        ? null
        : { id: 'invoice-issued', full_number: 'SETP990000044', issue_date: '2026-11-02', customer_name: null, payable_amount: '1190.00' },
    reason_code: null,
    reason_text: null,
  } as unknown as Invoice
}

/** A component at a route, with the plugins of the app, in a language, signed in to the demo company with a role of these permissions. */
async function open(component: Component, props: Record<string, unknown>, language: Language, permissions = ['manage-documents']): Promise<VueWrapper> {
  const Elsewhere = defineComponent({ render: () => null })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component, props },
      ...Object.values(DOCUMENT_ROUTES).flatMap(({ list, detail, create }) => [
        { path: `/${list}`, name: list, component: Elsewhere },
        { path: `/${list}/new`, name: create, component: Elsewhere },
        { path: `/${list}/:id`, name: detail, component: Elsewhere },
      ]),
    ],
  })
  const pinia = createPinia()

  i18n.global.locale.value = language
  useSessionStore(pinia).selectCompany('company-demo')
  queryClient.setQueryData(queryKeys.me, { id: 'user-demo', companies: [{ id: 'company-demo', permissions }] } as unknown as Me)
  await router.push('/')

  // Attached to the document, where the dialogs open.
  const wrapper = mount(RouterView, { attachTo: document.body, global: { plugins: [router, pinia, i18n, [VueQueryPlugin, { queryClient }]] } })
  await flushPromises()

  return wrapper
}

/** What the page tells its reader: its text, then the tooltips and the names for screen readers. */
function told(): string[] {
  const labels = [...document.body.querySelectorAll('[title], [aria-label]')].flatMap((element) => [
    element.getAttribute('title'),
    element.getAttribute('aria-label'),
  ])

  return [document.body.textContent ?? '', ...labels.filter((label) => label !== null)]
}

const CASES = (['en', 'es'] as const).flatMap((language) => (['invoice', 'credit_note', 'debit_note'] as const).map((type) => ({ language, type })))

// Invoices, credit notes and debit notes share their page, their list and their editor. Each text that names the document
// calls it by its type, in both languages, and nothing on the cards and dialogs of a note calls the note an invoice or
// its CUDE a CUFE.
describe('What the page and the list of a document call it', () => {
  /** On a note's card or dialog, which never mention the invoice it corrects, or its CUFE. */
  function expectNoInvoice(language: Language, type: DocumentType): void {
    if (type !== 'invoice') {
      expect(
        told().filter((text) => text.toLowerCase().includes(NAMES[language].invoice.one) || text.includes(KEYS.invoice)),
        'what calls the note an invoice, or its CUDE a CUFE',
      ).toEqual([])
    }
  }

  it.each(CASES)('the electronic document, and the question before it is resent: $type, $language', async ({ language, type }) => {
    const rejected = { status: 'rejected', final: true, result: null, can_retry: false, can_resend: true } as unknown as Invoice['electronic']
    const wrapper = await open(ElectronicDocumentCard, { invoice: { ...issued(type), electronic: rejected } }, language)
    const texts = expected(language, type)

    expect.soft(wrapper.get('[data-slot="card-description"]').text()).toBe(texts.electronic)

    await wrapper
      .findAll('button')
      .find((button) => button.text() === i18n.global.t('invoices.dian.resend'))
      ?.trigger('click')

    expect.soft(document.body.querySelector('[data-slot="dialog-description"]')?.textContent).toBe(texts.resend)
    expectNoInvoice(language, type)
  })

  it.each(CASES)('the delivery card, before the delivery starts: $type, $language', async ({ language, type }) => {
    const wrapper = await open(DeliveryCard, { invoice: issued(type) }, language)
    const texts = expected(language, type)

    expect.soft(wrapper.get('[data-slot="card-description"]').text()).toBe(texts.delivery)
    expect.soft(wrapper.get('[data-slot="badge"][title]').attributes('title')).toBe(texts.notStarted)
    expect.soft(wrapper.get('[aria-live="polite"]').text()).toBe(texts.waiting)
    expectNoInvoice(language, type)
  })

  it.each(CASES)('the PDF: $type, $language', async ({ language, type }) => {
    // A blank page in place of the PDF, which the simulated browser does not draw.
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('about:blank')
    await open(PdfDialog, { invoice: issued(type), open: true }, language)
    const texts = expected(language, type)

    expect.soft(document.body.querySelector('[data-slot="dialog-description"]')?.textContent).toBe(texts.pdf)
    expect.soft(document.body.querySelector('iframe')?.getAttribute('title')).toBe(texts.pdfFrame)
    expectNoInvoice(language, type)
  })

  it.each(CASES)('Send again: $type, $language', async ({ language, type }) => {
    await open(SendAgainDialog, { invoice: issued(type), open: true }, language)
    const texts = expected(language, type)

    expect.soft(document.body.querySelector('[data-slot="dialog-title"]')?.textContent).toBe(texts.send)
    expect.soft(document.body.querySelector('#send-again-form')?.textContent).toContain(texts.email)
    expectNoInvoice(language, type)
  })

  it.each(CASES)('the QR code: $type, $language', async ({ language, type }) => {
    const wrapper = await open(ElectronicDocumentCard, { invoice: issued(type) }, language)

    expect.soft(wrapper.get('figure [role="img"]').attributes('aria-label')).toBe(expected(language, type).qr)
    expectNoInvoice(language, type)
  })

  it.each(CASES)('the editor of a draft: $type, $language', async ({ language, type }) => {
    const wrapper = await open(InvoiceEditor, { invoice: draft(type) }, language)
    const texts = expected(language, type)
    const hint = (field: string) => wrapper.get(`label[for="${field}"]`).element.parentElement?.querySelector('p')?.textContent

    expect.soft(hint('invoice-numbering')).toBe(texts.numbering)
    expect.soft(hint('invoice-notes')).toBe(texts.notes)
  })

  it.each(CASES)('the page of a new one, for a role that only reads: $type, $language', async ({ language, type }) => {
    const wrapper = await open(InvoicePage, { kind: type }, language, [])

    expect.soft(wrapper.get('[role="alert"]').text()).toBe(expected(language, type).readOnly)
    expectNoInvoice(language, type)
  })

  it.each(CASES)('a row of the list, before the delivery starts: $type, $language', async ({ language, type }) => {
    fake.documents = [issued(type)]
    const wrapper = await open(InvoicesPage, { kind: type }, language)

    expect.soft(wrapper.findAll('tbody td [title]').map((element) => element.attributes('title'))).toContain(expected(language, type).notStarted)
  })
})
