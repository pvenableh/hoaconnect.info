<!--
  ProjectCard — compact project summary for the board + list. Shows title,
  team chip, assignee avatars, and milestone/task/request counts. Clicking
  opens the project workspace (or a slide-over when `panel` is set).
-->
<script setup lang="ts">
import type { ProjectRow } from "#core/app/composables/useProjects";
import { PROJECT_STATUS_META } from "#core/app/composables/useProjects";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { isProjectOverdue } from "#core/shared/home/team-queue";
import { phaseWords } from "#core/shared/projects/phases";

const props = defineProps<{
  project: ProjectRow;
  draggable?: boolean;
  /** On the board the column already names the status; don't say it again on the card. */
  hideStatus?: boolean;
}>();

const emit = defineEmits<{ (e: "open", project: ProjectRow, ev: MouseEvent): void }>();

const teamName = computed(() =>
  typeof props.project.team === "object" && props.project.team ? props.project.team.name : null
);
const teamColor = computed(() =>
  typeof props.project.team === "object" && props.project.team ? props.project.team.color : null
);

const assignees = computed(() => {
  const list = props.project.assigned_to || [];
  return list
    .map((a) => (typeof a.directus_users_id === "object" ? a.directus_users_id : null))
    .filter(Boolean)
    .slice(0, 4) as { id: string; first_name?: string; last_name?: string; avatar?: string | null }[];
});

const counts = computed(() => ({
  events: props.project.events?.length || 0,
  tasks: props.project.tasks?.length || 0,
  requests: props.project.requests?.length || 0,
}));

const statusMeta = computed(() => PROJECT_STATUS_META[(props.project.status as string) || "planning"]);

// A due date is a calendar day, shown as written: `new Date("2026-11-27")` read
// as Nov 26 west of UTC (core/shared/calendar-day.ts).
const fmtDate = (s: string | null | undefined) => (s ? formatCalendarDay(s, { month: "short", day: "numeric" }) : null);
// Overdue by the rule the team's Home counts ("1 overdue project").
const overdue = computed(() => isProjectOverdue(props.project, new Date().toISOString().slice(0, 10)));

// Assignees by the community's name for them, not their login's
// (core/shared/members/display-name.ts).
const { nameOf } = useMemberNames();
const initials = (u: { id: string; first_name?: string; last_name?: string }) => {
  const words = nameOf(u, "").split(" ").filter(Boolean);
  return `${words[0]?.[0] || ""}${words.length > 1 ? words[words.length - 1]![0] : ""}`.toUpperCase() || "?";
};
</script>

<template>
  <article
    class="ios-card p-4 cursor-pointer select-none transition-shadow hover:shadow-lg"
    :class="draggable ? 'active:cursor-grabbing' : ''"
    @click="emit('open', project, $event)"
  >
    <div class="flex items-start justify-between gap-2">
      <h3 class="font-semibold t-text leading-snug line-clamp-2">{{ project.title }}</h3>
      <span
        v-if="!hideStatus"
        class="shrink-0 inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
        :style="{
          backgroundColor: `color-mix(in srgb, var(--theme-accent-primary) 12%, transparent)`,
          color: 'var(--theme-accent-primary)',
        }"
      >
        {{ statusMeta?.label }}
      </span>
    </div>

    <p v-if="project.description" class="mt-1 text-sm t-text-muted line-clamp-2">{{ project.description }}</p>

    <div v-if="teamName" class="mt-2 flex items-center gap-1.5">
      <span class="w-2 h-2 rounded-full" :style="{ backgroundColor: teamColor || 'var(--theme-accent-primary)' }" />
      <span class="text-xs t-text-secondary">{{ teamName }}</span>
    </div>

    <div class="mt-3 flex items-center justify-between gap-2">
      <!-- counts -->
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs t-text-muted">
        <span v-if="counts.events" class="inline-flex items-center gap-1">
          <Icon name="lucide:flag" class="w-3.5 h-3.5" />{{ counts.events }}
        </span>
        <span v-if="counts.tasks" class="inline-flex items-center gap-1">
          <Icon name="lucide:check-circle" class="w-3.5 h-3.5" />{{ counts.tasks }}
        </span>
        <span v-if="counts.requests" class="inline-flex items-center gap-1">
          <Icon name="lucide:clipboard-list" class="w-3.5 h-3.5" />{{ counts.requests }}
        </span>
        <span v-if="phaseWords(project.children)" class="inline-flex items-center gap-1" data-testid="project-card-phases">
          <Icon name="lucide:layers" class="w-3.5 h-3.5" aria-hidden="true" />{{ phaseWords(project.children) }}
        </span>
        <span v-if="fmtDate(project.due_date)" class="inline-flex items-center gap-1" :class="{ 'font-medium text-destructive': overdue }" data-testid="project-card-due">
          <Icon name="lucide:calendar" class="w-3.5 h-3.5" />{{ fmtDate(project.due_date) }}<template v-if="overdue"> · Overdue</template>
        </span>
      </div>

      <!-- assignees -->
      <div v-if="assignees.length" class="flex -space-x-2">
        <span
          v-for="u in assignees"
          :key="u.id"
          class="w-6 h-6 rounded-full ring-2 ring-[var(--theme-bg-elevated)] flex items-center justify-center text-[10px] font-semibold overflow-hidden"
          :style="{ backgroundColor: 'color-mix(in srgb, var(--theme-accent-primary) 16%, transparent)', color: 'var(--theme-accent-primary)' }"
          :title="nameOf(u, '')"
        >
          <img v-if="u.avatar" :src="`/api/directus/assets/${u.avatar}?key=thumb-sm`" class="w-full h-full object-cover" alt="" />
          <template v-else>{{ initials(u) }}</template>
        </span>
      </div>
    </div>
  </article>
</template>
