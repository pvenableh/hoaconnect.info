<script setup lang="ts">
/**
 * One line under a past meeting's agenda or minutes, for whoever works
 * meetings: the paper is missing, or someone said it is not available
 * (core/shared/meetings/missing-papers.ts). Nothing when neither is so.
 */
import type { MeetingPaper } from "#core/shared/meetings/missing-papers";

defineProps<{ paper: MeetingPaper; state: "missing" | "unavailable" | null; saving?: boolean }>();
defineEmits<{ set: [unavailable: boolean] }>();
</script>

<template>
  <div v-if="state" class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1" :data-testid="`meeting-${paper}-missing`">
    <p class="type-meta">
      <template v-if="state === 'missing'">
        <Icon name="lucide:triangle-alert" class="size-3.5 inline -mt-0.5 mr-1" aria-hidden="true" />This meeting has no {{ paper }}. Write {{ paper === "agenda" ? "it" : "them" }}, or attach the file below and label it {{ paper === "agenda" ? "Agenda" : "Minutes" }}.
      </template>
      <template v-else>Marked not available.</template>
    </p>
    <AppButton type="button" variant="ghost" size="sm" :saving="saving" saving-label="Saving…" @click="$emit('set', state === 'missing')">
      {{ state === "missing" ? "Not available" : "Undo" }}
    </AppButton>
  </div>
</template>
