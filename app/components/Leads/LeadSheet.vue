<!--
  LeadsLeadSheet — a website lead on a phone (docs/plan-ux-rollout.md W11.5,
  2.9 "Queues": leads have no swipe; Call · Text · Email live in the record).
  A lead has no route of its own, so it opens as a sheet: who, Call · Text ·
  Email (AppContactActions), what they asked about and when, their message,
  and Mark handled / Reopen. Reads nothing; the page owns the write.
-->
<script lang="ts">
import type { StatusOption } from "~/components/App/header-types";

/** A lead is new until someone has dealt with it; the page's cards use these too. */
export const LEAD_STATUS: (StatusOption & { value: "open" | "resolved" })[] = [
  { value: "open", label: "New", tone: "warn" },
  { value: "resolved", label: "Handled", tone: "good" },
];
</script>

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
// The dot by the name changes it and leaves the lead open.
const dot = useSaving();
const pickStatus = (value: string) =>
  dot.run(async () => {
    if (props.lead) await props.save(props.lead.id, value === "resolved" ? "resolved" : "open");
  });
</script>

<template>
  <AppBottomSheet v-model:open="open" :title="lead?.name ?? 'Lead'" :description="lead ? `${lead.source} · ${lead.received}` : ''" :detents="['medium', 'large']" :confirm-discard="false">
    <template #header="{ titleId, descId }">
      <div class="flex items-center gap-2">
        <AppStatusPicker
          v-if="lead"
          :model-value="lead.handled ? 'resolved' : 'open'"
          :options="LEAD_STATUS"
          noun="lead"
          :saving="dot.is()"
          data-testid="lead-status"
          @update:model-value="pickStatus"
        />
        <h2 :id="titleId" class="type-section">{{ lead?.name ?? "Lead" }}</h2>
      </div>
      <p v-if="lead" :id="descId" class="type-meta">{{ lead.source }} · {{ lead.received }}</p>
    </template>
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
