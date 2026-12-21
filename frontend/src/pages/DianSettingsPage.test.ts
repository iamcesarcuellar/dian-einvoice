import type { DianSettings, Me } from '@/api/types'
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
import { invalidateTenant, queryClient, queryKeys } from '@/lib/query'
import DianSettingsPage from '@/pages/DianSettingsPage.vue'
import { useSessionStore } from '@/stores/session'

// The API of the page, faked: an owner of the demo company, and its DIAN settings as the API has them now, with
// synthetic IDs.
const fake = vi.hoisted(() => {
  const settings: DianSettings = {
    environment: 2,
    environment_name: 'Habilitación',
    software_id: 'synthetic-software',
    software_pin_set: true,
    test_set_id: 'synthetic-test-set',
    updated_at: '2026-11-01T00:00:00Z',
  }
  const me = {
    id: 'user-demo',
    name: 'Demo User',
    email: 'demo@example.com',
    companies: [{ id: 'company-demo', name: 'Demo Comercial SAS', permissions: ['manage-settings'] }],
  } as unknown as Me
  const stored = { settings, me }

  return {
    settings,
    me,
    /** The DIAN settings and the signed-in user as the API has them now. */
    stored,
    get: vi.fn(() => Promise.resolve(stored.settings)),
  }
})

vi.mock('@/api/auth', () => ({
  authApi: { me: () => Promise.resolve(fake.stored.me) },
}))

vi.mock('@/api/dian', () => ({
  dianSettingsApi: { get: fake.get, update: vi.fn() },
}))

enableAutoUnmount(afterEach)

afterEach(() => {
  queryClient.clear()
  fake.stored.settings = fake.settings
  fake.stored.me = fake.me
  useConfirmState().settle(false)
})

/** The DIAN settings at their route, with the plugins of the app, signed in to the demo company; the cards below the form stay out. */
async function openSettings(): Promise<{ wrapper: VueWrapper; router: Router }> {
  const Elsewhere = defineComponent({ render: () => null })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/settings/dian', component: DianSettingsPage },
      { path: '/elsewhere', component: Elsewhere },
    ],
  })
  const pinia = createPinia()

  useSessionStore(pinia).selectCompany('company-demo')
  queryClient.setQueryData(queryKeys.me, fake.me)
  await router.push('/settings/dian')

  const wrapper = mount(RouterView, {
    global: {
      plugins: [router, pinia, i18n, [VueQueryPlugin, { queryClient }]],
      stubs: { SigningCertificateCard: true, SimulatorCard: true, LocalMailboxCard: true },
    },
  })
  await flushPromises()

  return { wrapper, router }
}

/** Leaves the page: true when it asks "Leave without saving?" first. The question stays open. */
async function asksToLeave(router: Router): Promise<boolean> {
  void router.push('/elsewhere')
  await flushPromises()

  return useConfirmState().state.open
}

function value(wrapper: VueWrapper, id: string): string {
  return wrapper.get<HTMLInputElement>(`#${id}`).element.value
}

// The page loads its settings again, as after the network comes back, and someone changed them meanwhile. New data
// never replaces text that was not sent: it waits, and fills the form once the form holds nothing unsent.
describe('DianSettingsPage when its settings load again', () => {
  it('keeps what was written when the settings come back changed, and takes the change once nothing written is unsent', async () => {
    const { wrapper, router } = await openSettings()

    await wrapper.get('#dian-software-id').setValue('synthetic-software-2')
    fake.stored.settings = { ...fake.settings, test_set_id: 'synthetic-test-set-2' }
    await invalidateTenant('dian-settings')
    await flushPromises()

    expect(fake.get).toHaveBeenCalledTimes(2)
    expect(value(wrapper, 'dian-software-id')).toBe('synthetic-software-2')
    expect(value(wrapper, 'dian-test-set'), 'the test set ID, while the software ID is unsent').toBe('synthetic-test-set')
    expect(await asksToLeave(router), 'the "Leave without saving?" question').toBe(true)
    useConfirmState().settle(false)
    await flushPromises()

    // Written back as it was, the software ID leaves nothing unsent: the form takes the settings as they are now.
    await wrapper.get('#dian-software-id').setValue('synthetic-software')
    await flushPromises()

    expect(value(wrapper, 'dian-test-set')).toBe('synthetic-test-set-2')
    expect(await asksToLeave(router), 'the "Leave without saving?" question').toBe(false)
  })

  // A limit, kept as it is: once the user may no longer manage the settings, as when the signed-in user loads again
  // with another role, the page says so in place of the form and of the cards below it, with their dialogs. Nothing
  // written counts as unsent: leaving asks nothing.
  it('hides the form and its cards when the user comes back without the permission, and leaving asks nothing', async () => {
    const { wrapper, router } = await openSettings()
    const cards = ['SigningCertificateCard', 'SimulatorCard']

    for (const card of cards) {
      expect(wrapper.findComponent({ name: card }).exists(), card).toBe(true)
    }

    await wrapper.get('#dian-software-id').setValue('synthetic-software-2')
    fake.stored.me = { ...fake.me, companies: [{ id: 'company-demo', name: 'Demo Comercial SAS', permissions: [] }] } as unknown as Me
    await queryClient.invalidateQueries({ queryKey: queryKeys.me })
    await flushPromises()

    expect(wrapper.find('#dian-software-id').exists(), 'the form').toBe(false)
    for (const card of cards) {
      expect(wrapper.findComponent({ name: card }).exists(), card).toBe(false)
    }
    expect(wrapper.text()).toContain('Only owners and admins can view and change the DIAN settings.')
    expect(await asksToLeave(router), 'the "Leave without saving?" question').toBe(false)
  })
})
