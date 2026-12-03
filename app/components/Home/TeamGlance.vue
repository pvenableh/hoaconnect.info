<script setup lang="ts">
/** HomeTeamGlance — band 2 for a team member: progress Ring and the week's due strip. */
import { overdueTaskCount, teamProgress, weekStrip, type HomeTask } from "#core/shared/home/board-team-home";

// `loading`: until the first read answers, "0 of 0" and an empty week would be false.
const props = defineProps<{ tasks: HomeTask[]; loading?: boolean }>();
const progress = computed(() => teamProgress(props.tasks));
const week = computed(() => weekStrip(props.tasks, new Date()));
const overdue = computed(() => overdueTaskCount(props.tasks, new Date().toISOString().slice(0, 10)));
const dueThisWeek = computed(() => week.value.reduce((n, d) => n + d.due, 0));
// A row of dots alone read as a clear week while three tasks sat overdue.
const weekNote = computed(() => {
  const parts = [dueThisWeek.value ? `${dueThisWeek.value} due` : "Nothing due"];
  if (overdue.value) parts.push(`${overdue.value} overdue`);
  return parts.join(" · ");
});
</script>

<template>
  <div class="space-y-3" data-testid="home-team-glance">
    <h2 class="t-eyebrow">At a glance</h2>
    <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <!-- Laid out as the Paid this year card: the ring centres itself (mx-auto), the wrapper keeps it beside its label. -->
      <AppCard class="flex-row items-center gap-4 p-4" data-testid="home-team-ring">
        <div class="shrink-0">
          <AppChartRing :value="loading ? 0 : progress.done" :max="progress.total || 1" :size="84" label="Tasks done" />
        </div>
        <div>
          <p class="text-sm font-medium t-text">Tasks done</p>
          <p class="text-xs t-text-muted">{{ loading ? "Loading…" : `${progress.done} of ${progress.total}` }}</p>
        </div>
      </AppCard>
      <AppCard class="gap-0 p-4" data-testid="home-week-strip">
        <div class="mb-2 flex items-baseline justify-between gap-3">
          <p class="text-sm font-medium t-text">This week</p>
          <p v-if="!loading" class="text-xs t-text-muted" data-testid="home-week-note">{{ weekNote }}</p>
        </div>
        <div class="grid grid-cols-7 gap-1 text-center">
          <div v-for="d in week" :key="d.date">
            <p class="text-xs t-text-muted">{{ d.label }}</p>
            <p class="text-sm font-medium" :class="d.due ? 't-text' : 't-text-muted'" :title="`${d.due} due`">{{ d.due || "·" }}</p>
          </div>
        </div>
      </AppCard>
    </div>
  </div>
</template>
