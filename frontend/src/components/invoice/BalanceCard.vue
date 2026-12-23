<script setup lang="ts">
import type { Invoice, RelatedNote } from '@/api/types'
import type { DataTableColumn } from '@/components/data-table/types'
import { BanIcon, FileMinusIcon, FilePlusIcon } from '@lucide/vue'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import DataTable from '@/components/data-table/DataTable.vue'
import FormSection from '@/components/FormSection.vue'
import StatusBadge from '@/components/StatusBadge.vue'
import { Button } from '@/components/ui/button'
import { useReference } from '@/composables/useReference'
import { useSession } from '@/composables/useSession'
import { DOCUMENT_ROUTES } from '@/lib/documents'
import { formatMoney } from '@/lib/format'
import { electronicGroup } from '@/lib/status'

/**
 * Balance and related documents of an accepted invoice: total, credited, debited and balance, all
 * calculated by the API from the notes the local DIAN simulator accepted; its notes; and the
 * actions that create them. Void opens a credit note for all that is left to credit, with the void
 * concept chosen, after a confirmation. A voided invoice takes no more notes, so it has no actions.
 */
const props = defineProps<{
  invoice: Invoice
}>()

const { t } = useI18n()

const noteColumns = computed<DataTableColumn[]>(() => [
  { key: 'number', label: t('notes.balance.columns.number') },
  { key: 'concept', label: t('notes.balance.columns.concept') },
  { key: 'total', label: t('notes.balance.columns.total'), align: 'right' },
  { key: 'status', label: t('notes.balance.columns.status') },
])
const router = useRouter()
const { can } = useSession()
const { label } = useReference()

const balance = computed(() => props.invoice.balance ?? null)
const notes = computed(() => props.invoice.related_notes ?? [])
const voided = computed(() => props.invoice.balance_status === 'voided')
const canCorrect = computed(() => can('manage-documents') && !voided.value)
// Less than one peso left counts as credited in full.
const canCredit = computed(() => canCorrect.value && balance.value?.can_credit === true)
const hasPending = computed(() => Number(balance.value?.pending_credits ?? '0') > 0)

const voidOpen = ref(false)

function conceptOf(note: RelatedNote): string {
  if (!note.reason_code) {
    return '—'
  }

  return label(note.type === 'credit_note' ? 'creditNoteConcepts' : 'debitNoteConcepts', note.reason_code)
}

function create(type: 'credit_note' | 'debit_note', voidInvoice = false): void {
  void router.push({
    name: DOCUMENT_ROUTES[type].create,
    query: { invoice: props.invoice.id, ...(voidInvoice ? { void: '1' } : {}) },
  })
}

/** Confirmed in the dialog: opens the credit note that voids the invoice. */
function confirmVoid(): void {
  voidOpen.value = false
  create('credit_note', true)
}
</script>

<template>
  <FormSection :title="t('notes.balance.title')" :description="t('notes.balance.description')">
    <div class="grid gap-5">
      <!-- Each box is as wide as its label and its amount, which stays on one line: the boxes that do not fit side by side
        go on to the next line. -->
      <dl v-if="balance" class="flex flex-wrap gap-3">
        <div class="grid min-w-max flex-1 gap-0.5 rounded-lg bg-muted/50 p-3">
          <dt class="text-xs text-muted-foreground">{{ t('notes.balance.total') }}</dt>
          <dd class="font-medium whitespace-nowrap tabular-nums">{{ formatMoney(balance.total) }}</dd>
        </div>
        <div class="grid min-w-max flex-1 gap-0.5 rounded-lg bg-muted/50 p-3">
          <dt class="text-xs text-muted-foreground">{{ t('notes.balance.credited') }}</dt>
          <dd class="font-medium whitespace-nowrap tabular-nums">{{ formatMoney(balance.credited) }}</dd>
        </div>
        <div class="grid min-w-max flex-1 gap-0.5 rounded-lg bg-muted/50 p-3">
          <dt class="text-xs text-muted-foreground">{{ t('notes.balance.debited') }}</dt>
          <dd class="font-medium whitespace-nowrap tabular-nums">{{ formatMoney(balance.debited) }}</dd>
        </div>
        <div class="grid min-w-max flex-1 gap-0.5 rounded-lg bg-muted/50 p-3">
          <dt class="text-xs text-muted-foreground">{{ t('notes.balance.balance') }}</dt>
          <dd class="font-semibold whitespace-nowrap tabular-nums">{{ formatMoney(balance.balance) }}</dd>
        </div>
      </dl>

      <p v-if="balance && !voided" class="-mt-2 text-xs text-muted-foreground">
        {{ t('notes.balance.remaining', { amount: formatMoney(balance.remaining_to_credit) }) }}
        <template v-if="hasPending">· {{ t('notes.balance.pending', { amount: formatMoney(balance.pending_credits) }) }}</template>
      </p>
      <p v-if="voided" class="-mt-2 text-sm text-muted-foreground">{{ t('notes.balance.voided') }}</p>

      <div class="grid gap-2">
        <p class="text-sm font-medium">{{ t('notes.balance.notes') }}</p>
        <DataTable :columns="noteColumns" :rows="notes" :empty-title="t('notes.balance.noNotes')">
          <template #cell-number="{ row }">
            <span class="whitespace-nowrap">
              <RouterLink :to="{ name: DOCUMENT_ROUTES[row.type].detail, params: { id: row.id } }" class="font-medium tabular-nums hover:underline">
                {{ row.full_number ?? t('invoices.draft') }}
              </RouterLink>
              <span class="block text-xs text-muted-foreground">{{ t(`notes.one.${row.type}`) }}</span>
            </span>
          </template>
          <template #cell-concept="{ row }">
            <span class="block max-w-64 truncate" :title="conceptOf(row)">{{ conceptOf(row) }}</span>
          </template>
          <template #cell-total="{ row }">
            <span class="whitespace-nowrap tabular-nums">{{ row.type === 'credit_note' ? '−' : '+' }} {{ formatMoney(row.payable_amount) }}</span>
          </template>
          <template #cell-status="{ row }">
            <StatusBadge v-if="row.electronic_status" domain="electronic" :status="electronicGroup(row.electronic_status)" />
            <StatusBadge v-else domain="document" :status="row.status" />
          </template>
        </DataTable>
      </div>

      <div v-if="canCorrect" class="flex flex-wrap gap-2">
        <Button variant="outline" :disabled="!canCredit" @click="create('credit_note')">
          <FileMinusIcon />
          {{ t('notes.balance.createCredit') }}
        </Button>
        <Button variant="outline" :disabled="!canCredit" @click="voidOpen = true">
          <BanIcon />
          {{ t('notes.balance.void') }}
        </Button>
        <Button variant="outline" @click="create('debit_note')">
          <FilePlusIcon />
          {{ t('notes.balance.createDebit') }}
        </Button>
      </div>
    </div>

    <ConfirmDialog
      v-model:open="voidOpen"
      :title="t('notes.balance.voidTitle', { number: invoice.full_number })"
      :description="t('notes.balance.voidDescription', { amount: formatMoney(balance?.remaining_to_credit ?? '0') })"
      :confirm-label="t('notes.balance.voidConfirm')"
      @confirm="confirmVoid"
    />
  </FormSection>
</template>
