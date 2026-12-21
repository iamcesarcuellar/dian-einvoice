import type { TeamMember } from '@/api/team'
import type { Invoice, Item, NumberTemplate, Payment, Reference, Tax, WebhookSubscription } from '@/api/types'
import type { VueWrapper } from '@vue/test-utils'
import type { Component } from 'vue'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import NewCompanyDialog from '@/components/company/NewCompanyDialog.vue'
import CreateApiKeyDialog from '@/components/developers/CreateApiKeyDialog.vue'
import WebhookDialog from '@/components/developers/WebhookDialog.vue'
import UploadCertificateDialog from '@/components/dian/UploadCertificateDialog.vue'
import SendAgainDialog from '@/components/invoice/SendAgainDialog.vue'
import ItemDialog from '@/components/item/ItemDialog.vue'
import NumberTemplateDialog from '@/components/numbering/NumberTemplateDialog.vue'
import VoidPaymentDialog from '@/components/payment/VoidPaymentDialog.vue'
import RateDialog from '@/components/rate/RateDialog.vue'
import SelectInput from '@/components/SelectInput.vue'
import ChangeRoleDialog from '@/components/team/ChangeRoleDialog.vue'
import InviteDialog from '@/components/team/InviteDialog.vue'
import { useConfirmState } from '@/composables/useConfirm'
import { i18n } from '@/i18n'
import { queryClient } from '@/lib/query'
import { useSessionStore } from '@/stores/session'

// What the dialogs load as they open, faked: the reference lists, no taxes and no webhook event types. Nothing is sent.
const fake = vi.hoisted(() => ({
  empty: { data: [], meta: { current_page: 1, last_page: 1, per_page: 100, total: 0, from: null, to: 0 } },
  reference: {
    identification_types: [],
    organization_types: [],
    fiscal_responsibilities: [],
    tax_schemes: [],
    tax_types: [{ code: '01', name: 'IVA' }],
    withholding_types: [],
    units: [{ code: '94', name: 'Unit' }],
    payment_forms: [],
    payment_means: [],
    credit_note_concepts: [],
    debit_note_concepts: [],
    departments: [],
  },
}))

vi.mock('@/api/reference', () => ({
  referenceApi: { get: () => Promise.resolve(fake.reference as unknown as Reference), municipalities: () => Promise.resolve({ data: [] }) },
}))

vi.mock('@/api/resources', () => ({
  taxesApi: { list: () => Promise.resolve(fake.empty) },
  withholdingsApi: { list: () => Promise.resolve(fake.empty) },
  itemsApi: {},
  numberTemplatesApi: {},
  paymentsApi: {},
  documentsApi: () => ({}),
}))

vi.mock('@/api/developers', () => ({
  apiKeysApi: {},
  webhooksApi: { eventTypes: () => Promise.resolve([]) },
}))

vi.mock('@/api/companies', () => ({ companiesApi: {} }))
vi.mock('@/api/dian', () => ({ signingCertificateApi: {} }))
vi.mock('@/api/team', () => ({ teamApi: {} }))

enableAutoUnmount(afterEach)

afterEach(() => {
  queryClient.clear()
  useConfirmState().settle(false)
})

const ROLES = ['admin', 'member', 'viewer']

const item = {
  id: 'item-consulting',
  code: 'CONS-01',
  name: 'Consulting hour',
  description: null,
  type: 'service',
  unit_code: '94',
  unit_price: '150000.00',
  tax_id: null,
  standard_scheme: null,
  standard_code: null,
  is_active: true,
} as unknown as Item

const subscription = {
  id: 'webhook-synthetic',
  url: 'https://hooks.synthetic-integrator.example/dian',
  description: null,
  events: ['invoice.accepted'],
  is_active: true,
} as unknown as WebhookSubscription

const template = {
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
} as unknown as NumberTemplate

const tax = { id: 'tax-iva-19', dian_code: '01', name: 'IVA 19 %', rate: '19.0000', is_active: true, is_system: true } as unknown as Tax

const invoice = {
  id: 'invoice-accepted',
  type: 'invoice',
  delivery: { recipient: 'billing@synthetic-customer.example', customer_email: 'billing@synthetic-customer.example' },
} as unknown as Invoice

const payment = { id: 'payment-synthetic', full_number: 'RC-1', amount: '119000.00', allocations: [] } as unknown as Payment

const member = {
  id: 'membership-synthetic',
  name: 'Synthetic Member',
  email: 'member@example.com',
  role: 'member',
  is_current_user: false,
} as unknown as TeamMember

interface DialogCase {
  component: Component
  props: Record<string, unknown>
  /** The field written in, what it holds each time the dialog opens, and what is written. */
  field: string
  starts: string
  written: string
}

