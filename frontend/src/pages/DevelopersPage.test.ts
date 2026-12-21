import type { Me } from '@/api/types'
import type { VueWrapper } from '@vue/test-utils'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { i18n } from '@/i18n'
import { queryClient, queryKeys } from '@/lib/query'
import DevelopersPage from '@/pages/DevelopersPage.vue'
import { useSessionStore } from '@/stores/session'

// The API of the page, faked: the owner of the demo company, who may manage its settings, as the API has the user now,
// and the local webhook receiver, which the page asks for its address.
const fake = vi.hoisted(() => {
  const me = {
    id: 'user-demo',
    name: 'Demo User',
    email: 'demo@example.com',
    companies: [{ id: 'company-demo', name: 'Demo Comercial SAS', role: 'owner', permissions: ['manage-settings'] }],
  } as unknown as Me

  return { me, answers: { me } }
})

vi.mock('@/api/auth', () => ({
  authApi: { me: () => Promise.resolve(fake.answers.me) },
}))

vi.mock('@/api/developers', () => ({
  webhookReceiverApi: { get: () => Promise.resolve({ url: 'http://simulator:8602/webhooks/receiver', received: [] }) },
}))

enableAutoUnmount(afterEach)

afterEach(() => {
  queryClient.clear()
  fake.answers.me = fake.me
})

/** The cards of the page, each a stub here. */
const CARDS = ['ApiKeysCard', 'WebhooksCard', 'QuickStartCard', 'LocalReceiverCard']

/** The Developers page at its route, with the plugins of the app, signed in to the demo company. */
async function openDevelopers(): Promise<VueWrapper> {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/developers', component: DevelopersPage }] })
  const pinia = createPinia()

  useSessionStore(pinia).selectCompany('company-demo')
  queryClient.setQueryData(queryKeys.me, fake.me)
  await router.push('/developers')

  const wrapper = mount(RouterView, {
    global: { plugins: [router, pinia, i18n, [VueQueryPlugin, { queryClient }]], stubs: Object.fromEntries(CARDS.map((card) => [card, true])) },
  })
  await flushPromises()

  return wrapper
}

// The cards of the Developers page hold its dialogs, an API key and a webhook subscription, and the local webhook
// receiver's form. A limit, kept as it is: when the signed-in user loads again without the permission to manage the
// settings, the page says so in place of the cards, and each card goes with what was written or chosen in it.
describe('DevelopersPage when the user loads again without the permission to manage the settings', () => {
  it('takes its cards away, with their dialogs and forms', async () => {
    const wrapper = await openDevelopers()

    for (const card of CARDS) {
      expect(wrapper.findComponent({ name: card }).exists(), card).toBe(true)
    }

    fake.answers.me = { ...fake.me, companies: [{ id: 'company-demo', name: 'Demo Comercial SAS', role: 'member', permissions: [] }] } as unknown as Me
    await queryClient.invalidateQueries({ queryKey: queryKeys.me })
    await flushPromises()

    for (const card of CARDS) {
      expect(wrapper.findComponent({ name: card }).exists(), card).toBe(false)
    }
    expect(wrapper.text()).toContain(i18n.global.t('developers.restricted'))
  })
})
