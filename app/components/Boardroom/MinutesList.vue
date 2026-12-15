<!--
  BoardroomMinutesList — the Board Room's decision records on a phone
  (docs/plan-ux-rollout.md W11.3): reading the minutes is half of what a board
  member does here away from a desk, so they come as one grouped list, each row
  the record's link (what it was about; scope, tally and author; when), a dot
  for one shared with owners. The desk keeps `BoardroomMinutesStrip`'s cards,
  which the meetings hub shares; the wording here is the strip's.
-->
<script lang="ts">
import type { MinutesListRow } from "#core/app/composables/useBoardroomMinutes";

const SUBJECT_LABEL: Record<string, string> = {
  requests: "Requests",
  money: "Money",
  projects: "Projects",
  community: "Community",
  vendors: "Vendors",
  meetings: "Meetings",
  operations: "Operations",
};

export function minutesTitle(m: MinutesListRow): string {
  return m.title || m.topic || SUBJECT_LABEL[m.subject || ""] || "Working session";
}

export function minutesMeta(m: MinutesListRow): string {
  const parts: string[] = [m.scopeType === "entity" ? "Focused" : "Association-wide"];
  if (m.stats?.total) parts.push(`${m.stats.done} approved of ${m.stats.total}`);
  if (m.authorName) parts.push(m.authorName);
  return parts.join(" · ");
}

/** "just now", "5m ago", "3h ago", then the date. */
export function minutesWhen(iso: string | null, now = Date.now()): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (!isFinite(t)) return "";
  const mins = Math.floor((now - t) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.floor(mins / 60)}h ago`;
  return new Date(iso).toLocaleDateString();
}
</script>

<script setup lang="ts">
defineProps<{
  minutes: MinutesListRow[];
  loading?: boolean;
  /** Org-relative base for the detail route, already built by the caller. */
  hrefBase: string;
}>();
</script>

<template>
  <section aria-labelledby="boardroom-minutes-heading" class="space-y-2" data-testid="boardroom-minutes-list">
    <h2 id="boardroom-minutes-heading" class="type-section">Board Room records</h2>
    <div v-if="loading" class="flex items-center gap-2 text-sm t-text-muted py-4">
      <span class="spinner-ios spinner-ios--sm" /> Loading…
    </div>
    <AppGroupedList
      v-else
      as="ul"
      :empty="!minutes.length"
      empty-icon="lucide:gavel"
      empty-title="Nothing recorded yet"
      empty-description="Records made in the Board Room land here."
    >
      <li v-for="m in minutes" :key="m.id">
        <AppGroupedRow
          :to="`${hrefBase}/${m.id}`"
          :title="minutesTitle(m)"
          :meta="minutesMeta(m)"
          :trailing="minutesWhen(m.dateCreated)"
          :status="m.status === 'shared' ? 'ok' : undefined"
          :status-label="m.status === 'shared' ? 'Shared with owners' : undefined"
        />
      </li>
    </AppGroupedList>
  </section>
</template>
