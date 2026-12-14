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
import { invalidateTenant, queryClient, queryKeys } from '@/lib/query'
import ContactFormPage from '@/pages/ContactFormPage.vue'
import { useSessionStore } from '@/stores/session'

// The API of the page, faked: a user who may manage the catalog, a saved contact as the API has it now, another one, a
// third that never finishes loading, and the save, which answers at once unless a test holds it back.
const fake = vi.hoisted(() => {
  const medellin = { code: '05001', name: 'Medellín', department_code: '05' }
  const bello = { code: '05088', name: 'Bello', department_code: '05' }
  const me = {
    id: 'user-demo',
    name: 'Demo User',
    email: 'demo@example.com',
    companies: [{ id: 'company-demo', name: 'Demo Comercial SAS', permissions: ['manage-catalog'] }],
  } as unknown as Me
  const reference = { identification_types: [], organization_types: [], tax_schemes: [], fiscal_responsibilities: [], departments: [] } as unknown as Reference
  const contact = {
    id: 'contact-synthetic',
    organization_type: '1',
    identification_type: '31',
    identification_number: '900123456',
    check_digit: 8,
    legal_name: 'Synthetic Customer SAS',
    trade_name: null,
    tax_scheme: '01',
    fiscal_responsibilities: ['R-99-PN'],
    email: 'billing@synthetic-customer.example',
    phone: null,
    address: 'Carrera 43A # 1-50',
    country_code: 'CO',
    municipality_code: medellin.code,
    municipality: medellin,
    postal_code: null,
    is_active: true,
    is_system: false,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
  } as Contact
  const other = {
    ...contact,
    id: 'contact-other',
    identification_number: '900654321',
    check_digit: 1,
    legal_name: 'Synthetic Supplier SAS',
    email: 'billing@synthetic-supplier.example',
  } as Contact
  const stored = { contact }
  let late = Promise.resolve()

  return {
    me,
    reference,
    bello,
    contact,
    other,
    /** The contact as the API has it now. */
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
      stored.contact = contact
    },
    get: vi.fn((id: string) => (id === 'contact-loading' ? new Promise<Contact>(() => undefined) : Promise.resolve(id === other.id ? other : stored.contact))),
    create: vi.fn(() => late.then(() => ({ id: 'contact-saved', legal_name: 'Synthetic Customer SAS' }) as unknown as Contact)),
  }
})

vi.mock('@/api/auth', () => ({
  authApi: { me: () => Promise.resolve(fake.me) },
}))

vi.mock('@/api/resources', () => ({
  contactsApi: { get: fake.get, create: fake.create, update: vi.fn() },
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
function openNewContact(): Promise<{ wrapper: VueWrapper; router: Router }> {
  return openPage('/contacts/new')
}

/** The contact form at this address, with the plugins of the app, signed in to the demo company. */
async function openPage(path: string): Promise<{ wrapper: VueWrapper; router: Router }> {
  const Elsewhere = defineComponent({ render: () => null })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/contacts/new', name: 'contact-new', component: ContactFormPage },
      { path: '/contacts/:id', name: 'contact-edit', component: ContactFormPage },
      { path: '/contacts', name: 'contacts', component: Elsewhere },
    ],
  })

  // The company is chosen before the page opens: choosing another one later takes the page back to the list.
  const pinia = createPinia()
  setActivePinia(pinia)
  useSessionStore().selectCompany('company-demo')
  queryClient.setQueryData(queryKeys.me, fake.me)
  await router.push(path)

  const wrapper = mount(RouterView, { global: { plugins: [router, pinia, i18n, [VueQueryPlugin, { queryClient }]] } })
  await flushPromises()

  return { wrapper, router }
}

/** Leaves the page for the list: true when it asks "Leave without saving?" first. The question stays open. */
async function asksToLeave(router: Router): Promise<boolean> {
  void router.push('/contacts')
  await flushPromises()

  return useConfirmState().state.open
}

/** Answers the open question with Keep editing. */
async function stay(): Promise<void> {
  useConfirmState().settle(false)
  await flushPromises()
}

function disabled(wrapper: VueWrapper, id: string): boolean {
  return wrapper.get<HTMLInputElement>(`#${id}`).element.disabled
}

