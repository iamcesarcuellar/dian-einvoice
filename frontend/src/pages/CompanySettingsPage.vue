<script setup lang="ts">
import type { Me } from '@/api/types'
import { InfoIcon } from '@lucide/vue'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { companiesApi } from '@/api/companies'
import CompanyFields from '@/components/company/CompanyFields.vue'
import { companyFormFrom, emptyCompanyForm, toCompanyInput } from '@/components/company/companyForm'
import FormError from '@/components/FormError.vue'
import FormField from '@/components/FormField.vue'
import FormSection from '@/components/FormSection.vue'
import SelectInput from '@/components/SelectInput.vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useFormMutation } from '@/composables/useFormMutation'
import { useSession } from '@/composables/useSession'
import { useUnsavedChanges } from '@/composables/useUnsavedChanges'
import { LANGUAGES } from '@/i18n'
import { queryKeys } from '@/lib/query'

const { t } = useI18n()
const queryClient = useQueryClient()
const { currentCompany } = useSession()

// Follows the company switcher: changing company loads that company here.
const companyId = computed(() => currentCompany.value?.id ?? '')

const { data: company } = useQuery({
  queryKey: computed(() => queryKeys.company(companyId.value)),
  queryFn: () => companiesApi.get(companyId.value),
  enabled: computed(() => companyId.value !== ''),
})

const form = ref(emptyCompanyForm())

// Each language by its own name, as the language menu lists them.
const documentLanguages = computed(() => LANGUAGES.map((language) => ({ value: language, label: t(`languages.${language}`) })))
const canEdit = computed(() => company.value?.permissions?.includes('manage-settings') ?? false)

const unsaved = useUnsavedChanges(form, canEdit)

const { submit, isPending, error, errors, reset } = useFormMutation({
  mutationFn: () => companiesApi.update(companyId.value, toCompanyInput(form.value)),
  success: t('settings.company.saved'),
  onSuccess: (updated) => {
    queryClient.setQueryData(queryKeys.company(updated.id), updated)
    queryClient.setQueryData<Me | null>(queryKeys.me, (me) =>
      me ? { ...me, companies: me.companies.map((item) => (item.id === updated.id ? updated : item)) } : me,
    )
    form.value = companyFormFrom(updated)
    unsaved.reset()
  },
})

// The form shows the stored values, including the check digit computed by the API. The company as
// the form shows it gives the municipality the form sends.
const shown = unsaved.follow(company, (value) => {
  form.value = companyFormFrom(value)
})

watch(companyId, () => {
  reset()
})
</script>

<template>
  <div class="grid max-w-3xl gap-6">
    <div v-if="!company" class="grid gap-4" aria-busy="true">
      <span class="sr-only">{{ t('common.loading') }}</span>
      <Skeleton class="h-56 rounded-xl" />
      <Skeleton class="h-40 rounded-xl" />
    </div>

    <form v-else class="grid gap-6" novalidate @submit.prevent="submit">
      <Alert v-if="!canEdit">
        <InfoIcon />
        <AlertDescription>{{ t('settings.company.readOnly') }}</AlertDescription>
      </Alert>

      <FormError :error="error" />

      <FormSection :title="t('settings.company.identity')" :description="t('settings.company.identityDescription')">
        <CompanyFields v-model="form" section="identity" id-prefix="settings" :errors="errors" :disabled="!canEdit || isPending" />
      </FormSection>

      <FormSection :title="t('settings.company.tax')" :description="t('settings.company.taxDescription')">
        <CompanyFields v-model="form" section="tax" id-prefix="settings" :errors="errors" :disabled="!canEdit || isPending" />
      </FormSection>

      <FormSection :title="t('settings.company.contact')" :description="t('settings.company.contactDescription')">
        <CompanyFields
          v-model="form"
          section="contact"
          id-prefix="settings"
          :municipality="shown?.municipality ?? null"
          :errors="errors"
          :disabled="!canEdit || isPending"
        />
      </FormSection>

      <FormSection :title="t('settings.company.documents')" :description="t('settings.company.documentsDescription')">
        <FormField
          id="settings-document-language"
          :label="t('fields.documentLanguage')"
          :hint="t('fields.documentLanguageHint')"
          :error="errors.document_language?.[0]"
        >
          <SelectInput
            id="settings-document-language"
            v-model="form.document_language"
            :options="documentLanguages"
            :disabled="!canEdit || isPending"
            :invalid="!!errors.document_language"
          />
        </FormField>

        <template v-if="canEdit" #footer>
          <Button type="submit" :disabled="isPending">
            {{ isPending ? t('common.saving') : t('common.save') }}
          </Button>
        </template>
      </FormSection>
    </form>
  </div>
</template>
