import type { Me } from '@/api/types'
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
import ProfilePage from '@/pages/ProfilePage.vue'

// The API of the page, faked: the signed-in user as the API has them now, and the two saves, which answer at once unless
// a test holds them back.
const fake = vi.hoisted(() => {
  const me = { id: 'user-demo', name: 'Demo User', email: 'demo@example.com', companies: [] } as unknown as Me
  const stored = { me }
  let late = Promise.resolve()

  return {
    me,
    /** The signed-in user as the API has them now. */
    stored,
    /** Holds back the next save until the returned function is called. */
    hold(): () => void {
      let release!: () => void
      late = new Promise<void>((resolve) => {
        release = resolve
      })

      return release
    },
    reset(): void {
      late = Promise.resolve()
      stored.me = me
    },
    updateProfile: vi.fn((input: { name: string }) => late.then(() => ({ ...me, name: input.name }))),
    changePassword: vi.fn(() => late),
  }
})

vi.mock('@/api/auth', () => ({
  authApi: { me: () => Promise.resolve(fake.stored.me), updateProfile: fake.updateProfile, changePassword: fake.changePassword },
}))

enableAutoUnmount(afterEach)

afterEach(() => {
  queryClient.clear()
  fake.reset()
  useConfirmState().settle(false)
})

/** The profile page at its route, with the plugins of the app and the user signed in. */
async function openProfile(): Promise<{ wrapper: VueWrapper; router: Router }> {
  const Elsewhere = defineComponent({ render: () => null })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/profile', component: ProfilePage },
      { path: '/elsewhere', component: Elsewhere },
    ],
  })

  queryClient.setQueryData(queryKeys.me, fake.me)
  await router.push('/profile')

  const wrapper = mount(RouterView, { global: { plugins: [router, createPinia(), i18n, [VueQueryPlugin, { queryClient }]] } })
  await flushPromises()

  return { wrapper, router }
}

/** Leaves the page: true when it asks "Leave without saving?" first. The question stays open. */
async function asksToLeave(router: Router): Promise<boolean> {
  void router.push('/elsewhere')
  await flushPromises()

  return useConfirmState().state.open
}

function disabled(wrapper: VueWrapper, id: string): boolean {
  return wrapper.get<HTMLInputElement>(`#${id}`).element.disabled
}

/** The page's form that holds this field. */
function formOf(wrapper: VueWrapper, id: string) {
  const form = wrapper.findAll('form').find((candidate) => candidate.find(`#${id}`).exists())

  if (!form) {
    throw new Error(`There is no form with ${id}`)
  }

  return form
}

/** Submits the page's form that holds this field. */
async function submit(wrapper: VueWrapper, id: string): Promise<void> {
  await formOf(wrapper, id).trigger('submit')
  await flushPromises()
}

/** Whether the Save button of the form that holds this field is off. */
function saveDisabled(wrapper: VueWrapper, id: string): boolean {
  return formOf(wrapper, id).get<HTMLButtonElement>('button[type="submit"]').element.disabled
}

// The page has two forms, the name and the password, under one unsaved changes warning. Saving one of them takes
// that one as saved, and what is written in the other still counts as a change. While a form is saved, its fields
// take no typing.
describe('ProfilePage unsaved changes', () => {
  it('keeps a password being typed as a change once the name is saved', async () => {
    const { wrapper, router } = await openProfile()

    await wrapper.get('#profile-name').setValue('Demo Owner')
    await wrapper.get('#profile-current-password').setValue('old one')

    const release = fake.hold()
    await submit(wrapper, 'profile-name')

    expect.soft(disabled(wrapper, 'profile-name'), 'the name, while it is saved').toBe(true)

    release()
    await flushPromises()

    expect(fake.updateProfile).toHaveBeenCalledWith({ name: 'Demo Owner' })
    expect(await asksToLeave(router), 'the "Leave without saving?" question').toBe(true)
  })

  it('keeps a new name being typed as a change once the password is changed', async () => {
    const { wrapper, router } = await openProfile()

    await wrapper.get('#profile-name').setValue('Demo Owner')
    await wrapper.get('#profile-current-password').setValue('old one')
    await wrapper.get('#profile-new-password').setValue('new one')
    await wrapper.get('#profile-confirm-password').setValue('new one')

    const release = fake.hold()
    await submit(wrapper, 'profile-new-password')

    for (const id of ['profile-current-password', 'profile-new-password', 'profile-confirm-password']) {
      expect.soft(disabled(wrapper, id), `${id}, while the password is changed`).toBe(true)
    }

    release()
    await flushPromises()

    expect(fake.changePassword).toHaveBeenCalledTimes(1)
    expect(wrapper.get<HTMLInputElement>('#profile-new-password').element.value).toBe('')
    expect(await asksToLeave(router), 'the "Leave without saving?" question').toBe(true)
  })
})

