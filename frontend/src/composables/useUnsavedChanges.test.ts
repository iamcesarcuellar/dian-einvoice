import type { Company, Me, Reference } from '@/api/types'
import type { VueWrapper } from '@vue/test-utils'
import type { Router } from 'vue-router'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import CommandPalette from '@/components/CommandPalette.vue'
import CompanySwitcher from '@/components/CompanySwitcher.vue'
import ConfirmHost from '@/components/ConfirmHost.vue'
import UserMenu from '@/components/UserMenu.vue'
import { useCommandPalette } from '@/composables/useCommandPalette'
import { confirmAction, useConfirmState } from '@/composables/useConfirm'
import { i18n } from '@/i18n'
import { queryClient, queryKeys } from '@/lib/query'
import ContactFormPage from '@/pages/ContactFormPage.vue'
import ProfilePage from '@/pages/ProfilePage.vue'
import { useSessionStore } from '@/stores/session'

// The API, faked: a user who works in two companies, the reference data of a contact's form, a new company's creation
// and the sign out, which answer at once.
const fake = vi.hoisted(() => {
  function company(id: string, name: string, nit: string): Company {
    return { id, name, identification_number: nit, check_digit: 1, role: 'owner', permissions: ['manage-catalog', 'manage-settings'] } as unknown as Company
  }

  const commerce = company('company-commerce', 'Demo Comercial SAS', '900000001')
  const services = company('company-services', 'Demo Servicios SAS', '900000002')
  const created = company('company-created', 'Demo Industrial SAS', '900000003')
  const me: Me = { id: 'user-demo', name: 'Demo User', email: 'demo@example.com', companies: [commerce, services] }

  return {
    commerce,
    services,
    created,
    me,
    reference: { identification_types: [], organization_types: [], tax_schemes: [], fiscal_responsibilities: [], departments: [] } as unknown as Reference,
    logout: vi.fn(() => Promise.resolve()),
    createCompany: vi.fn(() => Promise.resolve(created)),
  }
})

vi.mock('@/api/auth', () => ({
  authApi: { me: () => Promise.resolve(fake.me), logout: fake.logout },
}))

vi.mock('@/api/companies', () => ({
  companiesApi: { create: fake.createCompany },
}))

vi.mock('@/api/resources', () => ({
  contactsApi: { get: vi.fn(), create: vi.fn(), update: vi.fn() },
}))

vi.mock('@/api/reference', () => ({
  referenceApi: { get: () => Promise.resolve(fake.reference), municipalities: () => Promise.resolve({ data: [] }) },
}))

vi.mock('@/api/workspace', () => ({
  workspaceApi: { search: vi.fn() },
}))

// The question is the app's own, in its own dialog: the tests count how many times it is asked.
vi.mock('@/composables/useConfirm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/composables/useConfirm')>()

  return { ...actual, confirmAction: vi.fn(actual.confirmAction) }
})

enableAutoUnmount(afterEach)

afterEach(() => {
  queryClient.clear()
  useConfirmState().settle(false)
  useCommandPalette().open.value = false
  localStorage.clear()
})

const STAY = i18n.global.t('unsaved.stay')
const LEAVE = i18n.global.t('unsaved.leave')

/** A page with a form: its address, the field the test writes in, and what it writes there. */
interface FormPage {
  path: string
  field: string
  text: string
}

/** A new contact's form, with its legal name written. */
const CONTACT: FormPage = { path: '/contacts/new', field: '#contact-legal-name', text: 'Synthetic Customer SAS' }

/** The profile, with another name written. */
const PROFILE: FormPage = { path: '/profile', field: '#profile-name', text: 'Demo Owner' }

/**
 * The frame of the app around a form with text that was not sent: the top bar's company switcher, account menu and
 * command palette, the page with its form, and the app's question. The user works in Demo Comercial SAS.
 */
async function openForm(page: FormPage = CONTACT): Promise<{ wrapper: VueWrapper; router: Router; session: ReturnType<typeof useSessionStore> }> {
  const Elsewhere = { render: () => null }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'dashboard', component: Elsewhere },
      { path: '/login', name: 'login', component: Elsewhere },
      { path: '/contacts', name: 'contacts', component: Elsewhere },
      { path: '/contacts/new', name: 'contact-new', component: ContactFormPage },
      { path: '/profile', name: 'profile', component: ProfilePage },
    ],
  })

  // As the app's router does: every page but sign in needs a session.
  router.beforeEach((to) => (to.name === 'login' || queryClient.getQueryData(queryKeys.me) ? true : { name: 'login' }))

  const pinia = createPinia()
  const session = useSessionStore(pinia)

  session.selectCompany(fake.commerce.id)
  queryClient.setQueryData(queryKeys.me, fake.me)
  await router.push(page.path)

  const Frame = { render: () => [h(CompanySwitcher), h(UserMenu), h(CommandPalette), h(RouterView), h(ConfirmHost)] }
  const wrapper = mount(Frame, { attachTo: document.body, global: { plugins: [router, pinia, i18n, [VueQueryPlugin, { queryClient }]] } })
  await flushPromises()

  await wrapper.get(page.field).setValue(page.text)

  return { wrapper, router, session }
}

