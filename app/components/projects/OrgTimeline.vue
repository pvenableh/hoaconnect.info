<!--
  OrgTimeline: every project on one calendar, drawn like a single project's
  timeline (ProjectSteps, simple): a list of projects with thin lines beside it.
  A row is one project: its line runs from its first day to its last, each step
  is a dot on it, and all of it wears the project's status colour. A row, a line
  or a dot opens the project.
-->
<script setup lang="ts">
import type { ProjectRow } from "#core/app/composables/useProjects";
import { useProjects, PROJECT_STATUS_META } from "#core/app/composables/useProjects";
import { isProjectOverdue } from "#core/shared/home/team-queue";
import { longFinished, projectLanes } from "#core/shared/projects/lanes";
import { axisDay, stepAxis, viewerDay } from "#core/shared/projects/steps";

const emit = defineEmits<{ (e: "open", id: string): void }>();
const { timeline } = useProjects();

const ROW_H = 56;
const HEAD_H = 48;
/** A long calendar scrolls at this scale; a short one spreads out to fill the pane. */
const MIN_PX = 6;
const MAX_PX = 40;
/** Room a dot's label needs beside it; with less, it goes on the other side. */
const LABEL_W = 260;

// Keyed and watched on the org. This is the DEFAULT view for any community with
// a schedule, so a property manager switching orgs would otherwise sit looking
// at the previous community's projects under the new community's name.
const selectedOrgId = useScreenOrgId();
const { data: projects, pending } = await useAsyncData(`org-timeline-${selectedOrgId.value}`, () => timeline(), {
  watch: [selectedOrgId],
  server: false,
  default: () => [] as ProjectRow[],
});

const today = viewerDay();
// Projects finished long ago would stretch the calendar over years: they stay on
// the board and the list, unless they are all there is.
const allLanes = computed(() => projectLanes((projects.value ?? []) as (ProjectRow & { events?: any[] })[], today));
const recent = computed(() => allLanes.value.filter((l) => !longFinished(l.project, l.end, today)));
const showToday = computed(() => recent.value.length > 0 || !allLanes.value.length);
const lanes = computed(() => (showToday.value ? recent.value : allLanes.value));
const older = computed(() => allLanes.value.length - lanes.value.length);
const statusOf = (p: ProjectRow) => PROJECT_STATUS_META[(p.status as string) || "planning"] ?? PROJECT_STATUS_META.planning!;

// ── The calendar ─────────────────────────────────────────────────────────────
const paneRef = ref<HTMLElement | null>(null);
const paneWidth = ref(0);
const axis = computed(() => stepAxis(lanes.value, today, showToday.value));
const px = computed(() => Math.min(MAX_PX, Math.max(MIN_PX, paneWidth.value / axis.value.days)));
const width = computed(() => axis.value.days * px.value);
/** The middle of a day's column: lines, dots and today all sit on it. */
const xOf = (day: string) => (axisDay(axis.value, day) + 0.5) * px.value;
const todayX = computed(() => xOf(today));

/** The Mondays' dates, less one that "Today" would sit on top of. */
const weekLabels = computed(() => axis.value.weeks.filter((w) => !showToday.value || Math.abs((w.at + 0.5) * px.value - todayX.value) >= 30));
/** "December", "Dec" when only a few of its days are drawn, nothing for a sliver. */
const monthLabel = (m: { label: string; days: number }) => {
  const room = m.days * px.value;
  return room >= 100 ? m.label : room >= 36 ? m.label.slice(0, 3) : "";
};
const flips = (x: number) => x + LABEL_W > width.value && x > LABEL_W;

let observer: ResizeObserver | null = null;
let scrolled = false;
async function measure() {
  const el = paneRef.value;
  if (!el?.clientWidth) return;
  paneWidth.value = el.clientWidth;
  if (scrolled) return;
  scrolled = true;
  await nextTick();
  el.scrollLeft = !showToday.value ? 0 : Math.max(0, todayX.value - el.clientWidth / 3);
}
watch(paneRef, (el) => {
  observer?.disconnect();
  observer = null;
  if (!el) return;
  void measure();
  if (typeof ResizeObserver === "undefined") return;
  observer = new ResizeObserver(() => void measure());
  observer.observe(el);
}, { flush: "post" });
onBeforeUnmount(() => observer?.disconnect());

