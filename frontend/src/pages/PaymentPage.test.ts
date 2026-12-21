import type { Contact, Me, OpenInvoices, Reference } from '@/api/types'
import type { VueWrapper } from '@vue/test-utils'
import type { Router } from 'vue-router'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { useConfirmState } from '@/composables/useConfirm'
import { i18n } from '@/i18n'
import { queryClient, queryKeys } from '@/lib/query'
import PaymentPage from '@/pages/PaymentPage.vue'
import { useSessionStore } from '@/stores/session'

// The API of the page, faked: a user who may record payments, as the API has the user now, and the options of the
// payment editor.
const fake = vi.hoisted(() => {
  const customer = { id: 'contact-synthetic', legal_name: 'Synthetic Customer SAS', identification_number: '900123456' } as unknown as Contact
  const open = { data: [], meta: { contact_id: 'contact-synthetic', total: '0.00', credits: [] } } as unknown as OpenInvoices
  const reference = { payment_means: [{ code: '47', name: 'Bank transfer' }] } as unknown as Reference
  const me = {
    id: 'user-demo',
    name: 'Demo User',
    email: 'demo@example.com',
    companies: [{ id: 'company-demo', name: 'Demo Comercial SAS', permissions: ['record-payments'] }],
  } as unknown as Me

  return { customer, open, reference, me, answers: { me } }
})

vi.mock('@/api/auth', () => ({
  authApi: { me: () => Promise.resolve(fake.answers.me) },
}))

vi.mock('@/api/resources', () => ({
  contactsApi: { list: () => Promise.resolve({ data: [fake.customer] }), get: () => Promise.resolve(fake.customer) },
  paymentsApi: { openInvoices: () => Promise.resolve(fake.open), create: vi.fn(), get: vi.fn() },
}))

vi.mock('@/api/reference', () => ({
  referenceApi: { get: () => Promise.resolve(fake.reference) },
}))

enableAutoUnmount(afterEach)

afterEach(() => {
  queryClient.clear()
  fake.answers.me = fake.me
  useConfirmState().settle(false)
})

/** The page of a new payment, with the plugins of the app, signed in to the demo company. */
async function openNewPayment(): Promise<{ wrapper: VueWrapper; router: Router }> {
  const Elsewhere = defineComponent({ render: () => null })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/payments', name: 'payments', component: Elsewhere },
      { path: '/payments/new', name: 'payment-new', component: PaymentPage },
      { path: '/payments/:id', name: 'payment', component: Elsewhere },
      { path: '/invoices/:id', name: 'invoice', component: Elsewhere },
    ],
  })
  const pinia = createPinia()

  useSessionStore(pinia).selectCompany('company-demo')
  queryClient.setQueryData(queryKeys.me, fake.me)
  await router.push('/payments/new')

  const wrapper = mount(RouterView, { global: { plugins: [router, pinia, i18n, [VueQueryPlugin, { queryClient }]] } })
  await flushPromises()

  return { wrapper, router }
}

// A new payment opens in the editor for a user who may record payments. A limit, kept as it is: when the signed-in user
// loads again without that permission, the page says so in place of the editor. What was written in the editor goes
// with it, and leaving asks nothing.
describe('PaymentPage when the user loads again without the permission to record payments', () => {
  it('shows a notice in place of the editor of a new payment and what was written in it', async () => {
    const { wrapper, router } = await openNewPayment()

    await wrapper.get('#payment-date').setValue('2026-11-18')
    fake.answers.me = { ...fake.me, companies: [{ id: 'company-demo', name: 'Demo Comercial SAS', permissions: [] }] } as unknown as Me
    await queryClient.invalidateQueries({ queryKey: queryKeys.me })
    await flushPromises()

    expect(wrapper.find('#payment-date').exists(), 'the editor').toBe(false)
    expect(wrapper.text()).toContain(i18n.global.t('payments.editor.readOnly'))

    void router.push('/payments')
    await flushPromises()

    expect(useConfirmState().state.open, 'the "Leave without saving?" question').toBe(false)
  })
})
