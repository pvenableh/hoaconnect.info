<!--
  ProjectTimeline: a project's steps, as a list with a chart beside it (phones:
  the list alone). This is the container: it reads the steps, saves a move, and
  asks first when moving one step moves the ones after it. ProjectSteps draws
  them; StepSheet adds and edits one; what a step IS (late, next, undated) is
  decided once, in core/shared/projects/steps.ts.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { ProjectEventRow } from "#core/app/composables/useProjectEvents";
import { useProjectEvents } from "#core/app/composables/useProjectEvents";
import { projectSteps, stepDates, viewerDay } from "#core/shared/projects/steps";
import type { BarPlan } from "#core/shared/projects/timeline";

const props = defineProps<{ projectId: string;
  /** The project's own status: on hold, no step is late. */
  projectStatus?: string | null;
  canWrite?: boolean; compact?: boolean;
  /** The project's files, a step's papers are chosen from. */
  files?: unknown[] | null;
  /** Open this step once the steps are read; `{ id: null }` adds one. */
  askedStep?: { id: string | null } | null;
  /** A step's "Remind us" can be saved. */
  remindersReady?: boolean;
  /** Residents can see the project. */
  shown?: boolean;
}>();
const emit = defineEmits<{ changed: []; opened: [] }>();

const { confirm } = useConfirm();
const { list, update, previewShifts, applyReschedule } = useProjectEvents();

const events = ref<ProjectEventRow[]>([]);
const loading = ref(true);
const failed = ref(false);
/** A reread after a save keeps the steps on screen. */
const firstLoad = useFirstLoad(loading, () => props.projectId);
const saving = useSaving();

const today = viewerDay();
const steps = computed(() => projectSteps(events.value, today, props.projectStatus));
const late = computed(() => steps.value.filter((s) => s.state === "late").length);
const done = computed(() => steps.value.filter((s) => s.state === "done").length);
const summary = computed(() =>
  [`${done.value} of ${steps.value.length} done`, late.value ? `${late.value} late` : null].filter(Boolean).join(" · ")
);

// ── How much the chart draws ─────────────────────────────────────────────────
// Thin lines by default; Details adds the icons, the progress and the lines
// between steps. The choice stays on this device.
const DETAILS_KEY = "project-timeline-details-v1";
const details = ref(false);
onMounted(() => {
  try {
    details.value = localStorage.getItem(DETAILS_KEY) === "1";
  } catch {
    /* storage is off: thin lines */
  }
});
function setDetails(on: boolean) {
  details.value = on;
  try {
    localStorage.setItem(DETAILS_KEY, on ? "1" : "0");
  } catch {
    /* not saved */
  }
}

/** The read under way, so a date change made in the sheet works from what the sheet just saved. */
let reading: Promise<void> = Promise.resolve();
function load() {
  reading = (async () => {
    loading.value = true;
    try {
      events.value = await list(props.projectId);
      failed.value = false;
    } catch {
      // What is on screen stays; with nothing on screen, say so.
      failed.value = !events.value.length;
    } finally {
      loading.value = false;
    }
  })();
  return reading;
}
onMounted(() => {
  void load();
  void openAsked(props.askedStep);
});
watch(() => props.projectId, () => {
  events.value = [];
  void load();
});

// ── The sheet ────────────────────────────────────────────────────────────────
const sheetOpen = ref(false);
const openId = ref<string | null>(null);
const openEvent = computed(() => events.value.find((e) => e.id === openId.value) ?? null);
function openStep(id: string | null) {
  openId.value = id;
  sheetOpen.value = true;
}
async function openAsked(ask: typeof props.askedStep) {
  if (!ask) return;
  await reading;
  if (ask.id === null || events.value.some((e) => e.id === ask.id)) openStep(ask.id);
  emit("opened");
}
watch(() => props.askedStep, openAsked);
function onSheetChanged() {
  void load();
  emit("changed");
}
async function onSheetReschedule(id: string, plan: BarPlan, thenRemind = false) {
  await reading;
  // Its first date: the reminder can only be saved once the date is.
  if (!(await commitPlan(id, plan)) || !thenRemind) return;
  try {
    await update(id, { remind: true });
  } catch {
    /* useProjectEvents said why; the reread shows it off */
  }
  await load();
}

// ── Moving a step ────────────────────────────────────────────────────────────
const withDuration = (rows: ProjectEventRow[], id: string, duration: number) =>
  rows.map((x) => (x.id === id ? { ...x, duration_days: duration } : x));

