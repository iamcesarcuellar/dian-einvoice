import type { Contact, OpenInvoice, OpenInvoices, Payment, Reference } from '@/api/types'
import type { VueWrapper } from '@vue/test-utils'
import type { Router } from 'vue-router'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import PaymentEditor from '@/components/payment/PaymentEditor.vue'
import { useConfirmState } from '@/composables/useConfirm'
import { i18n } from '@/i18n'
import { formatMoney } from '@/lib/format'
import { queryClient } from '@/lib/query'

// The API of the editor, faked: a customer with one open invoice, and the payment's recording, which answers at once
// unless a test holds it back.
const fake = vi.hoisted(() => {
  const customer = { id: 'contact-synthetic', legal_name: 'Synthetic Customer SAS', identification_number: '900123456' } as unknown as Contact
  const invoice = {
    id: 'invoice-open',
    number: 'SETP990000044',
    contact_id: 'contact-synthetic',
    issue_date: '2026-11-02',
    due_date: '2026-12-02',
    balance: '1190.00',
    overdue: false,
  } as unknown as OpenInvoice
  const open: OpenInvoices = { data: [invoice], meta: { contact_id: 'contact-synthetic', total: '1190.00', credits: [] } }
  const reference = {
    payment_means: [
      { code: '47', name: 'Bank transfer' },
      { code: '10', name: 'Cash' },
    ],
  } as unknown as Reference
  let late = Promise.resolve()

  return {
    customer,
    open,
    reference,
    /** Holds back the next recording until the returned function is called. */
    hold(): () => void {
      let release!: () => void
      late = new Promise<void>((resolve) => {
        release = resolve
      })

      return release
    },
    reset(): void {
      late = Promise.resolve()
    },
    create: vi.fn(() => late.then(() => ({ id: 'payment-recorded', full_number: 'RC990000001', amount: '1190.00' }) as unknown as Payment)),
  }
})

vi.mock('@/api/resources', () => ({
  contactsApi: { list: () => Promise.resolve({ data: [fake.customer] }), get: () => Promise.resolve(fake.customer) },
  paymentsApi: { openInvoices: () => Promise.resolve(fake.open), create: fake.create },
}))

vi.mock('@/api/reference', () => ({
  referenceApi: { get: () => Promise.resolve(fake.reference) },
}))

enableAutoUnmount(afterEach)

afterEach(() => {
  queryClient.clear()
  fake.reset()
  useConfirmState().settle(false)
})

/** The editor at the address of a new payment, with the plugins of the app. */
async function openEditor(path: string): Promise<{ wrapper: VueWrapper; router: Router }> {
  const Elsewhere = defineComponent({ render: () => null })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/payments/new', name: 'payment-new', component: PaymentEditor },
      { path: '/payments/:id', name: 'payment', component: Elsewhere },
      { path: '/payments', name: 'payments', component: Elsewhere },
      { path: '/invoices/:id', name: 'invoice', component: Elsewhere },
      { path: '/elsewhere', component: Elsewhere },
    ],
  })

  await router.push(path)

  const wrapper = mount(RouterView, { global: { plugins: [router, createPinia(), i18n, [VueQueryPlugin, { queryClient }]] } })
  // The customer of the link, then its open invoices.
  await flushPromises()
  await flushPromises()

  return { wrapper, router }
}

/** Leaves the editor: true when it asks "Leave without saving?" first. The question stays open. */
async function asksToLeave(router: Router): Promise<boolean> {
  void router.push('/elsewhere')
  await flushPromises()

  return useConfirmState().state.open
}

function disabled(wrapper: VueWrapper, id: string): boolean {
  return wrapper.get<HTMLInputElement>(`#${id}`).element.disabled
}

// Whatever the user writes or picks counts as a change, the date and the means included. A recorded payment opens on
// its own page, so while it is recorded the form takes no typing.
describe('PaymentEditor unsaved changes', () => {
  it('counts a new date alone as a change', async () => {
    const { wrapper, router } = await openEditor('/payments/new')

    await wrapper.get('#payment-date').setValue('2026-11-18')

    expect(await asksToLeave(router), 'the "Leave without saving?" question').toBe(true)
  })

  it('takes no typing while a payment is recorded, then opens it without asking', async () => {
    const { wrapper, router } = await openEditor('/payments/new?contact=contact-synthetic&invoice=invoice-open')
    const label = i18n.global.t('payments.editor.record', { amount: formatMoney('1190.00') })
    const record = wrapper.findAll('button').find((button) => button.text() === label)

    if (!record) {
      throw new Error(`There is no "${label}" button`)
    }

    await wrapper.get('#payment-reference').setValue('Transfer 4471')

    const release = fake.hold()
    await record.trigger('click')
    await flushPromises()

    for (const id of ['payment-date', 'payment-reference', 'payment-notes', 'apply-invoice-open']) {
      expect.soft(disabled(wrapper, id), `${id}, while the payment is recorded`).toBe(true)
    }

    release()
    await flushPromises()

    expect(fake.create).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.path).toBe('/payments/payment-recorded')
    expect(useConfirmState().state.open, 'the "Leave without saving?" question').toBe(false)
  })
})
