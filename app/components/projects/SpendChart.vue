<!--
  SpendChart — everything paid on a project so far, day by day, with the budget
  as a line (docs/spec-project-story.md §6). The days are a real time scale: a
  quiet two months is drawn as two months. The line is smooth, so a dot marks each
  day something was really paid. It is green up to the budget and turns red past it
  (never the community colour, which may itself be red). It fills its card's height. Pointing at it, or the arrow keys,
  reads one payment day; the same figures are in a table for a screen reader.
-->
<script setup lang="ts">
import { useElementSize } from "@vueuse/core";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { moneyTicks, smoothPath, type SpendPoint } from "#core/shared/projects/figures";
import { dollars } from "./dollars";

const props = defineProps<{ points: SpendPoint[]; budget: number | null }>();

const MIN_H = 220;
const PAD = { top: 20, right: 12, bottom: 24, left: 44 };
/** Room before the first payment, to rise from nothing, and after the last, to show what it came to. */
const RUN = { in: 0.05, on: 0.05 };
const box = ref<HTMLElement | null>(null);
const { width, height } = useElementSize(box);
const H = computed(() => Math.max(MIN_H, height.value));
const fade = useId();

const at = (d: string) => Date.parse(d);
const last = computed(() => props.points[props.points.length - 1]!);
const ticks = computed(() => moneyTicks(Math.max(last.value.total, props.budget ?? 0)));
const plot = computed(() => ({ w: Math.max(1, width.value - PAD.left - PAD.right), h: H.value - PAD.top - PAD.bottom }));
const x = (d: string) => {
  const from = at(props.points[0]!.date);
  return PAD.left + (RUN.in + ((at(d) - from) / Math.max(1, at(last.value.date) - from)) * (1 - RUN.in - RUN.on)) * plot.value.w;
};
const y = (v: number) => PAD.top + plot.value.h * (1 - v / ticks.value[ticks.value.length - 1]!);

const line = computed(() =>
  smoothPath([{ x: PAD.left, y: y(0) }, ...props.points.map((p) => ({ x: x(p.date), y: y(p.total) })), { x: PAD.left + plot.value.w, y: y(last.value.total) }])
);
const area = computed(() => `${line.value}V${y(0)}H${PAD.left}Z`);

const past = (total: number) => !!props.budget && total > props.budget;
const ink = (total: number) => (past(total) ? "var(--destructive)" : props.budget ? "var(--success)" : "var(--theme-accent-mark)");
/** Green to the budget, then through amber to red: fully red a tenth past it, or at the top of the line when that is nearer. */
const shade = computed(() => {
  const b = props.budget;
  if (!b || !past(last.value.total)) return null;
  const red = Math.min(last.value.total, b * 1.1);
  return { from: y(0), to: y(red), budget: b / red, half: (b / red + 1) / 2 };
});
const stroke = computed(() => (shade.value ? `url(#${fade})` : ink(last.value.total)));