/** The "Leave without saving?" question, when it is open. */
function question(): HTMLElement | undefined {
  const title = i18n.global.t('unsaved.title')

  return [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((dialog) => dialog.textContent?.includes(title))
}

/** Answers the open question with one of its buttons. */
async function answer(label: string): Promise<void> {
  const button = [...(question()?.querySelectorAll('button') ?? [])].find((candidate) => candidate.textContent?.trim() === label)

  if (!button) {
    throw new Error(`The question is not open, or it has no ${label} button`)
  }

  button.click()
  await flushPromises()
}

/** Clicks an element of the document, such as a menu item, by its role and its text. */
async function click(role: string, text: string): Promise<void> {
  const element = [...document.querySelectorAll<HTMLElement>(`[role="${role}"]`)].find((candidate) => candidate.textContent?.includes(text))

  if (!element) {
    throw new Error(`There is no ${role} "${text}"`)
  }

  element.click()
  await flushPromises()
}

/** Opens a menu of the top bar with its button, then picks one of its items. */
async function pick(wrapper: VueWrapper, menu: string, item: string): Promise<void> {
  await wrapper.get(`button[aria-label="${menu}"]`).trigger('click')
  await flushPromises()
  await click('menuitem', item)
}

/** Switches to another company from the company switcher. */
function switchFromSwitcher(wrapper: VueWrapper, company: Company): Promise<void> {
  return pick(wrapper, i18n.global.t('companies.switcher.trigger'), company.name)
}

/** Opens the command palette with Ctrl+K and switches to another company from it. */
async function switchFromPalette(company: Company): Promise<void> {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))
  await flushPromises()
  await click('option', i18n.global.t('palette.switchTo', { name: company.name }))
}

/** Creates a company from the company switcher's dialog, which switches to it. */
async function createCompany(wrapper: VueWrapper): Promise<void> {
  await pick(wrapper, i18n.global.t('companies.switcher.trigger'), i18n.global.t('companies.new.action'))
  newCompanyName().value = fake.created.name
  newCompanyName().dispatchEvent(new Event('input'))
  document.querySelector('#new-company-form')?.dispatchEvent(new Event('submit', { cancelable: true }))
  await flushPromises()
}

function newCompanyName(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>('#new-company-name')

  if (!input) {
    throw new Error('The new company dialog is not open')
  }

  return input
}

/** Signs out from the account menu. */
function signOut(wrapper: VueWrapper): Promise<void> {
  return pick(wrapper, i18n.global.t('user.menu'), i18n.global.t('user.logout'))
}

function written(wrapper: VueWrapper, page: FormPage = CONTACT): string {
  return wrapper.get<HTMLInputElement>(page.field).element.value
}

