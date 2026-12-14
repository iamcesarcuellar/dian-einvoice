import type { MaybeRefOrGetter, ShallowRef } from 'vue'
import { useEventListener } from '@vueuse/core'
import { computed, onScopeDispose, ref, shallowRef, toValue, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import { confirmAction } from '@/composables/useConfirm'
import { i18n } from '@/i18n'

/** A form on the screen that the warning watches. */
interface WatchedForm {
  /** Whether the form shows the current company's data, so that switching companies leaves it. */
  company: boolean
  isDirty: () => boolean
  /**
   * Drops the text that was not sent, once the user chose to leave it: the form takes back the
   * server's data it last showed, if it shows any, and counts as saved.
   */
  discard: () => void
}

/** Every form on the screen that the warning watches. */
const forms = new Set<WatchedForm>()

/**
 * Asks "Leave without saving?" once, when one of these forms holds unsent text. It resolves to null
 * when the user stays, or else to the function that drops that text.
 */
async function ask(leaving: WatchedForm[]): Promise<(() => void) | null> {
  const dirty = leaving.filter((form) => form.isDirty())

  if (dirty.length === 0) {
    return () => undefined
  }

  const leave = await confirmAction({
    title: i18n.global.t('unsaved.title'),
    description: i18n.global.t('unsaved.description'),
    confirmLabel: i18n.global.t('unsaved.leave'),
    cancelLabel: i18n.global.t('unsaved.stay'),
    variant: 'destructive',
  })

  return leave ? () => dirty.forEach((form) => form.discard()) : null
}

/**
 * The question of the ways out that change the company or end the session: the company switcher, a
 * new company, the command palette and signing out. Each calls it before it changes anything.
 * - 'company' leaves the current company's forms: a switch that keeps the page.
 * - 'all' leaves every form: signing out, or a switch that opens another page.
 * It resolves to null when the user stays. Otherwise it resolves to the function that drops the
 * unsent text: call it as the way out goes ahead, so the pages that follow ask nothing more.
 */
export function confirmLeave(leaving: 'company' | 'all'): Promise<(() => void) | null> {
  return ask([...forms].filter((form) => leaving === 'all' || form.company))
}

/**
 * The warning of every form page: leaving it with changes that were not saved asks first. That
 * covers a route change, another record on the same page, a company switch, signing out (see
 * confirmLeave), and closing or reloading the tab. The form is dirty while its state differs from
 * its baseline: the form as the page opened it, then as it was last saved. Nothing the user writes
 * is lost without the question, or taken as saved without being sent:
 * - A save takes as saved what it sent: take snapshot() as it sends, and pass it to reset() once
 *   the save is back, so what was written meanwhile still counts as a change.
 * - Defaults that arrive after the page opened, such as those of options that load, are not
 *   changes: apply them to the form and to a snapshot() taken as it opened, and pass that to reset().
 * - A form that opens another page once saved takes no typing while its save is on its way: its
 *   fields are disabled, which shows.
 * - A form filled from the server's data takes it through follow(), so data loaded again waits
 *   while the form holds unsent text.
 * When the page is done with the form, because it was issued, deleted or saved on its way to a page
 * of its own, call release() instead: the warning stays off, since nothing that changes the form
 * after that comes from the user.
 * A form that does not show the current company's data, such as the profile, passes company: false.
 * A company switch that keeps the page then leaves it as it is, and asks nothing.
 */
export function useUnsavedChanges<T>(source: MaybeRefOrGetter<T>, enabled: MaybeRefOrGetter<boolean> = true, { company = true } = {}) {
  const baseline = ref(JSON.stringify(toValue(source)))
  const released = ref(false)

  const isDirty = computed(() => toValue(enabled) && !released.value && JSON.stringify(toValue(source)) !== baseline.value)

  /** A plain copy of the form as it is now. */
  function snapshot(): T {
    return JSON.parse(JSON.stringify(toValue(source))) as T
  }

  /** Takes this state of the form as saved, by default the form as it is now: whatever differs from it is a change. */
  function reset(saved: T = toValue(source)): void {
    baseline.value = JSON.stringify(saved)
  }

  function release(): void {
    released.value = true
  }

  // What each follow() puts back when the user leaves the text that was not sent.
  const restores: Array<() => void> = []

  /**
   * Fills the form from the server's data: as the page opens, and each time the data comes back
   * different. While the form holds unsent text, new data waits, and it fills the form once the
   * form holds none. When the user leaves without saving, the form takes back the data it last
   * showed, so the text left behind never shows as saved. Returns that data, for what the page
   * shows beside the form from it, such as a municipality's name.
   */
  function follow<D>(data: MaybeRefOrGetter<D | undefined>, fill: (value: D) => void): Readonly<ShallowRef<D | undefined>> {
    const shown = shallowRef<D>()

    watch(
      [() => toValue(data), isDirty],
      ([value, dirty]) => {
        if (value === undefined || value === shown.value || dirty) {
          return
        }

        shown.value = value
        fill(value)
        reset()
      },
      { immediate: true },
    )

    restores.push(() => {
      if (shown.value !== undefined) {
        fill(shown.value)
      }
    })

    return shown
  }

  function discard(): void {
    restores.forEach((restore) => restore())
    reset()
  }

  const form: WatchedForm = { company, isDirty: () => isDirty.value, discard }
  forms.add(form)
  onScopeDispose(() => {
    forms.delete(form)
  })

  onBeforeRouteLeave(async () => (await ask([form])) !== null)

  // Another record on the same page, such as another contact opened from the command palette: the
  // page stays and shows it, so the text that was not sent is dropped once the user chose to leave.
  onBeforeRouteUpdate(async () => {
    const leave = await ask([form])
    leave?.()

    return leave !== null
  })

  useEventListener(window, 'beforeunload', (event: BeforeUnloadEvent) => {
    if (isDirty.value) {
      event.preventDefault()
    }
  })

  return { isDirty, snapshot, reset, release, follow }
}
