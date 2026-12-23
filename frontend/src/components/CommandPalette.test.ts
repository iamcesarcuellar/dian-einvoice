import type { Me } from '@/api/types'
import type { SearchResults } from '@/api/workspace'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import CommandPalette from '@/components/CommandPalette.vue'
import { useCommandPalette } from '@/composables/useCommandPalette'
import { i18n } from '@/i18n'
import { formatDate, formatMoney } from '@/lib/format'
import { queryClient, queryKeys } from '@/lib/query'
import { useSessionStore } from '@/stores/session'

// The search of the API, faked: an invoice, a credit note, a payment and an item whose details are far longer than a row of
// the palette, each with the largest amount the API accepts, and a draft with no details at all.
const fake = vi.hoisted(() => {
  const customer = `Synthetic Customer SAS ${'Lorem ipsum dolor sit amet '.repeat(6)}`.trim()
  const code = 'SYNTHETIC-'.repeat(12)
  const document = { status: 'issued', customer_name: customer, issue_date: '2026-11-19', electronic_status: 'accepted', related_number: null }
  const results = {
    query: 'Synthetic',
    groups: {
      invoices: {
        total: 2,
        items: [
          { ...document, id: 'invoice-issued', type: 'invoice', full_number: 'SETP990000001', payable_amount: '9999999999999999.99' },
          {
            ...document,
            id: 'invoice-draft',
            type: 'invoice',
            status: 'draft',
            full_number: null,
            customer_name: null,
            issue_date: null,
            electronic_status: null,
            payable_amount: '0.00',
          },
        ],
      },
      notes: {
        total: 1,
        items: [{ ...document, id: 'note', type: 'credit_note', full_number: 'NC1', related_number: 'SETP990000001', payable_amount: '9999999999999999.98' }],
      },
      payments: {
        total: 1,
        items: [
          { id: 'payment', full_number: 'RC990000001', customer_name: customer, payment_date: '2026-11-19', amount: '9999999999999999.97', status: 'posted' },
        ],
      },
      contacts: { total: 0, items: [] },
      items: { total: 1, items: [{ id: 'item', code, name: 'Synthetic item', type: 'product', unit_price: '999999999999.999999', is_active: true }] },
    },
  } as unknown as SearchResults
  const me = {
    id: 'user-demo',
    name: 'Demo User',
    email: 'demo@example.com',
    companies: [{ id: 'company-demo', name: 'Demo Comercial SAS', role: 'owner', permissions: [] }],
  } as unknown as Me

  return { customer, code, results, me }
})

vi.mock('@/api/workspace', () => ({
  workspaceApi: { search: () => Promise.resolve(fake.results) },
}))

vi.mock('@/api/auth', () => ({
  authApi: { me: () => Promise.resolve(fake.me) },
}))

enableAutoUnmount(afterEach)

afterEach(() => {
  queryClient.clear()
  useCommandPalette().open.value = false
})

/** The palette open on the dashboard, with the plugins of the app, signed in to the demo company, after a search. */
async function search(): Promise<HTMLElement> {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: defineComponent({ render: () => null }) }] })
  const pinia = createPinia()

  useSessionStore(pinia).selectCompany('company-demo')
  queryClient.setQueryData(queryKeys.me, fake.me)
  await router.push('/')
  mount(CommandPalette, { attachTo: document.body, global: { plugins: [router, pinia, i18n, [VueQueryPlugin, { queryClient }]] } })
  useCommandPalette().open.value = true
  await flushPromises()

  const input = document.body.querySelector<HTMLInputElement>('[role="dialog"] input')
  expect(input, 'the search field').not.toBeNull()
  input!.value = 'Synthetic'
  input!.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  // The palette searches 250 ms after the last key: its results, once drawn.
  await vi.waitFor(() => expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain('RC990000001'))

  return document.body.querySelector<HTMLElement>('[role="dialog"]')!
}

/** The first element of the palette, or of one of its rows, whose text is exactly this. */
function element(scope: HTMLElement, text: string): HTMLElement {
  const found = [...scope.querySelectorAll<HTMLElement>('span')].find((span) => span.textContent?.trim() === text)
  expect(found, text).toBeDefined()

  return found!
}

/** The row of the palette whose first line is this. */
function row(dialog: HTMLElement, first: string): HTMLElement {
  const found = [...dialog.querySelectorAll<HTMLElement>('[role="option"]')].find((option) =>
    [...option.querySelectorAll('span')].some((span) => span.textContent?.trim() === first),
  )
  expect(found, first).toBeDefined()

  return found!
}

describe('CommandPalette with details longer than its rows', () => {
  it('cuts the details with an ellipsis, with their whole value in a title, and draws each amount whole beside them', async () => {
    const dialog = await search()
    const issued = `${fake.customer} · ${formatDate('2026-11-19')}`
    const corrects = `${i18n.global.t('palette.corrects', { number: 'SETP990000001' })} · ${issued}`
    const note = `NC1 · ${i18n.global.t('palette.noteTypes.credit_note')}`

    for (const [first, details, amount] of [
      ['SETP990000001', issued, '9999999999999999.99'],
      [note, corrects, '9999999999999999.98'],
      ['RC990000001', issued, '9999999999999999.97'],
      ['Synthetic item', fake.code, '999999999999.999999'],
    ] as const) {
      const scope = row(dialog, first)
      const cut = element(scope, details)
      expect(cut.classList.contains('truncate'), `the details of ${first} are cut`).toBe(true)
      expect(cut.getAttribute('title'), `the title of the details of ${first}`).toBe(details)

      const whole = element(scope, formatMoney(amount))
      expect(whole.classList.contains('truncate'), `the amount of ${first} is not cut`).toBe(false)
      expect(whole.classList.contains('shrink-0'), `the amount of ${first} keeps its width`).toBe(true)
      expect(whole.parentElement, `the amount of ${first} sits beside its details`).toBe(cut.parentElement)
    }
  })

  it('draws the amount alone, with no separator, when a draft has no details', async () => {
    const dialog = await search()
    // The second line of the row, under the number.
    const line = row(dialog, i18n.global.t('invoices.draft')).querySelector('.grid > .flex')

    expect(line?.textContent?.trim()).toBe(formatMoney('0.00'))
  })
})
