import type { Me } from '@/api/types'
import type { VueWrapper } from '@vue/test-utils'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { i18n } from '@/i18n'
import { queryClient, queryKeys } from '@/lib/query'
import TeamPage from '@/pages/TeamPage.vue'
import { useSessionStore } from '@/stores/session'

// The API of the page, faked: the owner of the demo company, who may manage its team, as the API has the user now, with
// no other member and no invitation.
const fake = vi.hoisted(() => {
  const me = {
    id: 'user-demo',
    name: 'Demo User',
    email: 'demo@example.com',
    companies: [{ id: 'company-demo', name: 'Demo Comercial SAS', role: 'owner', permissions: ['manage-team'] }],
  } as unknown as Me

  return { me, answers: { me } }
})

vi.mock('@/api/auth', () => ({
  authApi: { me: () => Promise.resolve(fake.answers.me) },
}))

vi.mock('@/api/team', () => ({
  teamApi: { members: () => Promise.resolve([]), invitations: () => Promise.resolve([]) },
}))

enableAutoUnmount(afterEach)

afterEach(() => {
  queryClient.clear()
  fake.answers.me = fake.me
})

/** The team page at its route, with the plugins of the app, signed in to the demo company; its two dialogs are stubs. */
async function openTeam(): Promise<VueWrapper> {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/settings/team', component: TeamPage }] })
  const pinia = createPinia()

  useSessionStore(pinia).selectCompany('company-demo')
  queryClient.setQueryData(queryKeys.me, fake.me)
  await router.push('/settings/team')

  const wrapper = mount(RouterView, {
    global: { plugins: [router, pinia, i18n, [VueQueryPlugin, { queryClient }]], stubs: { InviteDialog: true, ChangeRoleDialog: true } },
  })
  await flushPromises()

  return wrapper
}

// The dialogs of the team page, an invitation and a member's role, belong to the part of the page for those who may
// manage the team. A limit, kept as it is: when the signed-in user loads again without that permission, the page says
// so in place of that part, and a dialog goes with it, open or not, with what was written in it.
describe('TeamPage when the user loads again without the permission to manage the team', () => {
  it('takes its dialogs away with the rest of the page', async () => {
    const wrapper = await openTeam()

    expect(wrapper.findComponent({ name: 'InviteDialog' }).exists(), 'the invitation dialog').toBe(true)
    expect(wrapper.findComponent({ name: 'ChangeRoleDialog' }).exists(), "the member's role dialog").toBe(true)

    fake.answers.me = { ...fake.me, companies: [{ id: 'company-demo', name: 'Demo Comercial SAS', role: 'member', permissions: [] }] } as unknown as Me
    await queryClient.invalidateQueries({ queryKey: queryKeys.me })
    await flushPromises()

    expect(wrapper.findComponent({ name: 'InviteDialog' }).exists(), 'the invitation dialog').toBe(false)
    expect(wrapper.findComponent({ name: 'ChangeRoleDialog' }).exists(), "the member's role dialog").toBe(false)
    expect(wrapper.text()).toContain(i18n.global.t('team.onlyManagers'))
  })
})
