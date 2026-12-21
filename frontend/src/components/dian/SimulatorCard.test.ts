import type { SimulatorMode, SimulatorModeInput, SimulatorModeName, SimulatorSettings } from '@/api/types'
import type { VueWrapper } from '@vue/test-utils'
import type { Pinia } from 'pinia'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SimulatorCard from '@/components/dian/SimulatorCard.vue'
import SelectInput from '@/components/SelectInput.vue'
import { useConfirmState } from '@/composables/useConfirm'
import { confirmLeave } from '@/composables/useUnsavedChanges'
import { i18n } from '@/i18n'
import { queryClient, tenantKey } from '@/lib/query'
import { useSessionStore } from '@/stores/session'

// The API of the card, faked: the DIAN simulator's settings as the API has them now for the current company, its
// change of mode, which stores what it is sent, and no requests received yet.
const fake = vi.hoisted(() => {
  function mode(name: SimulatorModeName, remaining: number | null = null, delayMs: number | null = null): SimulatorMode {
    return {
      nit: '900000001',
      mode: name,
      rule: null,
      delay_ms: delayMs,
      failure_rate: null,
      remaining,
      updated_at: '2026-11-19T15:00:00-05:00',
      scope: name === 'normal' ? 'default' : 'company',
    }
  }

  function settings(current: SimulatorMode): SimulatorSettings {
    return {
      mode: current,
      modes: ['normal', 'reject', 'no_response', 'error_500', 'slow', 'intermittent'],
      rules: [{ code: 'FAD06', kind: 'rejection', message: 'The CUFE does not match.', check: 'cufe' }],
    }
  }

  const stored = { settings: settings(mode('error_500', 3)) }

  return {
    mode,
    settings,
    /** The settings as the API has them now. */
    stored,
    get: vi.fn(() => Promise.resolve(stored.settings)),
    setMode: vi.fn((input: SimulatorModeInput) => {
      stored.settings = { ...stored.settings, mode: mode(input.mode, input.count ?? null, input.delay_ms ?? null) }

      return Promise.resolve(stored.settings.mode)
    }),
  }
})

vi.mock('@/api/dian', () => ({
  simulatorApi: { settings: fake.get, setMode: fake.setMode, requests: () => Promise.resolve([]) },
}))

enableAutoUnmount(afterEach)

afterEach(() => {
  queryClient.clear()
  fake.stored.settings = fake.settings(fake.mode('error_500', 3))
})

/** The card, with the plugins of the app, signed in to the demo company. */
async function openCard(): Promise<{ wrapper: VueWrapper; pinia: Pinia }> {
  const pinia = createPinia()

  useSessionStore(pinia).selectCompany('company-demo')

  const wrapper = mount(SimulatorCard, { global: { plugins: [pinia, i18n, [VueQueryPlugin, { queryClient }]] } })
  await flushPromises()

  return { wrapper, pinia }
}

/** The card loads the settings again, as after the network comes back. */
async function loadAgain(): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: tenantKey('company-demo', 'dian-simulator', 'settings') })
  await flushPromises()
}

function modeSelect(wrapper: VueWrapper) {
  const select = wrapper.findAllComponents(SelectInput).find((candidate) => candidate.props('id') === 'simulator-mode')

  if (!select) {
    throw new Error('There is no mode field')
  }

  return select
}

/** The mode the form holds, the one Apply sends. */
function formMode(wrapper: VueWrapper): unknown {
  return modeSelect(wrapper).props('modelValue')
}

async function choose(wrapper: VueWrapper, mode: SimulatorModeName): Promise<void> {
  modeSelect(wrapper).vm.$emit('update:modelValue', mode)
  await flushPromises()
}

// The form of the card follows the company's mode in the simulator, which its requests count down. The card does not
// poll its settings: they load again when the network comes back. A mode chosen and not applied stays until it is
// applied or the earlier mode is chosen again, and the card still shows the current mode. The card stays out of "Leave
// without saving?".
describe('SimulatorCard when its settings load again', () => {
  it('follows the settings while the form is as they left it', async () => {
    const { wrapper } = await openCard()

    expect(formMode(wrapper)).toBe('error_500')

    fake.stored.settings = fake.settings(fake.mode('slow', null, 4000))
    await loadAgain()

    expect(formMode(wrapper)).toBe('slow')
    expect(wrapper.get<HTMLInputElement>('#simulator-delay').element.value).toBe('4000')
  })

  it('keeps a mode chosen and not applied, shows the current mode, and follows again once the earlier mode is chosen again', async () => {
    const { wrapper } = await openCard()

    await choose(wrapper, 'normal')
    // One request fewer to fail.
    fake.stored.settings = fake.settings(fake.mode('error_500', 2))
    await loadAgain()

    expect(fake.get).toHaveBeenCalledTimes(2)
    expect(formMode(wrapper), 'the mode chosen, while it is not applied').toBe('normal')
    expect(wrapper.text()).toContain('Error 500 · 2 requests left')
    // The card is outside the "Leave without saving?" question: only its Apply button sets the mode.
    expect(fake.setMode, 'the mode set, with nothing applied').not.toHaveBeenCalled()
    expect(await confirmLeave('all'), 'leaving, with a mode chosen and not applied').not.toBeNull()
    expect(useConfirmState().state.open, 'the "Leave without saving?" question').toBe(false)

    // Someone else makes the simulator slow for the company meanwhile.
    fake.stored.settings = fake.settings(fake.mode('slow', null, 4000))
    await loadAgain()

    expect(formMode(wrapper), 'the mode chosen, while it is not applied').toBe('normal')
    expect(wrapper.text()).toContain('Slow · 4000 ms · until changed')

    // With the earlier mode chosen again, the form is as the settings left it: it takes the mode as it is now.
    await choose(wrapper, 'error_500')

    expect(formMode(wrapper)).toBe('slow')
    expect(wrapper.get<HTMLInputElement>('#simulator-delay').element.value).toBe('4000')
  })

  it('follows the settings again once the mode chosen is applied', async () => {
    const { wrapper } = await openCard()

    await choose(wrapper, 'normal')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(fake.setMode).toHaveBeenCalledWith({ mode: 'normal', rule: null, delay_ms: null, failure_rate: null, count: null })
    expect(formMode(wrapper)).toBe('normal')

    fake.stored.settings = fake.settings(fake.mode('error_500', 1))
    await loadAgain()

    expect(formMode(wrapper)).toBe('error_500')
  })

  it("takes another company's mode when the company changes, even with a mode chosen and not applied", async () => {
    const { wrapper, pinia } = await openCard()

    await choose(wrapper, 'normal')
    fake.stored.settings = fake.settings(fake.mode('slow', null, 6000))
    useSessionStore(pinia).selectCompany('company-other')
    await flushPromises()

    expect(formMode(wrapper)).toBe('slow')
    expect(wrapper.get<HTMLInputElement>('#simulator-delay').element.value).toBe('6000')
  })
})
