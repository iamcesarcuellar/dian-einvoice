<script setup lang="ts">
import type { DocumentTaxSubtotal, DocumentTotals, DocumentWithholdingAmount } from '@/api/types'
import { useI18n } from 'vue-i18n'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatDeduction, formatMoney, formatPercent } from '@/lib/format'

/** Totals of a document as the API calculated them, which the panel only formats. */
withDefaults(
  defineProps<{
    totals: DocumentTotals | null
    taxes: DocumentTaxSubtotal[]
    withholdings: DocumentWithholdingAmount[]
    pending?: boolean
    /** Shown instead of the totals, such as when the draft has invalid values. */
    notice?: string | null
  }>(),
  {
    pending: false,
    notice: null,
  },
)

const { t } = useI18n()

function money(value: string | undefined): string {
  return formatMoney(value || '0')
}
</script>

<template>
  <Card>
    <CardHeader class="flex items-center justify-between gap-2">
      <CardTitle>{{ t('invoices.totals.title') }}</CardTitle>
      <span v-if="pending" class="text-xs text-muted-foreground" role="status">{{ t('invoices.totals.calculating') }}</span>
    </CardHeader>
    <CardContent>
      <p v-if="notice" class="text-sm text-muted-foreground">{{ notice }}</p>

      <!-- Each amount stays whole on its line: when it does not fit beside its label, it goes on to the next line. A label
        takes its lines as blocks, not as a grid, whose items may be narrower than their words (main.css): so the label is
        never narrower than its longest word, and the amount moves before the label is squeezed. -->
      <dl v-else class="grid gap-2.5 text-sm">
        <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
          <dt class="flex-1 text-muted-foreground">{{ t('invoices.totals.subtotal') }}</dt>
          <dd class="ml-auto whitespace-nowrap tabular-nums">{{ money(totals?.subtotal_amount) }}</dd>
        </div>
        <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
          <dt class="flex-1 text-muted-foreground">{{ t('invoices.totals.discounts') }}</dt>
          <dd class="ml-auto whitespace-nowrap tabular-nums">{{ formatDeduction(totals?.discount_total) }}</dd>
        </div>
        <div v-for="tax in taxes" :key="`${tax.dian_code}-${tax.rate}`" class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
          <dt class="flex-1 text-muted-foreground">
            <span class="block">{{ tax.name }} {{ formatPercent(tax.rate) }}</span>
            <span class="block text-xs">{{ t('invoices.totals.on', { base: money(tax.taxable_amount) }) }}</span>
          </dt>
          <dd class="ml-auto whitespace-nowrap tabular-nums">{{ money(tax.tax_amount) }}</dd>
        </div>
        <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-t pt-2.5 font-semibold">
          <dt class="flex-1">{{ t('invoices.totals.total') }}</dt>
          <dd class="ml-auto whitespace-nowrap tabular-nums">{{ money(totals?.payable_amount) }}</dd>
        </div>
        <div
          v-for="withholding in withholdings"
          :key="withholding.withholding_id ?? withholding.name"
          class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5"
        >
          <dt class="flex-1 text-muted-foreground">
            <span class="block">{{ withholding.name }}</span>
            <span class="block text-xs">{{ t('invoices.totals.on', { base: money(withholding.base_amount) }) }}</span>
          </dt>
          <dd class="ml-auto whitespace-nowrap tabular-nums">{{ formatDeduction(withholding.amount) }}</dd>
        </div>
        <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-t pt-2.5 text-base font-semibold">
          <dt class="flex-1">{{ t('invoices.totals.netToReceive') }}</dt>
          <dd class="ml-auto whitespace-nowrap text-primary tabular-nums">{{ money(totals?.amount_due) }}</dd>
        </div>
      </dl>
    </CardContent>
  </Card>
</template>
