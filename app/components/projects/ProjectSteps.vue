<!--
  ProjectSteps — a project's steps as a list with a chart beside it.

  The list says what each step is, when it is and how it is going; the chart
  shows the same rows on a calendar. Both read core/shared/projects/steps.ts,
  so a step is "late" in both or in neither. `compact` (phones) is the list alone.
  `simple` draws the chart as thin lines: no icons, no connectors.

  Shows and asks only: a row or a marker emits `open`, a drag or an arrow key
  emits `plan`. ProjectTimeline loads, saves and moves the steps that follow.
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, useId, watch } from "vue";
import type { ProjectEventRow } from "#core/app/composables/useProjectEvents";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { computeEndDate } from "#core/shared/projects/schedule";
import { axisDay, stepAxis, stepDates, todayInView, type Step, type StepState } from "#core/shared/projects/steps";
import { barKeyAction, daysFromPixels, planBarMove, planBarResize, type BarPlan } from "#core/shared/projects/timeline";

type Row = Step<ProjectEventRow>;

const props = defineProps<{ steps: Row[]; today: string; canWrite?: boolean; compact?: boolean; simple?: boolean }>();
const emit = defineEmits<{ open: [id: string]; plan: [id: string, plan: BarPlan] }>();

const ROW_H = 48;
const HEAD_H = 48;
const MIN_PX = 18;
const MAX_PX = 40;
const MARK = 24;
/** Room a marker's label needs beside it; with less, it goes on the other side. */
const LABEL_W = 260;

const helpId = useId();
const rootRef = ref<HTMLElement | null>(null);
const paneRef = ref<HTMLElement | null>(null);

/** What a step's mark holds, in the ink of its colour. The colours are by state
    (`[data-state]`, below) and never the community's accent: a red accent made
    every step look late. */
const STATE_ICON: Record<StepState, string> = {
  done: "lucide:check",
  late: "lucide:triangle-alert",
  current: "lucide:play",
  next: "lucide:arrow-right",
  upcoming: "lucide:clock",
  undated: "lucide:clock",
};

// ── The list ─────────────────────────────────────────────────────────────────
const hovered = ref<string | null>(null);
const focused = ref<string | null>(null);
const isLit = (id: string) => hovered.value === id || focused.value === id;

/** Off for work that finished long ago: the years since would be most of the chart. */
const showToday = computed(() => todayInView(props.steps, props.today));
const todayLabel = computed(() => `Today, ${formatCalendarDay(props.today, { month: "short", day: "numeric" })}`);
/** Compact: the row "Today" is drawn above; the steps' length puts it last, -1 draws none. */
const todayAt = computed(() => {
  if (!props.compact || !showToday.value || !props.steps.some((s) => s.start)) return -1;
  return props.steps.filter((s) => s.start && s.start <= props.today).length;
});

// ── The chart ────────────────────────────────────────────────────────────────
const axis = computed(() => stepAxis(props.steps, props.today, showToday.value));
const paneWidth = ref(0);
/** A short project spreads out to fill the pane; a long one scrolls. */
const px = computed(() => Math.min(MAX_PX, Math.max(MIN_PX, paneWidth.value / axis.value.days)));
const width = computed(() => axis.value.days * px.value);
/** The middle of today's column. */
const todayX = computed(() => (axisDay(axis.value, props.today) + 0.5) * px.value);

/** The Mondays' dates, less one that "Today" would sit on top of. */
const weekLabels = computed(() => axis.value.weeks.filter((w) => !showToday.value || Math.abs((w.at + 0.5) * px.value - todayX.value) >= 30));

/** "December", "Dec" when only a few of its days are drawn, nothing for a sliver. */
const monthLabel = (m: { label: string; days: number }) => {
  const room = m.days * px.value;
  return room >= 100 ? m.label : room >= 36 ? m.label.slice(0, 3) : "";
};