// Each dialog with a form, a field of it, and what that field holds when the dialog opens: empty, a default, or the
// record the dialog changes.
const DIALOGS: Record<string, DialogCase> = {
  NewCompanyDialog: { component: NewCompanyDialog, props: {}, field: 'new-company-name', starts: '', written: 'Synthetic Branch SAS' },
  CreateApiKeyDialog: { component: CreateApiKeyDialog, props: {}, field: 'api-key-name', starts: '', written: 'Point of sale' },
  'WebhookDialog, new': { component: WebhookDialog, props: { subscription: null }, field: 'webhook-url', starts: '', written: 'https://hooks.example/new' },
  'WebhookDialog, edit': {
    component: WebhookDialog,
    props: { subscription },
    field: 'webhook-url',
    starts: 'https://hooks.synthetic-integrator.example/dian',
    written: 'https://hooks.example/other',
  },
  UploadCertificateDialog: { component: UploadCertificateDialog, props: {}, field: 'certificate-password', starts: '', written: 'synthetic-password' },
  SendAgainDialog: {
    component: SendAgainDialog,
    props: { invoice },
    field: 'send-again-email',
    starts: 'billing@synthetic-customer.example',
    written: 'accounts@synthetic-customer.example',
  },
  'ItemDialog, new': { component: ItemDialog, props: { item: null }, field: 'item-name', starts: '', written: 'Training session' },
  'ItemDialog, edit': { component: ItemDialog, props: { item }, field: 'item-name', starts: 'Consulting hour', written: 'Consulting day' },
  'NumberTemplateDialog, new': { component: NumberTemplateDialog, props: { template: null }, field: 'numbering-prefix', starts: '', written: 'FE' },
  'NumberTemplateDialog, edit': { component: NumberTemplateDialog, props: { template }, field: 'numbering-prefix', starts: 'SETP', written: 'FV' },
  VoidPaymentDialog: { component: VoidPaymentDialog, props: { payment }, field: 'void-reason', starts: '', written: 'Recorded twice' },
  'RateDialog, new': { component: RateDialog, props: { kind: 'taxes', rate: null }, field: 'rate-name', starts: '', written: 'IVA 5 %' },
  'RateDialog, edit': { component: RateDialog, props: { kind: 'taxes', rate: tax }, field: 'rate-name', starts: 'IVA 19 %', written: 'IVA general' },
  ChangeRoleDialog: { component: ChangeRoleDialog, props: { member, roles: ROLES }, field: 'member-role', starts: 'member', written: 'admin' },
  InviteDialog: { component: InviteDialog, props: { roles: ROLES }, field: 'invite-email', starts: '', written: 'new.member@example.com' },
}

/** The dialog closed, with the plugins of the app, signed in to the demo company. Its open follows v-model:open. */
function mountDialog(dialog: DialogCase): VueWrapper {
  const pinia = createPinia()

  useSessionStore(pinia).selectCompany('company-demo')

  const wrapper: VueWrapper = mount(dialog.component, {
    attachTo: document.body,
    props: { ...dialog.props, open: false, 'onUpdate:open': (open: boolean) => wrapper.setProps({ open }) },
    global: { plugins: [pinia, i18n, [VueQueryPlugin, { queryClient }]] },
  })

  return wrapper
}

/** The select of this id, if the field is one. */
function select(wrapper: VueWrapper, id: string) {
  return wrapper.findAllComponents(SelectInput).find((candidate) => candidate.props('id') === id)
}

/** What the field holds: the text of an input, or the value of a select. */
function valueOf(wrapper: VueWrapper, id: string): unknown {
  const choice = select(wrapper, id)

  if (choice) {
    return choice.props('modelValue')
  }

  const field = document.body.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`)

  if (!field) {
    throw new Error(`There is no field ${id}`)
  }

  return field.value
}

async function write(wrapper: VueWrapper, id: string, value: string): Promise<void> {
  const choice = select(wrapper, id)

  if (choice) {
    choice.vm.$emit('update:modelValue', value)
  } else {
    await new DOMWrapper(document.body).get(`#${id}`).setValue(value)
  }

  await flushPromises()
}

/** Closes the dialog with its Cancel button. */
async function cancel(): Promise<void> {
  const content = document.body.querySelector('[data-slot="dialog-content"]')
  const button = [...(content?.querySelectorAll('button') ?? [])].find((candidate) => candidate.textContent?.trim() === 'Cancel')

  if (!button) {
    throw new Error('There is no Cancel button')
  }

  await new DOMWrapper(button).trigger('click')
  await flushPromises()
}

// A limit, kept as it is: a dialog with a form starts again each time it opens, empty or with the record it changes,
// and closing it asks nothing. What was written in it and not sent is gone.
describe('The dialogs with a form', () => {
  it.each(Object.entries(DIALOGS))('%s starts again when it opens again, and closing it asks nothing', async (_, dialog) => {
    const wrapper = mountDialog(dialog)

    await wrapper.setProps({ open: true })
    await flushPromises()

    expect(valueOf(wrapper, dialog.field), 'the field, as the dialog opens').toBe(dialog.starts)

    await write(wrapper, dialog.field, dialog.written)

    expect(valueOf(wrapper, dialog.field), 'the field, written').toBe(dialog.written)

    await cancel()

    expect(wrapper.emitted('update:open')?.at(-1), 'the dialog, once Cancel is clicked').toEqual([false])
    expect(useConfirmState().state.open, 'the "Leave without saving?" question').toBe(false)

    await wrapper.setProps({ open: true })
    await flushPromises()

    expect(valueOf(wrapper, dialog.field), 'the field, as the dialog opens again').toBe(dialog.starts)
  })
})