const short = (v: number) => (v >= 1e6 ? `$${Math.round(v / 1e5) / 10}M` : v >= 1000 ? `$${Math.round(v / 100) / 10}K` : `$${v}`);
/** The first and last month, and those between that have room. */
const months = computed(() => {
  const end = at(last.value.date);
  const d = new Date(at(props.points[0]!.date));
  const all: { x: number; text: string }[] = [];
  for (let m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)); m.getTime() <= end; m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1))) {
    const year = m.getUTCMonth() === 0 || !all.length;
    all.push({ x: x(m.toISOString().slice(0, 10)), text: m.toLocaleDateString("en-US", { month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" }) });
  }
  const every = Math.max(1, Math.ceil((all.length * 72) / plot.value.w));
  return all.filter((m, i) => i % every === 0 && m.x < width.value - 24);
});

const on = ref<number | null>(null);
const picked = computed(() => (on.value == null ? null : (props.points[on.value] ?? null)));
function point(e: PointerEvent) {
  const px = e.clientX - box.value!.getBoundingClientRect().left;
  on.value = props.points.reduce((best, p, i) => (Math.abs(x(p.date) - px) < Math.abs(x(props.points[best]!.date) - px) ? i : best), 0);
}
function step(by: number) {
  on.value = Math.min(props.points.length - 1, Math.max(0, (on.value ?? (by > 0 ? -1 : props.points.length)) + by));
}
const tipStyle = computed(() => {
  if (!picked.value) return {};
  const px = x(picked.value.date);
  return px > width.value / 2 ? { right: `${width.value - px + 10}px` } : { left: `${px + 10}px` };
});
const name = computed(() => `Paid over time: ${dollars(last.value.total)} by ${formatCalendarDay(last.value.date)}${props.budget ? `, against a budget of ${dollars(props.budget)}` : ""}. Arrow keys read each payment day.`);
</script>

<template>
  <div class="min-h-0">
    <div
      ref="box"
      class="relative h-full rounded t-focus-ring"
      :style="{ minHeight: `${MIN_H}px` }"
      tabindex="0"
      role="group"
      :aria-label="name"
      @pointermove="point"
      @pointerdown="point"
      @pointerleave="on = null"
      @blur="on = null"
      @keydown.right.prevent="step(1)"
      @keydown.left.prevent="step(-1)"
      @keydown.esc="on = null"
    >
      <!-- Out of the flow: its drawn width must not hold the column open when the window narrows. -->
      <svg v-if="width" :width="width" :height="H" aria-hidden="true" class="absolute left-0 top-0">
        <defs v-if="shade">
          <linearGradient :id="fade" gradientUnits="userSpaceOnUse" x1="0" x2="0" :y1="shade.from" :y2="shade.to">
            <stop offset="0" stop-color="var(--success)" />
            <stop :offset="shade.budget" stop-color="var(--success)" />
            <stop :offset="shade.half" stop-color="var(--warning)" />
            <stop offset="1" stop-color="var(--destructive)" />
          </linearGradient>
        </defs>
        <g v-for="t in ticks" :key="t">
          <line :x1="PAD.left" :x2="width - PAD.right" :y1="y(t)" :y2="y(t)" stroke="var(--theme-border-light)" />
          <text :x="PAD.left - 8" :y="y(t) + 4" text-anchor="end" class="spend-text">{{ short(t) }}</text>
        </g>
        <text v-for="m in months" :key="m.text" :x="m.x" :y="H - 6" text-anchor="middle" class="spend-text">{{ m.text }}</text>
        <path :d="area" :fill="stroke" opacity="0.14" />
        <g v-if="budget">
          <line :x1="PAD.left" :x2="width - PAD.right" :y1="y(budget)" :y2="y(budget)" stroke="var(--theme-text-secondary)" stroke-width="1.5" stroke-dasharray="6 4" />
          <text :x="PAD.left + 4" :y="y(budget) - 6" class="spend-text spend-text--strong">Budget {{ dollars(budget) }}</text>
        </g>
        <path :d="line" fill="none" :stroke="stroke" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />
        <circle v-for="p in points" :key="p.date" :cx="x(p.date)" :cy="y(p.total)" r="3.5" :fill="ink(p.total)" stroke="var(--theme-bg-elevated)" stroke-width="1.5" />
        <template v-if="picked">
          <line :x1="x(picked.date)" :x2="x(picked.date)" :y1="PAD.top" :y2="H - PAD.bottom" stroke="var(--theme-text-muted)" />
          <circle :cx="x(picked.date)" :cy="y(picked.total)" r="6" :fill="ink(picked.total)" stroke="var(--theme-bg-elevated)" stroke-width="2" />
        </template>
      </svg>
      <div v-if="picked" class="pointer-events-none absolute top-8 z-10 whitespace-nowrap rounded-lg border border-[var(--theme-border-primary)] bg-[var(--theme-bg-elevated)] px-3 py-2 text-xs shadow-sm" :style="tipStyle" role="status" data-testid="spend-tip">
        <p class="t-text-muted">{{ formatCalendarDay(picked.date) }}</p>
        <p class="font-medium tabular-nums t-text">{{ dollars(picked.total) }} paid in all</p>
        <p class="tabular-nums t-text-secondary">{{ dollars(picked.paid) }} that day</p>
      </div>
    </div>
    <table class="sr-only">
      <caption>Paid over time</caption>
      <thead><tr><th>Date</th><th>Paid that day</th><th>Paid in all</th></tr></thead>
      <tbody><tr v-for="p in points" :key="p.date"><td>{{ formatCalendarDay(p.date) }}</td><td>{{ dollars(p.paid) }}</td><td>{{ dollars(p.total) }}</td></tr></tbody>
    </table>
  </div>
</template>

<style scoped>
.spend-text {
  fill: var(--theme-text-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.spend-text--strong {
  fill: var(--theme-text-secondary);
}
</style>
