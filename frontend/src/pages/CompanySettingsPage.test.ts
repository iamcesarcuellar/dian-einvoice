import type { Company, Me, Reference } from '@/api/types'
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
import CompanySettingsPage from '@/pages/CompanySettingsPage.vue'
import { useSessionStore } from '@/stores/session'

// The API of the page, faked: an owner of the demo company, the company as the API has it now, and its save, which
// stores what it is sent.
const fake = vi.hoisted(() => {
  const medellin = { code: '05001', name: 'Medellín', department_code: '05' }
  const bello = { code: '05088', name: 'Bello', department_code: '05' }
  const company = {
    id: 'company-demo',
    name: 'Demo Comercial SAS',
    legal_name: 'Demo Comercial SAS',
    identification_number: '900000001',
    check_digit: 4,
    organization_type: '1',
    tax_scheme: '01',
    fiscal_responsibilities: ['O-48'],
    registration_number: '0000001',
    email: 'billing@demo-comercial.example',
    phone: '(604) 555 0101',
    address: 'Carrera 48 # 10-45',
    country_code: 'CO',
    municipality_code: medellin.code,
    municipality: medellin,
    postal_code: '050021',
    document_language: 'en',
    role: 'owner',
    permissions: ['manage-settings'],
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
  } as Company
  const stored = { company }
  const me: Me = { id: 'user-demo', name: 'Demo User', email: 'demo@example.com', companies: [company] }

  return {
    bello,
    company,
    /** The company as the API has it now. */
    stored,
    me,
    reference: { organization_types: [], tax_schemes: [], fiscal_responsibilities: [], departments: [] } as unknown as Reference,
    get: vi.fn(() => Promise.resolve(stored.company)),
    update: vi.fn((_id: string, input: Partial<Company>) => {
      stored.company = { ...stored.company, ...input }

      return Promise.resolve(stored.company)
    }),
  }
})

vi.mock('@/api/auth', () => ({
  authApi: { me: () => Promise.resolve(fake.me) },
}))

vi.mock('@/api/companies', () => ({
  companiesApi: { get: fake.get, update: fake.update },
}))

vi.mock('@/api/reference', () => ({
  referenceApi: { get: () => Promise.resolve(fake.reference), municipalities: () => Promise.resolve({ data: [] }) },
}))

enableAutoUnmount(afterEach)

afterEach(() => {
  queryClient.clear()
  fake.stored.company = fake.company
  useConfirmState().settle(false)
})

/** The company settings at their route, with the plugins of the app, signed in to the demo company. */
async function openSettings(): Promise<{ wrapper: VueWrapper; router: Router }> {
  const Elsewhere = defineComponent({ render: () => null })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/settings/company', component: CompanySettingsPage },
      { path: '/elsewhere', component: Elsewhere },
    ],
  })
  const pinia = createPinia()

  useSessionStore(pinia).selectCompany(fake.company.id)
  queryClient.setQueryData(queryKeys.me, fake.me)
  await router.push('/settings/company')

  const wrapper = mount(RouterView, { global: { plugins: [router, pinia, i18n, [VueQueryPlugin, { queryClient }]] } })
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

// The page loads its company again, as after the network comes back, and someone changed it meanwhile. New data never
// replaces text that was not sent: it waits, and fills the form once the form holds nothing unsent.
describe('CompanySettingsPage when its company loads again', () => {
  it('keeps what was written when the company comes back changed, and takes the change once nothing written is unsent', async () => {
    const { wrapper, router } = await openSettings()

    await wrapper.get('#settings-address').setValue('Carrera 48 # 10-45, office 301')
    fake.stored.company = { ...fake.company, phone: '(604) 555 0199', municipality_code: fake.bello.code, municipality: fake.bello }
    await queryClient.invalidateQueries({ queryKey: queryKeys.company(fake.company.id) })
    await flushPromises()

    expect(fake.get).toHaveBeenCalledTimes(2)
    expect(value(wrapper, 'settings-address')).toBe('Carrera 48 # 10-45, office 301')
    expect(value(wrapper, 'settings-phone'), 'the phone, while the address is unsent').toBe('(604) 555 0101')
    expect(value(wrapper, 'settings-location-municipality'), 'the municipality the form sends, while the address is unsent').toBe('Medellín')
    expect(await asksToLeave(router), 'the "Leave without saving?" question').toBe(true)
    useConfirmState().settle(false)
    await flushPromises()

    // Written back as it was, the address leaves nothing unsent: the form takes the company as it is now.
    await wrapper.get('#settings-address').setValue('Carrera 48 # 10-45')
    await flushPromises()

    expect(value(wrapper, 'settings-phone')).toBe('(604) 555 0199')
    expect(value(wrapper, 'settings-location-municipality')).toBe('Bello')
    expect(await asksToLeave(router), 'the "Leave without saving?" question').toBe(false)
  })

  // A limit, kept as it is: once the user may no longer change the settings, the form cannot be saved, and nothing in it
  // counts as unsent. The company that comes back fills it, and leaving asks nothing.
  it('drops what was written when the company comes back without the permission to change it', async () => {
    const { wrapper, router } = await openSettings()

    await wrapper.get('#settings-address').setValue('Carrera 48 # 10-45, office 301')
    fake.stored.company = { ...fake.company, role: 'viewer', permissions: [], phone: '(604) 555 0199' }
    await queryClient.invalidateQueries({ queryKey: queryKeys.company(fake.company.id) })
    await flushPromises()

    expect(value(wrapper, 'settings-address'), 'the address written').toBe('Carrera 48 # 10-45')
    expect(value(wrapper, 'settings-phone')).toBe('(604) 555 0199')
    expect(wrapper.get<HTMLInputElement>('#settings-address').element.disabled).toBe(true)
    expect(await asksToLeave(router), 'the "Leave without saving?" question').toBe(false)
  })

  // A save sends the form as it is: the data that waited is not in it, and the form then shows what the save stored.
  it('saves the form as it is while the changed company waits, then shows what the save stored', async () => {
    const { wrapper, router } = await openSettings()

    await wrapper.get('#settings-address').setValue('Carrera 48 # 10-45, office 301')
    fake.stored.company = { ...fake.company, phone: '(604) 555 0199' }
    await queryClient.invalidateQueries({ queryKey: queryKeys.company(fake.company.id) })
    await flushPromises()
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(fake.update).toHaveBeenCalledWith(fake.company.id, expect.objectContaining({ address: 'Carrera 48 # 10-45, office 301', phone: '(604) 555 0101' }))
    expect(value(wrapper, 'settings-address')).toBe('Carrera 48 # 10-45, office 301')
    expect(value(wrapper, 'settings-phone')).toBe('(604) 555 0101')
    expect(await asksToLeave(router), 'the "Leave without saving?" question').toBe(false)
  })
})
