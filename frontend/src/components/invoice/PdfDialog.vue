<script setup lang="ts">
import type { Invoice } from '@/api/types'
import { DownloadIcon } from '@lucide/vue'
import { useQuery } from '@tanstack/vue-query'
import { computed, onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { documentsApi } from '@/api/resources'
import FormError from '@/components/FormError.vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DOCUMENT_RESOURCES } from '@/lib/documents'
import { tenantKey } from '@/lib/query'
import { useSessionStore } from '@/stores/session'

/**
 * The PDF of an invoice in the viewer of the browser. The API needs the session and the company
 * header, so the PDF is fetched as a Blob and shown from an object URL, released when it changes.
 */
const props = defineProps<{
  invoice: Invoice
}>()

const emit = defineEmits<{
  download: []
}>()

const open = defineModel<boolean>('open', { required: true })

const { t } = useI18n()
const session = useSessionStore()

const sha256 = computed(() => props.invoice.delivery?.files?.pdf?.sha256 ?? null)

const {
  data: pdf,
  error,
  isLoading,
} = useQuery({
  queryKey: computed(() => tenantKey(session.currentCompanyId, DOCUMENT_RESOURCES[props.invoice.type], 'pdf', props.invoice.id, sha256.value)),
  queryFn: () => documentsApi(props.invoice.type).pdf(props.invoice.id),
  enabled: computed(() => open.value && sha256.value !== null),
  staleTime: Number.POSITIVE_INFINITY,
})

/**
 * PDF open parameters in the fragment of the URL, so the document opens readable: without the
 * panel of thumbnails and fitted to the width. navpanes and view are Adobe's, which Chromium reads;
 * pagemode and zoom are those of PDF.js, the viewer of Firefox. A viewer ignores the ones it does
 * not know, as Safari does all of them.
 */
const VIEWER = 'navpanes=0&view=FitH&pagemode=none&zoom=page-width'

const url = computed(() => (pdf.value ? URL.createObjectURL(pdf.value) : null))
const viewerUrl = computed(() => (url.value ? `${url.value}#${VIEWER}` : null))

watch(url, (_, previous) => {
  if (previous) {
    URL.revokeObjectURL(previous)
  }
})

onBeforeUnmount(() => {
  if (url.value) {
    URL.revokeObjectURL(url.value)
  }
})
</script>

<template>
  <Dialog v-model:open="open">
    <!-- As tall as the screen allows, with a margin of 1 rem above and below: the viewer takes every pixel the title and the buttons leave. -->
    <DialogContent class="grid h-[calc(100dvh-2rem)] max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-5xl">
      <DialogHeader>
        <DialogTitle>{{ t('invoices.delivery.pdfTitle', { number: invoice.full_number }) }}</DialogTitle>
        <DialogDescription>{{
          invoice.type === 'invoice' ? t('invoices.delivery.pdfDescription') : t(`notes.delivery.pdfDescription.${invoice.type}`)
        }}</DialogDescription>
      </DialogHeader>

      <div class="flex min-h-0 flex-col gap-3">
        <FormError :error="error" />
        <p v-if="isLoading" class="text-muted-foreground">{{ t('common.loading') }}</p>
        <iframe
          v-else-if="viewerUrl"
          :src="viewerUrl"
          :title="
            invoice.type === 'invoice'
              ? t('invoices.delivery.pdfFrame', { number: invoice.full_number })
              : t(`notes.delivery.pdfFrame.${invoice.type}`, { number: invoice.full_number })
          "
          class="min-h-0 w-full flex-1 rounded-lg border bg-muted/40"
        />
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" @click="open = false">{{ t('common.close') }}</Button>
        <Button type="button" @click="emit('download')">
          <DownloadIcon />
          {{ t('invoices.delivery.downloadPdf') }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