/**
 * Every date change ends here: a drag, an arrow key or the sheet. One step
 * moves at once, with Undo; when others come after it and move too, it asks
 * first and names each with its new dates.
 */
async function commitPlan(id: string, plan: BarPlan): Promise<boolean> {
  const before = events.value;
  const shifts = previewShifts(before, id, plan.start, plan.duration);
  if (!shifts.length) return false;
  const [own, ...others] = shifts;
  if (others.length) {
    const moved = others.map((s) => `${s.title || "Untitled step"} to ${stepDates(s.newStart, s.newEnd, today)}`).join("; ");
    const ok = await confirm({
      title: `Move ${others.length === 1 ? "the step" : `${others.length} steps`} after this one too?`,
      body: `${own!.title || "This step"} moves to ${stepDates(own!.newStart, own!.newEnd, today)}. That also moves ${moved}.`,
      confirmLabel: `Move ${shifts.length} steps`,
    });
    if (!ok) return false;
  }
  const next = withDuration(before, id, plan.duration);
  const saved = await saving.run("move", async () => {
    // The step stays where it was dropped while it saves, and goes back if it can't.
    events.value = next.map((x) => {
      const s = shifts.find((y) => y.id === x.id);
      return s ? { ...x, event_date: s.newStart, end_date: s.newEnd } : x;
    });
    try {
      await applyReschedule(props.projectId, shifts, next, { quiet: true });
    } catch {
      events.value = before; // applyReschedule said why
      return false;
    }
    await load();
    emit("changed");
    return true;
  });
  if (!saved) return false;
  const back = shifts.map((s) => ({ ...s, newStart: s.oldStart }));
  toast(shifts.length === 1 ? "Dates changed" : `${shifts.length} steps moved`, {
    action: {
      label: "Undo",
      onClick: () =>
        saving.run("move", async () => {
          try {
            await applyReschedule(props.projectId, back, before, { quiet: true });
          } catch {
            return; // applyReschedule said why
          }
          await load();
          emit("changed");
        }),
    },
  });
  return true;
}
</script>

<template>
  <div :ref="saving.root" class="space-y-3" data-testid="project-timeline">
    <div v-if="firstLoad" class="py-10 flex justify-center"><div class="spinner-ios" /></div>

    <AppEmptyState
      v-else-if="failed"
      size="sm"
      icon="lucide:cloud-off"
      title="The steps didn't load"
      description="Check your connection and try again."
    >
      <template #actions><AppButton size="sm" variant="outline" @click="load">Try Again</AppButton></template>
    </AppEmptyState>

    <AppEmptyState
      v-else-if="!steps.length"
      class="ios-card"
      icon="lucide:list-checks"
      title="Plan the steps"
      description="List what has to happen and when. Each step shows as done, next or late."
    >
      <template v-if="canWrite" #actions><AppButton size="sm" @click="openStep(null)">Add Step</AppButton></template>
    </AppEmptyState>

    <template v-else>
      <div class="flex items-center justify-between gap-3">
        <p class="text-sm t-text-muted" data-testid="project-timeline-summary">{{ summary }}</p>
        <div class="flex items-center gap-4">
          <!-- A phone has the list alone, so there is no chart to simplify. -->
          <label v-if="!compact" class="flex cursor-pointer items-center gap-2 text-sm t-text-secondary">
            Details
            <AppSwitch :model-value="details" aria-label="Show details on the chart" data-testid="project-timeline-details" @update:model-value="setDetails" />
          </label>
          <AppButton v-if="canWrite" size="sm" variant="outline" data-testid="project-step-add" @click="openStep(null)">
            <Icon name="lucide:plus" class="mr-1 h-4 w-4" aria-hidden="true" />Add Step
          </AppButton>
        </div>
      </div>
      <ProjectsProjectSteps :steps="steps" :today="today" :can-write="canWrite" :compact="compact" :simple="!details" @open="openStep" @plan="commitPlan" />
    </template>

    <ProjectsStepSheet
      v-model:open="sheetOpen"
      :project-id="projectId"
      :project-status="projectStatus"
      :event="openEvent"
      :events="events"
      :files="files"
      :can-write="canWrite"
      :reminders-ready="remindersReady"
      :shown="shown"
      @changed="onSheetChanged"
      @reschedule="onSheetReschedule"
    />
  </div>
</template>
