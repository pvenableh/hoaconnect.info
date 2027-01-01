<!--
  ProjectStory — what happened on a project, in order (docs/spec-project-story.md
  §5): each step with its date, its note, what was paid, the meeting it was
  decided at and its papers. A finished project reads from start to end; one
  under way opens around where it stands, with Show All for the rest.
-->
<script setup lang="ts">
import type { ProjectRow } from "#core/app/composables/useProjects";
import { EVENT_TYPE_META, type ProjectEventRow } from "#core/app/composables/useProjectEvents";
import { projectFileOut, type ProjectFile } from "#core/shared/projects/files";
import { paidByStep } from "#core/shared/projects/payments";
import { timelineWindow } from "#core/shared/projects/resident-view";
import { projectSteps, viewerDay } from "#core/shared/projects/steps";
import { dollars } from "./dollars";

const props = defineProps<{ project: ProjectRow }>();
const emit = defineEmits<{ open: [stepId: string | null] }>();

const { buildOrgPath } = useOrgNavigation();
const SHOWN = 6;

const paid = computed(() => paidByStep(props.project.payments));
const steps = computed(() =>
  projectSteps((props.project.events ?? []) as ProjectEventRow[], viewerDay()).map((s) => {
    const type = (s.event.type as string) || "phase";
    const meeting = s.event.meeting && typeof s.event.meeting === "object" ? s.event.meeting : null;
    return {
      ...s,
      status: s.event.status,
      // Most steps are phases, which says nothing to a reader.
      kind: type === "phase" ? null : (EVENT_TYPE_META[type]?.label ?? null),
      paid: paid.value.get(s.id) ?? 0,
      cost: Number(s.event.cost_amount) || 0,
      meeting,
      files: (s.event.files ?? []).map(projectFileOut).filter((f): f is ProjectFile => !!f),
    };
  })
);
const finished = computed(() => props.project.status === "completed");
const showAll = ref(false);
const around = computed(() => timelineWindow(steps.value, SHOWN));
const shown = computed(() => (showAll.value || finished.value ? steps.value : around.value.shown));
</script>

<template>
  <section class="ios-card p-4 lg:p-5" aria-labelledby="project-story" data-testid="project-story">
    <div class="mb-4 flex items-center justify-between gap-3">
      <h2 id="project-story" class="type-card">{{ finished ? "What Happened" : "Timeline" }}</h2>
      <ActionButton link variant="primary" class="text-xs" icon="lucide:plus" @click="emit('open', null)">Add Step</ActionButton>
    </div>

      <!-- allow-bare-empty: a note inside one overview card, with Add Step beside its title, not a page empty state -->
    <p v-if="!steps.length" class="text-sm t-text-muted">No steps yet. Add what has to happen, or what already did, and when.</p>

    <ol v-else>
      <li v-for="(s, i) in shown" :key="s.id" class="relative flex gap-3 pb-5 last:pb-0" data-testid="story-step">
        <span v-if="i < shown.length - 1" aria-hidden="true" class="absolute bottom-0 left-[9px] top-6 w-px bg-[var(--theme-border-primary)]" />
        <span class="story-mark mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full" :data-state="s.state" role="img" :aria-label="s.stateLabel || 'Not started'">
          <Icon v-if="s.state === 'done'" name="lucide:check" class="size-3" aria-hidden="true" />
        </span>
        <div class="min-w-0 flex-1">
          <p class="flex flex-wrap items-baseline gap-x-2 text-xs t-text-muted">
            <span class="tabular-nums">{{ s.dates || "No date" }}</span>
            <span v-if="s.kind">{{ s.kind }}</span>
            <span v-if="s.state !== 'done' && s.stateLabel && s.dates" :class="s.state === 'late' ? 'font-medium text-destructive' : ''">{{ s.stateLabel }}</span>
            <span v-if="s.approvalLabel">{{ s.approvalLabel }}</span>
          </p>
          <div class="flex items-baseline justify-between gap-3">
            <!-- allow-raw-button: the step's name opens it -->
            <!-- allow-shape: text alone; the corners only show in its focus ring -->
            <button type="button" class="min-w-0 rounded text-left text-sm font-medium t-text hover:underline t-focus-ring" @click="emit('open', s.id)">{{ s.title }}</button>
            <span v-if="s.paid || s.cost" class="shrink-0 text-sm font-medium tabular-nums t-text" data-testid="story-amount">
              {{ dollars(s.paid || s.cost) }}<span class="sr-only">{{ s.paid ? " paid" : " cost" }}</span>
            </span>
          </div>
          <p v-if="s.event.description" class="mt-0.5 whitespace-pre-line text-sm t-text-secondary">{{ s.event.description }}</p>
          <ul v-if="s.meeting || s.files.length" class="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs">
            <li v-if="s.meeting" class="min-w-0">
              <NuxtLink :to="buildOrgPath(`/admin/meetings/${s.meeting.id}/minutes`)" class="inline-flex max-w-full items-center gap-1 t-accent-app hover:underline">
                <Icon name="lucide:users" class="size-3.5 shrink-0" aria-hidden="true" /><span class="truncate">{{ s.meeting.title || "Meeting" }}</span>
              </NuxtLink>
            </li>
            <li v-for="f in s.files" :key="f.id" class="min-w-0">
              <a :href="f.url" target="_blank" rel="noopener" class="inline-flex max-w-full items-center gap-1 t-accent-app hover:underline">
                <Icon :name="f.isImage ? 'lucide:image' : 'lucide:file-text'" class="size-3.5 shrink-0" aria-hidden="true" /><span class="truncate">{{ f.filename || "File" }}</span>
              </a>
            </li>
          </ul>
        </div>
      </li>
    </ol>

    <AppButton v-if="around.hidden && !finished" variant="ghost" size="sm" class="mt-3" @click="showAll = !showAll">
      {{ showAll ? "Show Less" : `Show All ${steps.length} Steps` }}
    </AppButton>
  </section>
</template>

<style scoped>
.story-mark {
  border: 2px solid var(--theme-text-muted);
  background: var(--theme-bg-elevated);
}
.story-mark[data-state="done"] {
  border-color: var(--success);
  background: var(--success);
  color: var(--success-foreground);
}
.story-mark[data-state="late"] {
  border-color: var(--destructive);
}
.story-mark[data-state="current"] {
  border-color: var(--info);
  background: var(--info);
}
</style>
