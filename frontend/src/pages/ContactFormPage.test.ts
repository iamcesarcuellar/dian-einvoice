import type { Contact, Me, Reference } from '@/api/types'
import type { VueWrapper } from '@vue/test-utils'
import type { Router } from 'vue-router'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { useConfirmState } from '@/composables/useConfirm'
import { i18n } from '@/i18n'
import { queryClient, queryKeys } from '@/lib/query'
import ContactFormPage from '@/pages/ContactFormPage.vue'
import { useSessionStore } from '@/stores/session'

// The API of the page, faked: a user who may manage the catalog, and the save, which answers at once unless a test
// holds it back.
const fake = vi.hoisted(() => {
  const me = {
    id: 'user-demo',
    name: 'Demo User',
    email: 'demo@example.com',
    companies: [{ id: 'company-demo', name: 'Demo Comercial SAS', permissions: ['manage-catalog'] }],
  } as unknown as Me
  const reference = { identification_types: [], organization_types: [], tax_schemes: [], fiscal_responsibilities: [], departments: [] } as unknown as Reference
  let late = Promise.resolve()

  return {
    me,
    reference,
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
    },
    create: vi.fn(() => late.then(() => ({ id: 'contact-saved', legal_name: 'Synthetic Customer SAS' }) as unknown as Contact)),
  }
})

vi.mock('@/api/auth', () => ({
  authApi: { me: () => Promise.resolve(fake.me) },
}))

vi.mock('@/api/resources', () => ({
  contactsApi: { get: vi.fn(), create: fake.create, update: vi.fn() },
}))

vi.mock('@/api/reference', () => ({
  referenceApi: { get: () => Promise.resolve(fake.reference), municipalities: () => Promise.resolve({ data: [] }) },
}))

enableAutoUnmount(afterEach)

afterEach(() => {
  queryClient.clear()
  fake.reset()
  useConfirmState().settle(false)
})

/** The form of a new contact, with the plugins of the app, signed in to the demo company. */
async function openNewContact(): Promise<{ wrapper: VueWrapper; router: Router }> {
  const Elsewhere = defineComponent({ render: () => null })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/contacts/new', name: 'contact-new', component: ContactFormPage },
      { path: '/contacts', name: 'contacts', component: Elsewhere },
    ],
  })

  // The company is chosen before the page opens: choosing another one later takes the page back to the list.
  const pinia = createPinia()
  setActivePinia(pinia)
  useSessionStore().selectCompany('company-demo')
  queryClient.setQueryData(queryKeys.me, fake.me)
  await router.push('/contacts/new')

  const wrapper = mount(RouterView, { global: { plugins: [router, pinia, i18n, [VueQueryPlugin, { queryClient }]] } })
  await flushPromises()

  return { wrapper, router }
}

function disabled(wrapper: VueWrapper, id: string): boolean {
  return wrapper.get<HTMLInputElement>(`#${id}`).element.disabled
}

// A saved contact goes back to the list, so while it is saved the form takes no typing.
describe('ContactFormPage unsaved changes', () => {
  it('takes no typing while a new contact is saved, then goes back to the list without asking', async () => {
    const { wrapper, router } = await openNewContact()

    await wrapper.get('#contact-identification-number').setValue('900123456')
    await wrapper.get('#contact-legal-name').setValue('Synthetic Customer SAS')

    const release = fake.hold()
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    for (const id of ['contact-identification-number', 'contact-legal-name', 'contact-trade-name', 'contact-email', 'contact-address']) {
      expect.soft(disabled(wrapper, id), `${id}, while the contact is saved`).toBe(true)
    }

    release()
    await flushPromises()

    expect(fake.create).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.path).toBe('/contacts')
    expect(useConfirmState().state.open, 'the "Leave without saving?" question').toBe(false)
  })
})
