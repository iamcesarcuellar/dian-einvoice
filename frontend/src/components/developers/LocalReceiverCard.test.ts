import type { ReceiverMode, ReceiverModeInput, ReceiverModeName, ReceiverStatus } from '@/api/types'
import type { VueWrapper } from '@vue/test-utils'
import type { Pinia } from 'pinia'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import LocalReceiverCard from '@/components/developers/LocalReceiverCard.vue'
import SelectInput from '@/components/SelectInput.vue'
import { useConfirmState } from '@/composables/useConfirm'
import { confirmLeave } from '@/composables/useUnsavedChanges'
import { i18n } from '@/i18n'
import { queryClient } from '@/lib/query'
import { useSessionStore } from '@/stores/session'

// The API of the card, faked: the local receiver as the API has it now for the current company, and the change of its
// mode, which stores what it is sent.
const fake = vi.hoisted(() => {
  function mode(name: ReceiverModeName, remaining: number | null = null, delayMs: number | null = null): ReceiverMode {
    return { mode: name, remaining, delay_ms: delayMs, updated_at: '2026-11-19T15:00:00-05:00' }
  }

  function receiver(current: ReceiverMode): ReceiverStatus {
    return { url: 'http://simulator:8602/webhooks/company-demo', modes: ['normal', 'error_500', 'slow'], mode: current, secrets: 1, received: [] }
  }

  const stored = { receiver: receiver(mode('error_500', 3)) }

  return {
    mode,
    receiver,
    /** The receiver as the API has it now. */
    stored,
    get: vi.fn(() => Promise.resolve(stored.receiver)),
    setMode: vi.fn((input: ReceiverModeInput) => {
      stored.receiver = { ...stored.receiver, mode: mode(input.mode, input.count, input.delay_ms) }

      return Promise.resolve(stored.receiver.mode)
    }),
  }
})

vi.mock('@/api/developers', () => ({
  webhookReceiverApi: { get: fake.get, setMode: fake.setMode },
}))

enableAutoUnmount(afterEach)

// The card asks for the receiver every 5 seconds: the tests move the clock instead.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
})

afterEach(() => {
  vi.useRealTimers()
  queryClient.clear()
  fake.stored.receiver = fake.receiver(fake.mode('error_500', 3))
})

/** Lets what is on its way reach the screen. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0)
  await flushPromises()
}

/** The next time the card asks for the receiver, 5 seconds later. */
async function poll(): Promise<void> {
  await vi.advanceTimersByTimeAsync(5000)
  await settle()
}

/** The card, with the plugins of the app, signed in to the demo company. */
async function openCard(): Promise<{ wrapper: VueWrapper; pinia: Pinia }> {
  const pinia = createPinia()

  useSessionStore(pinia).selectCompany('company-demo')

  const wrapper = mount(LocalReceiverCard, { global: { plugins: [pinia, i18n, [VueQueryPlugin, { queryClient }]] } })
  await settle()

  return { wrapper, pinia }
}

function modeSelect(wrapper: VueWrapper) {
  const select = wrapper.findAllComponents(SelectInput).find((candidate) => candidate.props('id') === 'receiver-mode')

  if (!select) {
    throw new Error('There is no mode field')
  }

  return select
}

/** The mode the form holds, the one Apply sends. */
function formMode(wrapper: VueWrapper): unknown {
  return modeSelect(wrapper).props('modelValue')
}

async function choose(wrapper: VueWrapper, mode: ReceiverModeName): Promise<void> {
  modeSelect(wrapper).vm.$emit('update:modelValue', mode)
  await settle()
}

// The form of the card follows the receiver's mode, which a poll brings every 5 seconds, and which the deliveries it
// applies to count down. A mode chosen and not applied stays until it is applied or the earlier mode is chosen again,
// and the card still shows the receiver's current mode. Like the simulator's card, it stays out of "Leave without
// saving?".
describe('LocalReceiverCard when a poll brings another mode', () => {
  it('follows the receiver while the form is as the receiver left it', async () => {
    const { wrapper } = await openCard()

    expect(formMode(wrapper)).toBe('error_500')

    fake.stored.receiver = fake.receiver(fake.mode('slow', null, 4000))
    await poll()

    expect(formMode(wrapper)).toBe('slow')
    expect(wrapper.get<HTMLInputElement>('#receiver-delay').element.value).toBe('4000')
  })

  it('keeps a mode chosen and not applied, shows the current mode, and follows again once the earlier mode is chosen again', async () => {
    const { wrapper } = await openCard()

    await choose(wrapper, 'normal')
    // One delivery fewer to fail.
    fake.stored.receiver = fake.receiver(fake.mode('error_500', 2))
    await poll()

    expect(fake.get).toHaveBeenCalledTimes(2)
    expect(formMode(wrapper), 'the mode chosen, while it is not applied').toBe('normal')
    expect(wrapper.text()).toContain('Error 500 · 2 deliveries left')
    // The card is outside the "Leave without saving?" question: only its Apply button sets the mode.
    expect(fake.setMode, 'the mode set, with nothing applied').not.toHaveBeenCalled()
    expect(await confirmLeave('all'), 'leaving, with a mode chosen and not applied').not.toBeNull()
    expect(useConfirmState().state.open, 'the "Leave without saving?" question').toBe(false)

    // Someone else makes the receiver slow meanwhile.
    fake.stored.receiver = fake.receiver(fake.mode('slow', null, 4000))
    await poll()

    expect(formMode(wrapper), 'the mode chosen, while it is not applied').toBe('normal')
    expect(wrapper.text()).toContain('Slow · after 4000 ms · until changed')

    // With the earlier mode chosen again, the form is as the receiver left it: it takes the receiver's mode as it is now.
    await choose(wrapper, 'error_500')

    expect(formMode(wrapper)).toBe('slow')
    expect(wrapper.get<HTMLInputElement>('#receiver-delay').element.value).toBe('4000')
  })

  it('follows the receiver again once the mode chosen is applied', async () => {
    const { wrapper } = await openCard()

    await choose(wrapper, 'normal')
    await wrapper.get('form').trigger('submit')
    await settle()

    expect(fake.setMode).toHaveBeenCalledWith({ mode: 'normal', count: null, delay_ms: null })
    expect(formMode(wrapper)).toBe('normal')

    fake.stored.receiver = fake.receiver(fake.mode('error_500', 1))
    await poll()

    expect(formMode(wrapper)).toBe('error_500')
  })

  it("takes another company's mode when the company changes, even with a mode chosen and not applied", async () => {
    const { wrapper, pinia } = await openCard()

    await choose(wrapper, 'normal')
    fake.stored.receiver = fake.receiver(fake.mode('slow', null, 6000))
    useSessionStore(pinia).selectCompany('company-other')
    await settle()

    expect(formMode(wrapper)).toBe('slow')
    expect(wrapper.get<HTMLInputElement>('#receiver-delay').element.value).toBe('6000')
  })
})
