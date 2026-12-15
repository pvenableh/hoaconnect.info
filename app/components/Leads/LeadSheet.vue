<!--
  LeadsLeadSheet — a website lead on a phone (docs/plan-ux-rollout.md W11.5,
  2.9 "Queues": leads have no swipe; Call · Text · Email live in the record).
  A lead has no route of its own, so it opens as a sheet: who, Call · Text ·
  Email (AppContactActions), what they asked about and when, their message,
  and Mark handled / Reopen. Reads nothing; the page owns the write.
-->
<script setup lang="ts">
export interface LeadView {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  source: string;
  received: string;
  message: string | null;
  handled: boolean;
}

const props = defineProps<{
  lead: LeadView | null;
  /** Writes the status and answers whether it worked; the page says what went wrong. */
  save: (id: string, status: "resolved" | "open") => Promise<unknown>;
}>();
const open = defineModel<boolean>("open", { default: false });

const saving = useSaving();
const setStatus = (status: "resolved" | "open") =>
  saving.run(async () => {
    if (props.lead && (await props.save(props.lead.id, status))) open.value = false;
  });
</script>

<template>
  <AppBottomSheet v-model:open="open" :title="lead?.name ?? 'Lead'" :description="lead ? `${lead.source} · ${lead.received}` : ''" :detents="['medium', 'large']" :confirm-discard="false">
    <div v-if="lead" :ref="saving.root" class="space-y-4 py-2" data-testid="lead-sheet">
      <AppContactActions :name="lead.name" :phone="lead.phone" :email="lead.email" />
      <AppGroupedList as="dl">
        <AppGroupedField label="Status" :value="lead.handled ? 'Handled' : 'New'" />
        <AppGroupedField v-if="lead.email" label="Email" :value="lead.email" />
        <AppGroupedField v-if="lead.phone" label="Phone" :value="lead.phone" />
        <AppGroupedField label="About" :value="lead.source" />
        <AppGroupedField label="Received" :value="lead.received" />
      </AppGroupedList>
      <p v-if="lead.message" class="text-sm t-text-secondary whitespace-pre-wrap" data-testid="lead-message">{{ lead.message }}</p>
    </div>
    <template #footer>
      <AppButton
        v-if="lead && !lead.handled"
        type="button"
        class="w-full"
        :saving="saving.is()"
        data-testid="lead-handled"
        @click="setStatus('resolved')"
      >
        <Icon name="lucide:check" class="size-4 mr-1.5" aria-hidden="true" />Mark handled
      </AppButton>
      <AppButton
        v-else-if="lead"
        type="button"
        variant="outline"
        class="w-full"
        :saving="saving.is()"
        data-testid="lead-reopen"
        @click="setStatus('open')"
      >
        Reopen
      </AppButton>
    </template>
  </AppBottomSheet>
</template>
