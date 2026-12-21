<!--
  Setup › Payment setup: payouts, dues, late fees and who pays the processing
  fee. The Payment settings form on the setup step frame (Setup/StepFrame.vue).
  The route is closed with payments off (registry `payment-setup`); should the
  row say off anyway (switched in another tab), the page says so and points at
  Features rather than showing a form for nothing.
-->
<script setup lang="ts">
import { featureOn } from "#core/shared/finance/levels";

const { selectedOrgId } = await useSelectedOrg();
const { organization, pending, updated } = useSettingsOrganization(selectedOrgId);
const { buildOrgPath } = useOrgNavigation();
const frame = ref<{ refresh: () => Promise<void> } | null>(null);
const paymentsOn = computed(() => featureOn((organization.value as any)?.modules, "payments"));

function saved(org: any) {
  updated(org, "Payment settings saved");
  frame.value?.refresh();
}
</script>

<template>
  <SetupStepFrame
    ref="frame"
    step="payouts"
    guide="payment-setup"
    title="Payment setup"
    description="Connect payouts so residents can pay online, and set dues, late fees and who pays the processing fee."
  >
    <!-- Browser-only: the row is read in the browser, so a server copy drew nothing. -->
    <ClientOnly>
      <div v-if="!organization" class="py-16 flex justify-center">
        <span v-if="pending" class="spinner-ios" role="status" aria-label="Loading payment settings" />
      </div>
      <template v-else-if="organization">
        <SettingsPaymentSettingsForm v-if="paymentsOn" :organization="organization" @updated="saved" />
        <div v-else class="ios-card">
          <AppEmptyState icon="lucide:credit-card" title="Payments are off" description="Turn on Payments in Features to let residents pay online." size="sm">
            <template #actions>
              <AppButton as-child variant="outline"><NuxtLink :to="buildOrgPath('/admin/settings/features')">Open Features</NuxtLink></AppButton>
            </template>
          </AppEmptyState>
        </div>
      </template>
      <template #fallback>
        <div class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading payment settings" /></div>
      </template>
    </ClientOnly>
  </SetupStepFrame>
</template>