// The page loads the signed-in user again, as after the network comes back, and the name changed elsewhere meanwhile. A
// new name never replaces one being written: it waits, and fills the field once the page holds nothing unsent.
describe('ProfilePage when the user loads again', () => {
  it('keeps the name being written when the user comes back with another name, and takes it once nothing written is unsent', async () => {
    const { wrapper, router } = await openProfile()

    await wrapper.get('#profile-name').setValue('Demo Owner')
    fake.stored.me = { ...fake.me, name: 'Demo Administrator' }
    await queryClient.invalidateQueries({ queryKey: queryKeys.me })
    await flushPromises()

    expect(wrapper.get<HTMLInputElement>('#profile-name').element.value).toBe('Demo Owner')
    expect(await asksToLeave(router), 'the "Leave without saving?" question').toBe(true)
    useConfirmState().settle(false)
    await flushPromises()

    // Written back as it was, the name leaves nothing unsent: the field takes the name as it is now.
    await wrapper.get('#profile-name').setValue('Demo User')
    await flushPromises()

    expect(wrapper.get<HTMLInputElement>('#profile-name').element.value).toBe('Demo Administrator')
    expect(await asksToLeave(router), 'the "Leave without saving?" question').toBe(false)
  })

  // The name's Save compares the field with the name the page took last, not with the one that waits: a save never
  // sends a name the user did not write, which would put the old name back.
  it("keeps the name's Save off while a name changed elsewhere waits, and turns it on once another name is written", async () => {
    const { wrapper } = await openProfile()

    await wrapper.get('#profile-current-password').setValue('old one')
    fake.stored.me = { ...fake.me, name: 'Demo Administrator' }
    await queryClient.invalidateQueries({ queryKey: queryKeys.me })
    await flushPromises()

    expect(wrapper.get<HTMLInputElement>('#profile-name').element.value, 'the name, while the password is unsent').toBe('Demo User')
    expect(saveDisabled(wrapper, 'profile-name'), "the name's Save, with the name as the page took it").toBe(true)

    await submit(wrapper, 'profile-name')

    expect(fake.updateProfile, 'a save of the name as the page took it').not.toHaveBeenCalled()

    await wrapper.get('#profile-name').setValue('Demo Owner')

    expect(saveDisabled(wrapper, 'profile-name'), "the name's Save, with another name written").toBe(false)

    await submit(wrapper, 'profile-name')

    expect(fake.updateProfile).toHaveBeenCalledWith({ name: 'Demo Owner' })
  })

  it('takes a name changed elsewhere once the password being typed is changed', async () => {
    const { wrapper, router } = await openProfile()

    await wrapper.get('#profile-current-password').setValue('old one')
    await wrapper.get('#profile-new-password').setValue('new one')
    await wrapper.get('#profile-confirm-password').setValue('new one')
    fake.stored.me = { ...fake.me, name: 'Demo Administrator' }
    await queryClient.invalidateQueries({ queryKey: queryKeys.me })
    await flushPromises()

    expect(wrapper.get<HTMLInputElement>('#profile-name').element.value, 'the name, while the password is unsent').toBe('Demo User')

    await submit(wrapper, 'profile-new-password')

    expect(fake.changePassword).toHaveBeenCalledTimes(1)
    expect(wrapper.get<HTMLInputElement>('#profile-name').element.value).toBe('Demo Administrator')
    expect(await asksToLeave(router), 'the "Leave without saving?" question').toBe(false)
  })
})