const drag = reactive<{ id: string | null; kind: "move" | "resize"; startX: number; dx: number; moved: boolean }>({
  id: null, kind: "move", startX: 0, dx: 0, moved: false,
});

interface Mark { left: number; width: number; flip: boolean }
/** Where each dated step is drawn, the one being dragged where the pointer has it. */
const marks = computed(() => {
  const out = new Map<string, Mark>();
  for (const s of props.steps) {
    if (!s.start || !s.end) continue;
    const at = axisDay(axis.value, s.start);
    // `end` is a day of the step, so the bar runs to the end of that day.
    const span = (axisDay(axis.value, s.end) - at + 1) * px.value;
    let left = s.isPoint ? (at + 0.5) * px.value - MARK / 2 : at * px.value;
    let w = s.isPoint ? MARK : span;
    if (drag.id === s.id) {
      if (drag.kind === "move") left += drag.dx;
      else w = Math.max(px.value, w + drag.dx);
    }
    out.set(s.id, { left, width: w, flip: left + w + LABEL_W > width.value && left > LABEL_W });
  }
  return out;
});

/** A thin elbow from the end of a step to the start of the one that comes after it. */
const links = computed(() => {
  if (props.simple) return [];
  const at = new Map(props.steps.map((s, i) => [s.id, i]));
  return props.steps.flatMap((s, i) => {
    const from = s.after && marks.value.get(s.after.id);
    const to = marks.value.get(s.id);
    if (!from || !to) return [];
    const j = at.get(s.after!.id)!;
    const x1 = from.left + from.width;
    const y1 = (j + 0.5) * ROW_H;
    const x2 = to.left;
    const y2 = (i + 0.5) * ROW_H;
    const tip = `M${x2 - 4} ${y2 - 3}L${x2} ${y2}L${x2 - 4} ${y2 + 3}`;
    // No room for a straight drop: go round between the rows.
    const path = x2 - x1 >= 12
      ? `M${x1} ${y1}H${x2 - 8}V${y2}H${x2}`
      : `M${x1} ${y1}H${x1 + 6}V${y2 + (j < i ? -ROW_H / 2 : ROW_H / 2)}H${x2 - 8}V${y2}H${x2}`;
    return [{ id: s.id, d: path + tip }];
  });
});

