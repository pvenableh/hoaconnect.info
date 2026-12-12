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

defineProps<{ lead: LeadView | null; busy?: boolean }>();
const emit = defineEmits<{ status: [id: string, status: "resolved" | "open"] }>();
const open = defineModel<boolean>("open", { default: false });
</script>

<template>
  <AppBottomSheet v-model:open="open" :title="lead?.name ?? 'Lead'" :description="lead ? `${lead.source} · ${lead.received}` : ''" :detents="['medium', 'large']" :confirm-discard="false">
    <div v-if="lead" class="space-y-4 py-2" data-testid="lead-sheet">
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
        :disabled="busy"
        data-testid="lead-handled"
        @click="emit('status', lead.id, 'resolved')"
      >
        <Icon name="lucide:check" class="size-4 mr-1.5" aria-hidden="true" />Mark handled
      </AppButton>
      <AppButton
        v-else-if="lead"
        type="button"
        variant="outline"
        class="w-full"
        :disabled="busy"
        data-testid="lead-reopen"
        @click="emit('status', lead.id, 'open')"
      >
        Reopen
      </AppButton>
    </template>
  </AppBottomSheet>
</template>