// Every way out of a form with text that was not sent asks first, before anything changes: switching companies, from
// the switcher, the command palette or a new company, and signing out. Keeping editing changes nothing: the same
// company, the same session and the same text. Leaving asks once, and the app ends where it ended without the text.
describe('Leaving a form with text that was not sent', () => {
  it('asks before the company switcher changes the company, and keeping editing changes nothing', async () => {
    const { wrapper, router, session } = await openForm()

    // The company in use is no way out: it asks nothing.
    await switchFromSwitcher(wrapper, fake.commerce)
    expect(question(), 'the question, for the company in use').toBeUndefined()

    await switchFromSwitcher(wrapper, fake.services)

    expect(question(), 'the question').toBeDefined()
    expect(session.currentCompanyId, 'the company, while it asks').toBe(fake.commerce.id)

    await answer(STAY)

    expect(question()).toBeUndefined()
    expect(session.currentCompanyId).toBe(fake.commerce.id)
    expect(router.currentRoute.value.fullPath).toBe('/contacts/new')
    expect(written(wrapper)).toBe(CONTACT.text)
  })

  it('asks once before the company switcher changes the company, and leaving goes back to the list in the other one', async () => {
    const { wrapper, router, session } = await openForm()

    await switchFromSwitcher(wrapper, fake.services)
    expect(session.currentCompanyId, 'the company, while it asks').toBe(fake.commerce.id)
    await answer(LEAVE)

    expect(confirmAction).toHaveBeenCalledTimes(1)
    expect(question()).toBeUndefined()
    expect(session.currentCompanyId).toBe(fake.services.id)
    expect(router.currentRoute.value.fullPath).toBe('/contacts')
  })

  it('asks before the command palette changes the company, and keeping editing changes nothing', async () => {
    const { wrapper, router, session } = await openForm()

    await switchFromPalette(fake.services)

    expect(question(), 'the question').toBeDefined()
    expect(session.currentCompanyId, 'the company, while it asks').toBe(fake.commerce.id)

    await answer(STAY)

    expect(question()).toBeUndefined()
    expect(useCommandPalette().open.value, 'the palette').toBe(false)
    expect(session.currentCompanyId).toBe(fake.commerce.id)
    expect(router.currentRoute.value.fullPath).toBe('/contacts/new')
    expect(written(wrapper)).toBe(CONTACT.text)
  })

  it('asks once before the command palette changes the company, and leaving goes back to the list in the other one', async () => {
    const { router, session } = await openForm()

    await switchFromPalette(fake.services)
    expect(session.currentCompanyId, 'the company, while it asks').toBe(fake.commerce.id)
    await answer(LEAVE)

    expect(confirmAction).toHaveBeenCalledTimes(1)
    expect(question()).toBeUndefined()
    expect(session.currentCompanyId).toBe(fake.services.id)
    expect(router.currentRoute.value.fullPath).toBe('/contacts')
  })

  it('asks before a new company is created, and keeping editing creates nothing and keeps the dialog', async () => {
    const { wrapper, router, session } = await openForm()

    await createCompany(wrapper)

    expect(question(), 'the question').toBeDefined()
    expect(fake.createCompany, 'the creation, while it asks').not.toHaveBeenCalled()

    await answer(STAY)

    expect(question()).toBeUndefined()
    expect(fake.createCompany).not.toHaveBeenCalled()
    expect(newCompanyName().value, 'the new company dialog').toBe(fake.created.name)
    expect(session.currentCompanyId).toBe(fake.commerce.id)
    expect(router.currentRoute.value.fullPath).toBe('/contacts/new')
    expect(written(wrapper)).toBe(CONTACT.text)
  })

  it('asks once before a new company is created, and leaving creates it and goes back to the list in it', async () => {
    const { wrapper, router, session } = await openForm()

    await createCompany(wrapper)
    expect(fake.createCompany, 'the creation, while it asks').not.toHaveBeenCalled()
    await answer(LEAVE)

    expect(confirmAction).toHaveBeenCalledTimes(1)
    expect(question()).toBeUndefined()
    expect(fake.createCompany).toHaveBeenCalledTimes(1)
    expect(session.currentCompanyId).toBe(fake.created.id)
    expect(router.currentRoute.value.fullPath).toBe('/contacts')
  })

  it('keeps the text when the new company is not created, and asks again with the next attempt', async () => {
    fake.createCompany.mockImplementationOnce(() => Promise.reject(new Error('The API cannot be reached')))
    const { wrapper, router, session } = await openForm()

    await createCompany(wrapper)
    await answer(LEAVE)

    expect(fake.createCompany).toHaveBeenCalledTimes(1)
    expect(session.currentCompanyId).toBe(fake.commerce.id)
    expect(router.currentRoute.value.fullPath).toBe('/contacts/new')
    expect(written(wrapper)).toBe(CONTACT.text)

    document.querySelector('#new-company-form')?.dispatchEvent(new Event('submit', { cancelable: true }))
    await flushPromises()

    expect(question(), 'the question, with the next attempt').toBeDefined()
    expect(confirmAction).toHaveBeenCalledTimes(2)
  })

  it('asks before signing out, and keeping editing keeps the session', async () => {
    const { wrapper, router, session } = await openForm()

    await signOut(wrapper)

    expect(question(), 'the question').toBeDefined()
    expect(fake.logout, 'the sign out, while it asks').not.toHaveBeenCalled()

    await answer(STAY)

    expect(question()).toBeUndefined()
    expect(fake.logout).not.toHaveBeenCalled()
    expect(queryClient.getQueryData(queryKeys.me)).toEqual(fake.me)
    expect(session.currentCompanyId).toBe(fake.commerce.id)
    expect(router.currentRoute.value.fullPath).toBe('/contacts/new')
    expect(written(wrapper)).toBe(CONTACT.text)
  })

  it('asks once before signing out, and leaving signs out', async () => {
    const { wrapper, router, session } = await openForm()

    await signOut(wrapper)
    expect(fake.logout, 'the sign out, while it asks').not.toHaveBeenCalled()
    await answer(LEAVE)

    expect(confirmAction).toHaveBeenCalledTimes(1)
    expect(question()).toBeUndefined()
    expect(fake.logout).toHaveBeenCalledTimes(1)
    expect(session.currentCompanyId).toBeNull()
    expect(router.currentRoute.value.name).toBe('login')
  })

  // The profile is the user's, whatever the company: a switch that keeps the page takes the user out of nothing.
  it('keeps the profile as it is when the company changes, without asking, and asks before signing out', async () => {
    const { wrapper, router, session } = await openForm(PROFILE)

    await switchFromSwitcher(wrapper, fake.services)

    expect(question(), 'the question, for a switch that keeps the profile').toBeUndefined()
    expect(session.currentCompanyId).toBe(fake.services.id)
    expect(router.currentRoute.value.fullPath).toBe('/profile')
    expect(written(wrapper, PROFILE)).toBe(PROFILE.text)

    await signOut(wrapper)

    expect(question(), 'the question').toBeDefined()
    expect(fake.logout, 'the sign out, while it asks').not.toHaveBeenCalled()

    await answer(STAY)

    expect(fake.logout).not.toHaveBeenCalled()
    expect(router.currentRoute.value.fullPath).toBe('/profile')
    expect(written(wrapper, PROFILE)).toBe(PROFILE.text)
  })
})