let observer: ResizeObserver | null = null;
let scrolled = false;
async function measure() {
  const el = paneRef.value;
  if (!el?.clientWidth) return; // in a hidden tab: the observer calls again when it shows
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

// New dates can reorder the rows, and a moved element loses focus: keep it, so
// the arrow keys can be pressed again.
watch(() => props.steps, async () => {
  const el = document.activeElement as HTMLElement | null;
  if (!el || !rootRef.value?.contains(el)) return;
  await nextTick();
  if (el.isConnected && document.activeElement !== el) el.focus({ preventScroll: true });
});

// ── Drag and keys ────────────────────────────────────────────────────────────
const planFor = (s: Row, kind: "move" | "resize", days: number) =>
  kind === "move" ? planBarMove(s.event, days) : planBarResize(s.event, days);

/** The dates the dragged step would get if it were let go now. */
const dragDates = computed(() => {
  const s = props.steps.find((x) => x.id === drag.id);
  if (!s || !drag.moved) return "";
  const plan = planFor(s, drag.kind, daysFromPixels(drag.dx, px.value));
  return plan ? stepDates(plan.start, computeEndDate(plan.start, plan.duration), props.today) : s.dates;
});

function onPointerDown(ev: PointerEvent, s: Row, kind: "move" | "resize") {
  if (!props.canWrite || ev.button > 0 || drag.id) return;
  Object.assign(drag, { id: s.id, kind, startX: ev.clientX, dx: 0, moved: false });
  try { (ev.currentTarget as HTMLElement).setPointerCapture?.(ev.pointerId); } catch { /* pointer already gone */ }
}
function onPointerMove(ev: PointerEvent) {
  if (!drag.id) return;
  drag.dx = ev.clientX - drag.startX;
  if (Math.abs(drag.dx) > 4) drag.moved = true;
}
function onPointerUp(s: Row) {
  if (drag.id !== s.id) return;
  const plan = drag.moved ? planFor(s, drag.kind, daysFromPixels(drag.dx, px.value)) : null;
  drag.id = null;
  drag.dx = 0;
  // The click that ends a drag comes right after this; a later one is a real click.
  setTimeout(() => { if (!drag.id) drag.moved = false; });
  if (plan) emit("plan", s.id, plan);
}
function onPointerCancel() {
  Object.assign(drag, { id: null, dx: 0, moved: false });
}
function onMarkClick(s: Row) {
  if (!drag.moved) emit("open", s.id);
}
function onMarkKeydown(ev: KeyboardEvent, s: Row) {
  if (!props.canWrite || drag.id) return;
  const act = barKeyAction(ev.key, ev.shiftKey);
  if (!act) return;
  ev.preventDefault();
  if (act.kind === "resize" && s.isPoint) return;
  const plan = planFor(s, act.kind, act.days);
  if (plan) emit("plan", s.id, plan);
}

const markName = (s: Row) =>
  [s.title, s.dates, s.stateLabel, s.progress && `${s.progress.done} of ${s.progress.total} tasks done`]
    .filter(Boolean)
    .join(", ");
</script>

<template>
  <div ref="rootRef" class="ios-card overflow-hidden">
    <div class="flex">
      <!-- The list -->
      <div :class="compact ? 'w-full' : 'w-[45%] min-w-[300px] shrink-0 border-r border-[var(--theme-border-light)]'">
        <div
          v-if="!compact"
          class="flex items-end justify-between border-b border-[var(--theme-border-light)] px-3 pb-1.5 text-xs t-text-muted"
          :style="{ height: HEAD_H + 'px' }"
        >
          <span>Step</span>
          <span>Dates</span>
        </div>
        <ol>
          <template v-for="(s, i) in steps" :key="s.id">
            <li v-if="i === todayAt" data-today-divider class="today-divider">{{ todayLabel }}</li>
            <li>
              <!-- allow-raw-button: the whole row opens the step -->
              <button
                type="button"
                data-step-row
                :data-state="s.state"
                class="flex w-full items-center gap-2.5 border-b border-[var(--theme-border-light)] px-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--theme-accent-primary)]"
                :class="[isLit(s.id) ? 't-bg-subtle' : '', compact ? 'min-h-14 py-2' : '']"
                :style="compact ? undefined : { height: ROW_H + 'px' }"
                @click="emit('open', s.id)"
                @mouseenter="hovered = s.id"
                @mouseleave="hovered = null"
                @focus="focused = s.id"
                @blur="focused = null"
              >
                <span
                  aria-hidden="true"
                  class="step-solid flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums"
                >
                  <Icon v-if="s.state === 'done'" name="lucide:check" class="size-3.5" />
                  <template v-else>{{ s.state === "late" ? "!" : s.number }}</template>
                </span>
                <span class="min-w-0 flex-1">
                  <span
                    class="block text-sm font-medium leading-5"
                    :class="[s.state === 'done' ? 't-text-muted' : 't-text', compact ? 'line-clamp-2' : 'truncate']"
                    :title="s.title"
                  >{{ s.title }}</span>
                  <span
                    v-if="s.after || s.approvalLabel || s.progress"
                    class="flex min-w-0 gap-2 text-[11px] leading-4 t-text-muted"
                  >
                    <span v-if="s.approvalLabel" class="shrink-0 t-text-secondary">{{ s.approvalLabel }}</span>
                    <span v-if="s.progress" class="shrink-0 tabular-nums">
                      {{ s.progress.done }}/{{ s.progress.total }}<span class="sr-only"> tasks done</span>
                    </span>
                    <span v-if="s.after" class="truncate" :title="s.after.title">After: {{ s.after.title }}</span>
                  </span>
                </span>
                <span class="flex shrink-0 flex-col items-end gap-0.5">
                  <span v-if="s.dates" class="whitespace-nowrap text-xs leading-4 tabular-nums t-text-secondary">{{ s.dates }}</span>
                  <span
                    v-if="s.stateLabel"
                    class="step-tint whitespace-nowrap rounded-full px-1.5 text-[11px] font-medium leading-4"
                  >{{ s.stateLabel }}</span>
                </span>
              </button>
            </li>
          </template>
          <li v-if="todayAt === steps.length" data-today-divider class="today-divider">{{ todayLabel }}</li>
        </ol>
      </div>

      <!-- The chart -->
      <div v-if="!compact" ref="paneRef" data-chart class="isolate min-w-0 flex-1 overflow-x-auto">
        <p v-if="canWrite" :id="helpId" class="sr-only">
          Drag to move this step, or use the left and right arrow keys. Hold Shift to change its length.
        </p>
        <div class="relative min-w-full" :style="{ width: width + 'px' }">
          <div aria-hidden="true" class="relative border-b border-[var(--theme-border-light)]" :style="{ height: HEAD_H + 'px' }">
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
              data-today-label
              class="absolute bottom-0 -translate-x-1/2 t-bg-elevated px-1 text-[11px] font-semibold leading-6 t-text"
              :style="{ left: todayX + 'px' }"
            >Today</span>
          </div>

          <div class="relative">
            <div
              v-for="s in steps"
              :key="s.id"
              data-lane
              class="relative border-b border-[var(--theme-border-light)]"
              :class="isLit(s.id) ? 't-bg-subtle' : ''"
              :style="{ height: ROW_H + 'px' }"
              @mouseenter="hovered = s.id"
              @mouseleave="hovered = null"
              @focusin="focused = s.id"
              @focusout="focused = null"
            >
              <!-- allow-raw-button: the chart's own mark, dragged along the calendar -->
              <!-- allow-shape: a bar's ends are its first and last day, so they stay square -->
              <button
                v-if="marks.get(s.id)"
                type="button"
                data-mark
                :data-state="s.state"
                class="group absolute z-[2] flex items-center justify-center rounded-md t-focus-ring hover:z-[3] focus-visible:z-[3]"
                :class="[
                  canWrite ? 'touch-none cursor-grab active:cursor-grabbing' : '',
                  drag.id === s.id ? 'z-[3]' : '',
                ]"
                :style="{
                  left: marks.get(s.id)!.left + 'px',
                  width: marks.get(s.id)!.width + 'px',
                  height: MARK + 'px',
                  top: (ROW_H - MARK) / 2 + 'px',
                }"
                :aria-label="markName(s)"
                :aria-describedby="canWrite ? helpId : undefined"
                @click="onMarkClick(s)"
                @keydown="onMarkKeydown($event, s)"
                @pointerdown="onPointerDown($event, s, 'move')"
                @pointermove="onPointerMove"
                @pointerup="onPointerUp(s)"
                @pointercancel="onPointerCancel"
              >
                <span
                  v-if="s.isPoint"
                  data-dot
                  class="step-solid rounded-full"
                  :class="simple ? 'size-3' : 'size-[22px]'"
                />
                <!-- Simple: a thin line, in a mark that stays as easy to grab. -->
                <span v-else-if="simple" data-line class="step-solid absolute inset-x-0 h-1.5 rounded-full" />
                <span v-else class="step-solid absolute inset-0 overflow-hidden rounded-md">
                  <!-- Tasks done so far: a line along the bar's foot, in its ink. -->
                  <span
                    v-if="s.progress && s.state !== 'done'"
                    data-fill
                    class="step-progress absolute bottom-0 left-0 h-[3px]"
                    :style="{ width: s.progress.pct + '%' }"
                  />
                </span>
                <!-- Sticky: a bar that runs out of view keeps its icon on the part you see. -->
                <Icon
                  v-if="!simple"
                  :name="STATE_ICON[s.state]"
                  data-mark-icon
                  class="step-ink pointer-events-none"
                  :class="s.isPoint ? 'absolute size-3' : 'sticky inset-x-1.5 size-3.5'"
                  aria-hidden="true"
                />
                <template v-if="!s.isPoint">
                  <span
                    v-if="canWrite"
                    data-resize
                    class="absolute inset-y-0 right-0 w-2 cursor-ew-resize"
                    @pointerdown.stop="onPointerDown($event, s, 'resize')"
                  />
                </template>
                <span
                  data-mark-label
                  class="pointer-events-none absolute top-0 max-w-[240px] truncate rounded-md border border-[var(--theme-border-secondary)] t-bg-elevated px-2 text-xs leading-[22px] t-text"
                  :class="[
                    marks.get(s.id)!.flip ? 'right-full mr-2' : 'left-full ml-2',
                    drag.id === s.id && drag.moved ? 'block' : 'hidden group-hover:block group-focus-visible:block',
                  ]"
                >{{ drag.id === s.id && drag.moved ? dragDates : `${s.dates} · ${s.title}` }}</span>
              </button>
              <!-- allow-raw-button: a quiet text button that stays in view as the chart scrolls -->
              <!-- allow-shape: text alone; the corners only show in its focus ring -->
              <button
                v-else-if="canWrite"
                type="button"
                data-add-date
                class="sticky left-2 z-[2] h-full rounded-md px-2 text-xs t-text-muted underline-offset-2 hover:underline t-focus-ring"
                :aria-label="`Add a date to ${s.title}`"
                @click="emit('open', s.id)"
              >Add a date</button>
            </div>

            <!-- Behind the marks: Mondays, today, and what comes after what -->
            <div aria-hidden="true" class="pointer-events-none absolute inset-0">
              <span
                v-for="w in axis.weeks"
                :key="w.at"
                class="absolute inset-y-0 w-px bg-[var(--theme-border-primary)]"
                :style="{ left: w.at * px + 'px' }"
              />
              <span
                v-if="showToday"
                data-today-line
                class="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-[var(--theme-text-primary)]"
                :style="{ left: todayX + 'px' }"
              />
              <svg class="absolute inset-0" :width="width" :height="steps.length * ROW_H">
                <path
                  v-for="l in links"
                  :key="l.id"
                  data-link
                  :d="l.d"
                  fill="none"
                  stroke="var(--theme-text-muted)"
                  stroke-width="1.25"
                  stroke-linejoin="round"
                  opacity="0.7"
                />
              </svg>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.today-divider {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  padding: 0.375rem 0.75rem;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--theme-text-primary);
  border-bottom: 1px solid var(--theme-border-light);
}
.today-divider::after {
  content: "";
  flex: 1;
  height: 2px;
  background: var(--theme-text-primary);
}
/* One colour per state, for the list's marks and the chart's alike. */
[data-state] {
  --step: var(--theme-text-muted);
  --step-ink: var(--theme-bg-elevated);
}
[data-state="done"] {
  --step: var(--success);
  --step-ink: var(--success-foreground);
}
[data-state="late"] {
  --step: var(--destructive);
  --step-ink: var(--destructive-foreground);
}
[data-state="current"] {
  --step: var(--info);
  --step-ink: var(--info-foreground);
}
[data-state="next"] {
  --step: var(--theme-text-primary);
}
.step-solid {
  background: var(--step);
  color: var(--step-ink);
}
.step-ink {
  color: var(--step-ink);
}
.step-tint {
  background: color-mix(in srgb, var(--step) 14%, var(--theme-bg-elevated));
  color: color-mix(in srgb, var(--step) 65%, var(--theme-text-primary));
}
.step-progress {
  background: var(--step-ink);
  opacity: 0.75;
}
</style>