const hovered = ref<string | null>(null);
</script>

<template>
  <div>
    <!-- allow-hydration-pending: mounted only after someone picks the Timeline view (admin/projects starts on Board), so it never hydrates. -->
    <div v-if="pending" class="py-16 flex justify-center"><div class="spinner-ios" /></div>

    <div v-else-if="!lanes.length" class="ios-card p-12 text-center">
      <div class="w-14 h-14 rounded-full t-bg-subtle flex items-center justify-center mx-auto mb-3">
        <Icon name="lucide:gantt-chart" class="w-7 h-7 t-text-muted" />
      </div>
      <p class="t-text-secondary font-medium">Nothing scheduled yet</p>
      <p class="t-text-muted text-sm mt-1">Add start/due dates or steps to see projects on the timeline.</p>
    </div>

    <div v-else class="ios-card overflow-hidden" data-testid="org-timeline">
      <div class="flex">
        <!-- The projects -->
        <div class="w-[38%] min-w-[280px] shrink-0 border-r border-[var(--theme-border-light)]">
          <div
            class="flex items-end justify-between border-b border-[var(--theme-border-light)] px-3 pb-1.5 text-xs t-text-muted"
            :style="{ height: HEAD_H + 'px' }"
          >
            <span>Project</span>
            <span>Dates</span>
          </div>
          <ul>
            <li v-for="l in lanes" :key="l.id">
              <!-- allow-raw-button: the whole row opens the project -->
              <button
                type="button"
                data-project-row
                :data-tone="statusOf(l.project).dot"
                class="flex w-full items-center gap-3 border-b border-[var(--theme-border-light)] px-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--theme-accent-primary)]"
                :class="hovered === l.id ? 't-bg-subtle' : ''"
                :style="{ height: ROW_H + 'px' }"
                @click="emit('open', l.id)"
                @mouseenter="hovered = l.id"
                @mouseleave="hovered = null"
              >
                <span aria-hidden="true" class="tone-solid shrink-0 rounded-full" :class="l.phaseOf ? 'ml-5 size-2.5' : 'size-3.5'" />
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-sm font-medium leading-5 t-text" :title="l.title">{{ l.title }}</span>
                  <span class="flex min-w-0 gap-2 text-[11px] leading-4 t-text-muted">
                    <span v-if="isProjectOverdue(l.project, today)" class="shrink-0 font-medium text-destructive">Overdue</span>
                    <span v-if="l.total" class="shrink-0 tabular-nums">{{ l.done }} of {{ l.total }} {{ l.total === 1 ? "step" : "steps" }} done</span>
                    <span v-if="l.phaseOf" class="truncate" :title="l.phaseOf">Phase of {{ l.phaseOf }}</span>
                    <span v-else-if="l.from" class="truncate" :title="l.from">From: {{ l.from }}</span>
                  </span>
                </span>
                <span class="flex shrink-0 flex-col items-end gap-0.5">
                  <span class="whitespace-nowrap text-xs leading-4 tabular-nums t-text-secondary">{{ l.dates }}</span>
                  <span class="tone-ink whitespace-nowrap text-[11px] font-medium leading-4">{{ statusOf(l.project).label }}</span>
                </span>
              </button>
            </li>
          </ul>
        </div>

        <!-- The chart: the rows say the same in words, and open the same projects -->
        <div ref="paneRef" data-chart aria-hidden="true" class="isolate min-w-0 flex-1 overflow-x-auto">
          <div class="relative min-w-full" :style="{ width: width + 'px' }">
            <div class="relative border-b border-[var(--theme-border-light)]" :style="{ height: HEAD_H + 'px' }">
              <div
                v-for="m in axis.months"
                :key="m.key"
                class="absolute top-0 h-6 border-l border-[var(--theme-border-light)]"
                :style="{ left: m.at * px + 'px', width: m.days * px + 'px' }"
              >
                <span class="sticky left-0 inline-block whitespace-nowrap px-1.5 text-xs font-medium leading-6 t-text-secondary">{{ monthLabel(m) }}</span>
              </div>
              <span
                v-for="w in weekLabels"
                :key="w.at"
                class="absolute bottom-0 -translate-x-1/2 text-[11px] leading-6 tabular-nums t-text-muted"
                :style="{ left: (w.at + 0.5) * px + 'px' }"
              >{{ w.label }}</span>
              <span
                v-if="showToday"
                class="absolute bottom-0 -translate-x-1/2 t-bg-elevated px-1 text-[11px] font-semibold leading-6 t-text"
                :style="{ left: todayX + 'px' }"
              >Today</span>
            </div>

            <div class="relative">
              <div
                v-for="l in lanes"
                :key="l.id"
                data-lane
                :data-tone="statusOf(l.project).dot"
                class="relative cursor-pointer border-b border-[var(--theme-border-light)]"
                :class="hovered === l.id ? 't-bg-subtle' : ''"
                :style="{ height: ROW_H + 'px' }"
                @click="emit('open', l.id)"
                @mouseenter="hovered = l.id"
                @mouseleave="hovered = null"
              >
                <!-- One day and no step on it: a dot of its own. -->
                <span
                  v-if="l.start !== l.end || !l.dots.length"
                  data-line
                  class="tone-solid absolute top-1/2 z-[2] -translate-y-1/2 rounded-full"
                  :class="l.start === l.end ? 'size-3 -translate-x-1/2' : 'h-1.5'"
                  :style="{ left: xOf(l.start) + 'px', width: l.start === l.end ? undefined : xOf(l.end) - xOf(l.start) + 'px' }"
                />
                <span
                  v-for="d in l.dots"
                  :key="d.id"
                  data-dot
                  class="group absolute top-1/2 z-[3] grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center hover:z-[4]"
                  :style="{ left: xOf(d.day) + 'px' }"
                >
                  <span class="tone-solid timeline-dot size-3 rounded-full" />
                  <span
                    class="pointer-events-none absolute top-0 hidden max-w-[240px] truncate whitespace-nowrap rounded-md border border-[var(--theme-border-secondary)] t-bg-elevated px-2 text-xs leading-[22px] t-text group-hover:block"
                    :class="flips(xOf(d.day)) ? 'right-full mr-1' : 'left-full ml-1'"
                  >{{ d.dates }} · {{ d.title }}</span>
                </span>
              </div>

              <!-- Behind the lines: Mondays and today -->
              <div class="pointer-events-none absolute inset-0">
                <span
                  v-for="w in axis.weeks"
                  :key="w.at"
                  class="absolute inset-y-0 w-px bg-[var(--theme-border-light)]"
                  :style="{ left: w.at * px + 'px' }"
                />
                <span
                  v-if="showToday"
                  data-today-line
                  class="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-[var(--theme-text-primary)]"
                  :style="{ left: todayX + 'px' }"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <p v-if="older" class="mt-2 px-1 text-sm t-text-muted" data-testid="timeline-older">
      {{ older === 1 ? "1 project that finished earlier is" : `${older} projects that finished earlier are` }} on the Board and List.
    </p>
  </div>
</template>

<style scoped>
/* A project's status colour, as its dot beside the title wears it (AppStatusPicker). */
[data-tone] {
  --tone: var(--theme-text-muted);
}
[data-tone="good"] {
  --tone: var(--success);
}
[data-tone="warn"] {
  --tone: var(--warning);
}
[data-tone="info"] {
  --tone: var(--info);
}
[data-tone="violet"] {
  --tone: var(--tint-violet-ink);
}
.tone-solid {
  background: var(--tone);
}
.tone-ink {
  color: color-mix(in srgb, var(--tone) 65%, var(--theme-text-primary));
}
/* A rim of the card, so a dot reads on its own line and beside its neighbour. */
.timeline-dot {
  box-shadow: 0 0 0 2px var(--theme-bg-elevated);
}
</style>
