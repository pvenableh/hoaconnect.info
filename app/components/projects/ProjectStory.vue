<!--
  ProjectStory — what happened on a project, in order (docs/spec-project-story.md
  §5): each step with its date, its note, what was paid, the meeting it was
  decided at and its papers. Read down the page or across it, newest or oldest
  first; each reader's choice is remembered. A list starts newest first, and
  across starts at the beginning, as a timeline is read. One under way opens
  around where it stands, with Show All for the rest. A project with phases
  tells theirs in the same story: each step names its phase, and one phase can be
  read alone.
-->
<script setup lang="ts">
import { useResizeObserver } from "@vueuse/core";
import type { ProjectRow } from "#core/app/composables/useProjects";
import { EVENT_TYPE_META, type ProjectEventRow } from "#core/app/composables/useProjectEvents";
import { projectFileOut, type ProjectFile } from "#core/shared/projects/files";
import { paidByStep } from "#core/shared/projects/payments";
import { WHOLE_PROJECT, livePhases, wholePayments, wholeSteps } from "#core/shared/projects/phases";
import { timelineWindow } from "#core/shared/projects/resident-view";
import { newestFirst, viewerDay } from "#core/shared/projects/steps";
import { dollars } from "./dollars";

const props = defineProps<{ project: ProjectRow }>();
const layout = defineModel<"list" | "across">("layout", { default: "list" });
const emit = defineEmits<{ open: [stepId: string | null, phaseId?: string] }>();

const { buildOrgPath } = useOrgNavigation();
const SHOWN = 6;

