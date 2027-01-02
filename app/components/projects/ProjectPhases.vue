<!--
  ProjectPhases — the phases a large project is made of (docs/plan-nested-projects.md
  §4): each with where it stands, when, and what was paid against its budget. A row
  opens the phase, which is a project of its own.
-->
<script setup lang="ts">
import type { ProjectRow } from "#core/app/composables/useProjects";
import { PROJECT_STATUS_META } from "#core/app/composables/useProjects";
import { isProjectOverdue } from "#core/shared/home/team-queue";
import { projectCost } from "#core/shared/projects/payments";
import { phaseWords } from "#core/shared/projects/phases";
import { stepDates, viewerDay } from "#core/shared/projects/steps";
import { dollars } from "./dollars";

const props = defineProps<{ project: ProjectRow }>();
const emit = defineEmits<{ add: []; "move-in": [] }>();

const { buildOrgPath } = useOrgNavigation();
const today = viewerDay();

const rows = computed(() =>
  // Without their figures, each phase is still listed by name.
  ((props.project.phases ?? props.project.children ?? []) as ProjectRow[]).map((p) => {
    const read = !!props.project.phases;
    const { paid, budget, over } = projectCost(p);
    const end = (p.status === "completed" ? p.completion_date : p.due_date) || null;
    const start = p.start_date || end;
    return {
      id: p.id,
      title: p.title || "Untitled phase",
      meta: PROJECT_STATUS_META[(p.status as string) || "planning"] ?? PROJECT_STATUS_META.planning!,
      dates: start ? stepDates(start, end && end >= start ? end : start, today) : "",
      overdue: isProjectOverdue(p, today),
      hidden: !!props.project.member_visible && !p.member_visible,
      money: !read ? null : budget ? `${dollars(paid)} of ${dollars(budget)}` : paid ? `${dollars(paid)} paid, no budget` : "No budget yet",
      over: (over ?? 0) > 0 ? `${dollars(over)} over` : null,
      share: budget ? Math.min(100, (paid / budget) * 100) : null,
    };
  })
);
</script>

<template>
  <section class="ios-card p-4 lg:p-5" aria-labelledby="project-phases" data-testid="project-phases">
    <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h2 id="project-phases" class="type-card">Phases</h2>
      <span class="text-sm t-text-muted">{{ phaseWords(project.children) }}</span>
      <span class="ml-auto flex gap-4">
        <ActionButton link variant="primary" class="text-xs" data-testid="phase-move-in" @click="emit('move-in')">Move One In</ActionButton>
        <ActionButton link variant="primary" class="text-xs" icon="lucide:plus" data-testid="phase-add" @click="emit('add')">Add Phase</ActionButton>
      </span>
    </div>
    <p v-if="project.phases === null" class="mt-2 text-sm text-destructive" data-testid="phases-unread">What the phases cost didn't load, so the figures here are for the shared costs only. Reload the page to try again.</p>
    <ul class="mt-2 divide-y divide-[var(--theme-border-light)]">
      <li v-for="p in rows" :key="p.id">
        <NuxtLink :to="buildOrgPath(`/admin/projects/${p.id}`)" class="group grid gap-x-4 gap-y-1 rounded py-3 t-focus-ring sm:grid-cols-[minmax(0,1fr)_14rem] sm:items-center" data-testid="phase-row">
          <span class="flex min-w-0 items-start gap-2.5">
            <span class="phase-dot mt-1.5 size-2.5 shrink-0 rounded-full" :data-tone="p.meta.dot" aria-hidden="true" />
            <span class="min-w-0">
              <span class="block text-sm font-medium t-text group-hover:underline">{{ p.title }}</span>
              <span class="flex flex-wrap gap-x-2 text-xs t-text-muted">
                <span>{{ p.meta.label }}</span>
                <span v-if="p.dates" class="tabular-nums">{{ p.dates }}</span>
                <span v-if="p.overdue" class="font-medium text-destructive">Overdue</span>
                <span v-if="p.hidden" class="inline-flex items-center gap-1"><Icon name="lucide:eye-off" class="size-3.5" aria-hidden="true" />Hidden from residents</span>
              </span>
            </span>
          </span>
          <span v-if="p.money" class="block pl-5 sm:pl-0">
            <span class="flex flex-wrap items-baseline justify-between gap-x-2 text-sm tabular-nums t-text">
              {{ p.money }}<span v-if="p.over" class="text-xs text-destructive">{{ p.over }}</span>
            </span>
            <span v-if="p.share !== null" aria-hidden="true" class="mt-1 block h-1.5 overflow-hidden rounded-full t-bg-subtle">
              <span class="block h-full rounded-full" :class="p.over ? 'bg-destructive' : 'bg-success'" :style="{ width: `${p.share}%` }" />
            </span>
          </span>
        </NuxtLink>
      </li>
    </ul>
  </section>
</template>

<style scoped>
/* The status colour, as beside a project's title. */
.phase-dot {
  background: var(--theme-text-muted);
}
.phase-dot[data-tone="good"] {
  background: var(--success);
}
.phase-dot[data-tone="warn"] {
  background: var(--warning);
}
.phase-dot[data-tone="info"] {
  background: var(--info);
}
.phase-dot[data-tone="violet"] {
  background: var(--tint-violet-ink);
}
</style>
