import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import SelectInput from '@/components/SelectInput.vue'
import { i18n } from '@/i18n'

// A tax's name far wider than the trigger, as long as the API takes it: 100 characters (RateRequest.php).
const long = `IVA 19 % ${'Lorem ipsum dolor sit amet '.repeat(4)}`.slice(0, 100)
const options = [
  { value: 'iva', label: long },
  { value: 'excluded', label: 'Excluded' },
]

function mountSelect(modelValue: string | null) {
  return mount(SelectInput, { props: { modelValue, options }, global: { plugins: [i18n] } })
}

describe('SelectInput', () => {
  it('cuts the chosen label with an ellipsis, and gives it whole in the trigger’s tooltip', () => {
    const trigger = mountSelect('iva').get('[data-slot="select-trigger"]')
    const value = trigger.get('[data-slot="select-value"] > span')

    expect(trigger.attributes('title')).toBe(long)
    expect(value.text()).toBe(long)
    expect(value.classes()).toEqual(expect.arrayContaining(['min-w-0', 'truncate']))
  })

  it('shows the placeholder, with no tooltip, while nothing is chosen', () => {
    const trigger = mountSelect(null).get('[data-slot="select-trigger"]')

    expect(trigger.attributes('title')).toBeUndefined()
    expect(trigger.get('[data-slot="select-value"]').text()).toBe(i18n.global.t('common.choose'))
  })
})
