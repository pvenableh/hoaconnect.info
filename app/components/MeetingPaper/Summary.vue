<script setup lang="ts">
/**
 * What the minutes show that nobody types (docs/plan-meeting-papers.md §4):
 * "Decisions at a glance", gathered from the Decisions callouts below, and
 * attendance, from the meeting's attendees. Read-only; each says where it comes from.
 */
import type { PaperBlock } from "#core/shared/meetings/paper/blocks";
import { gatherDecisions, resultText } from "#core/shared/meetings/paper/decisions";
import { attendanceLabel, attendanceSummary, type AttendeeInput } from "#core/shared/meetings/paper/attendance";

const props = defineProps<{ blocks: readonly PaperBlock[]; attendees: readonly AttendeeInput[]; meetingHref?: string | null }>();

const decisions = computed(() => gatherDecisions(props.blocks));
const attendance = computed(() => attendanceSummary(props.attendees));
const groups = computed(() => [
  { key: "present", label: "Present", lines: attendance.value.present },
  { key: "proxy", label: "By proxy", lines: attendance.value.proxy },
  { key: "excused", label: "Excused", lines: attendance.value.excused },
  { key: "absent", label: "Absent", lines: attendance.value.absent },
].filter((g) => g.lines.length));
</script>

<template>
  <div class="grid grid-cols-1 gap-4 md:grid-cols-2" data-testid="paper-summary">
    <section class="summary-box space-y-2" aria-labelledby="summary-glance">
      <h2 id="summary-glance" class="type-card">Decisions at a glance</h2>
      <ul v-if="decisions.length" class="space-y-1.5 text-sm" role="list" data-testid="summary-decisions">
        <li v-for="d in decisions" :key="d.id" class="flex flex-wrap items-baseline justify-between gap-x-3">
          <span class="min-w-0 [overflow-wrap:anywhere] t-text">{{ d.decision || "(no decision text yet)" }}</span>
          <span class="font-semibold t-text">{{ resultText(d) || "No result recorded" }}</span>
        </li>
      </ul>
      <p v-else class="type-meta">Nothing yet. Decisions you add as callouts are gathered here, and lead the minutes for members.</p>
    </section>

    <section class="summary-box space-y-2" aria-labelledby="summary-attendance">
      <h2 id="summary-attendance" class="type-card">Attendance</h2>
      <dl v-if="groups.length" class="space-y-1.5 text-sm" data-testid="summary-attendance">
        <div v-for="g in groups" :key="g.key">
          <dt class="type-meta">{{ g.label }} ({{ g.lines.length }})</dt>
          <dd class="t-text [overflow-wrap:anywhere]">{{ g.lines.map(attendanceLabel).join(", ") }}</dd>
        </div>
      </dl>
      <p v-else class="type-meta">No attendance recorded for this meeting.</p>
      <p class="type-meta">
        Taken from the meeting's attendees.
        <NuxtLink v-if="meetingHref" class="underline" :to="meetingHref">Change who attended there.</NuxtLink>
      </p>
    </section>
  </div>
</template>

<style scoped>
.summary-box {
  border-left: 4px solid var(--primary);
  border-radius: 0.5rem;
  padding: 0.75rem;
  background: var(--theme-bg-subtle, transparent);
}
</style>
