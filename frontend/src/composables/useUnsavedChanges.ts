import type { MaybeRefOrGetter } from 'vue'
import { useEventListener } from '@vueuse/core'
import { computed, ref, toValue } from 'vue'
import { useI18n } from 'vue-i18n'
import { onBeforeRouteLeave } from 'vue-router'
import { confirmAction } from '@/composables/useConfirm'

/**
 * The warning of every form page: leaving it with changes that were not saved asks first, inside
 * the app (route change) and when the tab is closed or reloaded. The form is dirty while its state
 * differs from its baseline: the form as the page opened it, then as it was last saved. Nothing the
 * user writes is lost without the question, or taken as saved without being sent:
 * - A save takes as saved what it sent: take snapshot() as it sends, and pass it to reset() once
 *   the save is back, so what was written meanwhile still counts as a change.
 * - Defaults that arrive after the page opened, such as those of options that load, are not
 *   changes: apply them to the form and to a snapshot() taken as it opened, and pass that to reset().
 * - A form that opens another page once saved takes no typing while its save is on its way: its
 *   fields are disabled, which shows.
 * When the page is done with the form, because it was issued, deleted or saved on its way to a page
 * of its own, call release() instead: the warning stays off, since nothing that changes the form
 * after that comes from the user.
 */
export function useUnsavedChanges<T>(source: MaybeRefOrGetter<T>, enabled: MaybeRefOrGetter<boolean> = true) {
  const { t } = useI18n()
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

  onBeforeRouteLeave(async () => {
    if (!isDirty.value) {
      return true
    }

    return confirmAction({
      title: t('unsaved.title'),
      description: t('unsaved.description'),
      confirmLabel: t('unsaved.leave'),
      cancelLabel: t('unsaved.stay'),
      variant: 'destructive',
    })
  })

  useEventListener(window, 'beforeunload', (event: BeforeUnloadEvent) => {
    if (isDirty.value) {
      event.preventDefault()
    }
  })

  return { isDirty, snapshot, reset, release }
}
