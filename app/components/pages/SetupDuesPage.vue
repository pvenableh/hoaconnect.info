<!--
  Setup › Dues: the community's first dues schedule. The recurring list and
  Dues wizard from Payments (Recurring tab), on the setup step frame
  (Setup/StepFrame.vue), with none of the desk's charges, collections or reports.
-->
<script setup lang="ts">
import type { DuesGroup, ScheduleListRow } from "#core/shared/billing/schedule-group";

const money = useMoneyReads();
const { selectedOrgId } = await useSelectedOrg();
const frame = ref<{ refresh: () => Promise<void> } | null>(null);

const { data: scheduleRead, refresh, status } = useAsyncData(
  () => `setup-dues-${selectedOrgId.value}`,
  async () => {
    if (!selectedOrgId.value) return { schedules: [], quickbooksLeads: false };
    return money.readSchedules(selectedOrgId.value, { limit: 200 });
  },
  { watch: [selectedOrgId], server: false },
);
const schedules = computed(() => (scheduleRead.value?.schedules ?? []) as unknown as ScheduleListRow[]);
const quickbooksLeads = computed(() => scheduleRead.value?.quickbooksLeads === true);

const wizard = ref<{ open: boolean; edit: DuesGroup | null }>({ open: false, edit: null });
const openWizard = (edit: DuesGroup | null = null) => (wizard.value = { open: true, edit });

async function changed() {
  await Promise.all([refresh(), frame.value?.refresh()]);
}
</script>

<template>
  <SetupStepFrame
    ref="frame"
    step="dues"
    guide="dues"
    title="Dues"
    description="Set what each home pays, how often, and which fund it goes to. Charges start on the date you choose."
  >
    <ClientOnly>
      <p v-if="quickbooksLeads" role="status" class="rounded-xl border p-3 text-sm t-text-muted">
        QuickBooks leads this community's invoices, so dues are set up in QuickBooks. Nothing here bills while it does.
      </p>
      <DuesRecurringList
        :org-id="selectedOrgId"
        :schedules="schedules"
        :can-bill="true"
        :quickbooks-leads="quickbooksLeads"
        :loading="status === 'idle' || status === 'pending'"
        @setup="openWizard()"
        @edit="(g: DuesGroup) => openWizard(g)"
        @changed="changed"
      />
      <DuesWizard v-model:open="wizard.open" :org-id="selectedOrgId" :edit="wizard.edit" @saved="changed" />
      <template #fallback>
        <div class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading dues" /></div>
      </template>
    </ClientOnly>
  </SetupStepFrame>
</template>
