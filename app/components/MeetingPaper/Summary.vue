<script setup lang="ts">
/**
 * What the minutes show that nobody types (docs/plan-meeting-papers.md §4):
 * "Decisions at a glance", gathered from the Decisions callouts below, and
 * attendance, from the meeting's attendees. Read-only; each says where it comes from.
 */
import type { PaperBlock } from "#core/shared/meetings/paper/blocks";
import { gatherDecisions, resultText } from "#core/shared/meetings/paper/decisions";
import { attendanceLabel, attendanceSummary, type AttendeeInput } from "#core/shared/meetings/paper/attendance";

import { QUORUM_CHOICES, quorumOf, quorumText } from "#core/shared/meetings/paper/quorum";

const props = defineProps<{
  blocks: readonly PaperBlock[];
  attendees: readonly AttendeeInput[];
  meetingHref?: string | null;
  /** The meeting's recorded quorum ("met", "not_met", or null for not recorded). */
  quorum?: string | null;
  /** Saving it is a write of its own: the page decides. */
  savingQuorum?: boolean;
  /** The minutes are signed: changing the quorum or who attended withdraws the signature, and says so first. */
  signed?: boolean;
}>();
defineEmits<{ "set-quorum": [value: "met" | "not_met" | null] }>();

const quorum = computed(() => quorumOf(props.quorum));
const quorumLine = computed(() => quorumText(props.quorum));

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
      <p v-if="quorumLine" class="text-sm font-semibold t-text" data-testid="summary-quorum">{{ quorumLine }}</p>
      <div role="group" aria-labelledby="summary-quorum-label" class="space-y-1.5 pt-1" data-testid="quorum-choice">
        <p id="summary-quorum-label" class="type-meta">Quorum, as you record it. Your bylaws say what makes one; nothing is worked out from who attended.</p>
        <p v-if="signed" class="type-meta font-medium" data-testid="quorum-signed-note">These minutes are signed. Changing the quorum, or who attended, withdraws the signature. Nobody is told.</p>
        <div class="flex flex-wrap gap-2">
          <AppButton
            v-for="c in QUORUM_CHOICES"
            :key="c.label"
            type="button"
            size="sm"
            :variant="quorum === c.value ? 'default' : 'outline'"
            :aria-pressed="quorum === c.value"
            :disabled="savingQuorum"
            @click="quorum !== c.value && $emit('set-quorum', c.value)"
          >{{ c.label }}</AppButton>
        </div>
      </div>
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
  background: var(--theme-bg-tertiary);
}
</style>