function value(wrapper: VueWrapper, id: string): string {
  return wrapper.get<HTMLInputElement>(`#${id}`).element.value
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

// The page loads its contact again, as after the network comes back, and someone changed it meanwhile. New data never
// replaces text that was not sent: it waits, and fills the form once the form holds nothing unsent.
describe('ContactFormPage when its contact loads again', () => {
  it('keeps what was written when the contact comes back changed, and takes the change once nothing written is unsent', async () => {
    const { wrapper, router } = await openPage('/contacts/contact-synthetic')

    await wrapper.get('#contact-legal-name').setValue('Synthetic Customer SAS, Medellín branch')
    fake.stored.contact = { ...fake.contact, email: 'accounts@synthetic-customer.example', municipality_code: fake.bello.code, municipality: fake.bello }
    await invalidateTenant('contacts')
    await flushPromises()

    expect(fake.get).toHaveBeenCalledTimes(2)
    expect(value(wrapper, 'contact-legal-name')).toBe('Synthetic Customer SAS, Medellín branch')
    expect(value(wrapper, 'contact-email'), 'the email, while the legal name is unsent').toBe('billing@synthetic-customer.example')
    expect(value(wrapper, 'contact-municipality'), 'the municipality the form sends, while the legal name is unsent').toBe('Medellín')
    expect(await asksToLeave(router), 'the "Leave without saving?" question').toBe(true)
    await stay()

    // Written back as it was, the legal name leaves nothing unsent: the form takes the contact as it is now.
    await wrapper.get('#contact-legal-name').setValue('Synthetic Customer SAS')
    await flushPromises()

    expect(value(wrapper, 'contact-email')).toBe('accounts@synthetic-customer.example')
    expect(value(wrapper, 'contact-municipality')).toBe('Bello')
    expect(await asksToLeave(router), 'the "Leave without saving?" question').toBe(false)
  })
})

// Another contact on the same page, as when the command palette opens it: the page stays and shows that contact, so a
// form with unsent text asks first.
describe('ContactFormPage when another contact opens', () => {
  it('asks first: keeping editing keeps the contact and what was written, and leaving shows the other contact', async () => {
    const { wrapper, router } = await openPage('/contacts/contact-synthetic')

    await wrapper.get('#contact-legal-name').setValue('Synthetic Customer SAS, Medellín branch')
    void router.push('/contacts/contact-other')
    await flushPromises()

    expect(useConfirmState().state.open, 'the "Leave without saving?" question').toBe(true)
    expect(router.currentRoute.value.path, 'the address, while it asks').toBe('/contacts/contact-synthetic')
    await stay()

    expect(router.currentRoute.value.path).toBe('/contacts/contact-synthetic')
    expect(value(wrapper, 'contact-legal-name')).toBe('Synthetic Customer SAS, Medellín branch')

    void router.push('/contacts/contact-other')
    await flushPromises()
    useConfirmState().settle(true)
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/contacts/contact-other')
    expect(value(wrapper, 'contact-legal-name')).toBe('Synthetic Supplier SAS')
    expect(value(wrapper, 'contact-email')).toBe('billing@synthetic-supplier.example')
    expect(await asksToLeave(router), 'the "Leave without saving?" question').toBe(false)
  })

  it('drops what was written once it leaves, so the first contact opened again shows as saved', async () => {
    const { wrapper, router } = await openPage('/contacts/contact-synthetic')

    await wrapper.get('#contact-legal-name').setValue('Synthetic Customer SAS, Medellín branch')
    void router.push('/contacts/contact-loading')
    await flushPromises()

    expect(useConfirmState().state.open, 'the "Leave without saving?" question').toBe(true)
    useConfirmState().settle(true)
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/contacts/contact-loading')

    // Back before the other contact is in: the first one comes from the cache, as it was saved.
    await router.push('/contacts/contact-synthetic')
    await flushPromises()

    expect(value(wrapper, 'contact-legal-name')).toBe('Synthetic Customer SAS')
    expect(await asksToLeave(router), 'the "Leave without saving?" question').toBe(false)
  })
})
