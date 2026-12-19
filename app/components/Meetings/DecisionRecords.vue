<script setup lang="ts">
/**
 * A meeting's decision records (`hoa_director_minutes`), listed beside its minutes and never merged with them
 * (spec-community-simple §7 point 7): the paper is the association's minutes, a decision record is the tally of
 * the steps the board decided in the room. An admin opens each record; a seat reads the list.
 */
import type { MinutesListRow } from "#core/app/composables/useBoardroomMinutes";

defineProps<{
  records: MinutesListRow[];
  /** The decision-record page base, for an admin; absent for a seat. */
  hrefBase?: string;
}>();

const tally = (r: MinutesListRow) => (r.stats ? `${r.stats.done} of ${r.stats.total} steps done` : null);
const when = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : null);
</script>

<template>
  <div v-if="records.length" data-testid="meeting-decision-records">
    <h4 class="type-micro t-text-secondary mb-1">Decision records</h4>
    <ul class="space-y-1 text-sm">
      <li v-for="r in records" :key="r.id" class="flex flex-wrap items-baseline gap-x-2">
        <NuxtLink v-if="hrefBase" :to="`${hrefBase}/${r.id}`" class="app-hit t-accent-app underline">{{ r.title || "Decision record" }}</NuxtLink>
        <span v-else class="t-text">{{ r.title || "Decision record" }}</span>
        <span class="type-meta">{{ [when(r.dateCreated), tally(r)].filter(Boolean).join(" · ") }}</span>
      </li>
    </ul>
    <p class="type-meta mt-1">What the board decided with the assistant. The minutes above are the meeting's record.</p>
  </div>
</template>