const paid = computed(() => paidByStep(wholePayments(props.project)));
/** Which phase is read: "all", "own" (steps of the whole project), or a phase's id. */
const only = ref("all");
const choices = computed(() => {
  const phases = livePhases(props.project.phases).filter((p) => p.events?.length);
  if (!phases.length) return [];
  return [
    { value: "all", label: "Every phase" },
    ...(props.project.events?.length ? [{ value: "own", label: WHOLE_PROJECT }] : []),
    ...phases.map((p) => ({ value: p.id, label: p.title || "Untitled phase" })),
  ];
});
watch(choices, (list) => {
  if (only.value !== "all" && !list.some((c) => c.value === only.value)) only.value = "all";
});
const every = computed(() => wholeSteps<ProjectEventRow>(props.project, viewerDay()));
const steps = computed(() =>
  every.value.filter((s) => only.value === "all" || (s.phase?.id ?? "own") === only.value).map((s) => {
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

const LAYOUTS = [
  { value: "list", label: "List", icon: "lucide:list" },
  { value: "across", label: "Across", icon: "lucide:move-horizontal" },
];
const across = computed(() => layout.value === "across");
const keep = { maxAge: 31536000, sameSite: "lax" } as const;
const listOrder = useCookie<"new" | "old">("project-story-list", { ...keep, default: () => "new" });
const acrossOrder = useCookie<"new" | "old">("project-story-across", { ...keep, default: () => "old" });
const newest = computed(() => (across.value ? acrossOrder : listOrder).value === "new");
function flip() {
  (across.value ? acrossOrder : listOrder).value = newest.value ? "old" : "new";
}
const shown = computed(() => {
  const list = showAll.value || finished.value ? steps.value : around.value.shown;
  return newest.value ? newestFirst(list) : list;
});

/** Across: which way there is more to see. */
const track = ref<HTMLElement | null>(null);
const more = ref({ back: false, on: false });
function measure() {
  const el = track.value;
  more.value = { back: !!el && el.scrollLeft > 4, on: !!el && el.scrollLeft + el.clientWidth < el.scrollWidth - 4 };
}
useResizeObserver(track, measure);
watch([across, newest, () => shown.value.length], async () => {
  await nextTick();
  track.value?.scrollTo({ left: 0, behavior: "instant" });
  measure();
});
function slide(by: number) {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  track.value?.scrollBy({ left: by * track.value.clientWidth * 0.8, behavior: still ? "instant" : "smooth" });
}
const FILES_ACROSS = 2;
</script>

<template>
  <section class="ios-card p-4 lg:p-5" aria-labelledby="project-story" data-testid="project-story">
    <div class="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
      <h2 id="project-story" class="type-card">{{ finished ? "What Happened" : "Timeline" }}</h2>
      <ActionButton link variant="primary" class="ml-auto text-xs" :class="steps.length > 1 ? 'sm:order-last sm:ml-0' : ''" icon="lucide:plus" @click="emit('open', null)">Add Step</ActionButton>
      <Select v-if="choices.length" v-model="only">
        <AppSelectTrigger class="w-full sm:w-52" aria-label="Which phase's steps" data-testid="story-phase"><SelectValue /></AppSelectTrigger>
        <AppSelectContent>
          <SelectItem v-for="c in choices" :key="c.value" :value="c.value">{{ c.label }}</SelectItem>
        </AppSelectContent>
      </Select>
      <div v-if="steps.length > 1" class="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
        <AppSegmentedControl :model-value="layout" :items="LAYOUTS" size="sm" label="Show the steps" @update:model-value="(v: string) => (layout = v as 'list' | 'across')" />
        <ActionButton icon="lucide:arrow-up-down" :title="newest ? 'Newest first. Switch to oldest first' : 'Oldest first. Switch to newest first'" data-testid="story-order" @click="flip">{{ newest ? "Newest First" : "Oldest First" }}</ActionButton>
        <template v-if="across">
          <ActionButton circle class="ml-auto sm:ml-0" icon="lucide:chevron-left" title="Earlier in the row" :disabled="!more.back" @click="slide(-1)" />
          <ActionButton circle icon="lucide:chevron-right" title="Further along the row" :disabled="!more.on" @click="slide(1)" />
        </template>
      </div>
    </div>

      <!-- allow-bare-empty: a note inside one overview card, with Add Step beside its title, not a page empty state -->
    <p v-if="!steps.length" class="text-sm t-text-muted">No steps yet. Add what has to happen, or what already did, and when.</p>

    <ol v-else ref="track" :class="across ? 'story-row -mx-4 flex snap-x overflow-x-auto px-4 pb-2 lg:-mx-5 lg:px-5' : ''" :tabindex="across ? 0 : undefined" :aria-label="across ? 'Steps, scroll sideways' : undefined" @scroll.passive="measure">
      <li v-for="(s, i) in shown" :key="s.id" class="relative flex" :class="across ? 'w-64 shrink-0 snap-start flex-col gap-2 pr-6' : 'gap-3 pb-5 last:pb-0'" data-testid="story-step">
        <span v-if="i < shown.length - 1" aria-hidden="true" class="absolute bg-[var(--theme-border-primary)]" :class="across ? 'left-6 right-1 top-[11px] h-px' : 'bottom-0 left-[9px] top-6 w-px'" />
        <span class="story-mark mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full" :data-state="s.state" role="img" :aria-label="s.stateLabel || 'Not started'">
          <Icon v-if="s.state === 'done'" name="lucide:check" class="size-3" aria-hidden="true" />
        </span>
        <div class="min-w-0 flex-1">
          <p class="flex flex-wrap items-baseline gap-x-2 text-xs t-text-muted">
            <span class="tabular-nums">{{ s.dates || "No date" }}</span>
            <span v-if="s.phase && only === 'all'" class="t-text-secondary" data-testid="story-step-phase">{{ s.phase.title }}</span>
            <span v-if="s.kind">{{ s.kind }}</span>
            <span v-if="s.state !== 'done' && s.stateLabel && s.dates" :class="s.state === 'late' ? 'font-medium text-destructive' : ''">{{ s.stateLabel }}</span>
            <span v-if="s.approvalLabel">{{ s.approvalLabel }}</span>
          </p>
          <div class="flex items-baseline justify-between gap-3">
            <!-- allow-raw-button: the step's name opens it -->
            <!-- allow-shape: text alone; the corners only show in its focus ring -->
            <button type="button" class="min-w-0 rounded text-left text-sm font-medium t-text hover:underline t-focus-ring" @click="emit('open', s.id, s.phase?.id)">{{ s.title }}</button>
            <span v-if="s.paid || s.cost" class="shrink-0 text-sm font-medium tabular-nums t-text" data-testid="story-amount">
              {{ dollars(s.paid || s.cost) }}<span class="sr-only">{{ s.paid ? " paid" : " cost" }}</span>
            </span>
          </div>
          <p v-if="s.event.description" class="mt-0.5 whitespace-pre-line text-sm t-text-secondary" :class="across ? 'line-clamp-4' : ''">{{ s.event.description }}</p>
          <ul v-if="s.meeting || s.files.length" class="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs">
            <li v-if="s.meeting" class="min-w-0">
              <NuxtLink :to="buildOrgPath(`/admin/meetings/${s.meeting.id}/minutes`)" class="inline-flex max-w-full items-center gap-1 t-accent-app hover:underline">
                <Icon name="lucide:users" class="size-3.5 shrink-0" aria-hidden="true" /><span class="truncate">{{ s.meeting.title || "Meeting" }}</span>
              </NuxtLink>
            </li>
            <li v-for="f in across ? s.files.slice(0, FILES_ACROSS) : s.files" :key="f.id" class="min-w-0">
              <a :href="f.url" target="_blank" rel="noopener" class="inline-flex max-w-full items-center gap-1 t-accent-app hover:underline">
                <Icon :name="f.isImage ? 'lucide:image' : 'lucide:file-text'" class="size-3.5 shrink-0" aria-hidden="true" /><span class="truncate">{{ f.filename || "File" }}</span>
              </a>
            </li>
            <li v-if="across && s.files.length > FILES_ACROSS" class="t-text-muted">{{ s.files.length - FILES_ACROSS }} more</li>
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
.story-row {
  scroll-padding-inline: 1.25rem;
  scrollbar-width: thin;
}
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
