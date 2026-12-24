import type { DocumentType, Invoice } from '@/api/types'
import type { Language } from '@/i18n'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SendAgainDialog from '@/components/invoice/SendAgainDialog.vue'
import { i18n } from '@/i18n'
import { queryClient } from '@/lib/query'

// The API, faked: a delivery it never answers, so the dialog stays as it is while it sends.
const fake = vi.hoisted(() => ({ deliver: vi.fn<(id: string, email: string | null) => Promise<Invoice>>() }))

vi.mock('@/api/resources', () => ({
  documentsApi: () => ({ deliver: fake.deliver }),
}))

enableAutoUnmount(afterEach)

afterEach(() => {
  queryClient.clear()
  i18n.global.locale.value = 'en'
})

const RECIPIENT = 'billing@synthetic-customer.example'
const ANOTHER = 'accounts@synthetic-customer.example'

const SENDING: Record<Language, (email: string) => string> = {
  en: (email) => `Sending to ${email}; it lands in the local mailbox.`,
  es: (email) => `Enviando a ${email}; llegará al buzón local.`,
}

const CASES = (['en', 'es'] as const).flatMap((language) => (['invoice', 'credit_note', 'debit_note'] as const).map((type) => ({ language, type })))

/** The dialog of a delivered document, opened as its page opens it, which writes the recipient in: its form, field and button. */
async function open(type: DocumentType, language: Language) {
  const invoice = { id: `${type}-synthetic`, type, delivery: { recipient: RECIPIENT, customer_email: RECIPIENT } } as unknown as Invoice

  i18n.global.locale.value = language
  fake.deliver.mockReturnValue(new Promise(() => undefined))
  const wrapper = mount(SendAgainDialog, {
    attachTo: document.body,
    props: { invoice, open: false },
    global: { plugins: [i18n, [VueQueryPlugin, { queryClient }]] },
  })
  await wrapper.setProps({ open: true })
  await flushPromises()

  const body = new DOMWrapper(document.body)

  return { form: body.get('#send-again-form'), field: body.get('#send-again-email'), button: body.get('button[type="submit"]') }
}

describe('SendAgainDialog while it sends', () => {
  it.each(CASES)('the button says the address it sends to, the one it opened with: $type, $language', async ({ language, type }) => {
    const { form, button } = await open(type, language)

    await form.trigger('submit')
    await flushPromises()

    expect(fake.deliver).toHaveBeenCalledExactlyOnceWith(`${type}-synthetic`, RECIPIENT)
    expect(button.text()).toBe(SENDING[language](RECIPIENT))
  })

  it.each(CASES)('the button says the address it sends to, one typed in: $type, $language', async ({ language, type }) => {
    const { form, field, button } = await open(type, language)

    await field.setValue(` ${ANOTHER} `)
    await form.trigger('submit')
    await flushPromises()

    expect(fake.deliver).toHaveBeenCalledExactlyOnceWith(`${type}-synthetic`, ANOTHER)
    expect(button.text()).toBe(SENDING[language](ANOTHER))
  })
})
