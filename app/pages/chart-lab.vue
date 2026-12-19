<script setup lang="ts">
/**
 * Chart lab: the real chart components under candidate palettes.
 *
 * A scratch page for choosing the --chart-1…5 colours. Each option overrides
 * the five tokens on this page's wrapper only, light and dark, so every chart
 * below (and nothing else in the app) repaints. Every option was run through
 * the dataviz palette checker (lightness band, chroma, colour-blind and
 * normal-vision separation of neighbouring slots, contrast) in both modes;
 * `check` records the result. Status colours (warning, late, overdue, good)
 * stay on their own tokens whatever the option.
 *
 * View at /chart-lab. Standalone, like /ui-kit. Pick with ?p=<id>.
 */
import { CHART_STATUS_VARS } from "#core/app/composables/useChartColors";

definePageMeta({ layout: false });
useHead({ title: "Chart lab — HOA Connect" });

const appearance = useWorkspaceAppearance();

interface Palette {
  id: string;
  name: string;
  note: string;
  names: [string, string, string, string, string];
  light: [string, string, string, string, string];
  dark: [string, string, string, string, string];
  check: string;
}

const PALETTES: Palette[] = [
  {
    id: "fresh",
    name: "Fresh (before)",
    note: "The original: one cool sweep from teal to violet.",
    names: ["teal", "sky", "blue", "indigo", "violet"],
    light: ["#2acbb6", "#2cb4dd", "#4780d7", "#8764d8", "#bc57db"],
    dark: ["#47d1bf", "#52bfe0", "#6396e3", "#9e7ee7", "#cc74e7"],
    check: "Fails: slots 4 and 5 look alike, slots 1 and 2 are pale on white",
  },
  {
    id: "fresh-cool",
    name: "Fresh, cool only",
    note: "Still only cool hues, deeper and re-ordered so neighbours differ in lightness.",
    names: ["teal", "violet", "sky", "indigo", "orchid"],
    light: ["#0f9e8c", "#9b4fe6", "#1a9ad6", "#3b3fc4", "#c23fb8"],
    dark: ["#19ab98", "#a97cf3", "#34aae2", "#5658e0", "#d45cc8"],
    check: "Fails in dark: sky and violet merge for colour-blind readers",
  },
  {
    id: "fresh-coral",
    name: "Fresh + coral",
    note: "The Fresh cool family, with one coral for warmth.",
    names: ["teal", "blue", "coral", "violet", "sky"],
    light: ["#0f9e8c", "#3f6fe6", "#ef6a4f", "#8a4fe0", "#1a9ad6"],
    dark: ["#19ab98", "#5f8cf7", "#ec6a50", "#8f63ea", "#35aae2"],
    check: "Passes, light and dark",
  },
  {
    id: "fresh-pink",
    name: "Fresh + pink",
    note: "The Fresh cool family, with one pink: stays cooler than coral.",
    names: ["teal", "blue", "pink", "violet", "sky"],
    light: ["#0f9e8c", "#3f6fe6", "#e2458f", "#8a4fe0", "#1a9ad6"],
    dark: ["#19ab98", "#5f8cf7", "#ec5ea0", "#8f63ea", "#35aae2"],
    check: "Passes, light and dark",
  },
  {
    id: "fresh-soft",
    name: "Fresh, soft",
    note: "Lighter and gentler: periwinkle and a soft rose.",
    names: ["teal", "periwinkle", "rose", "violet", "sky"],
    light: ["#14a394", "#5a78ee", "#e86a86", "#8152e0", "#2aa2dc"],
    dark: ["#22a896", "#7088f2", "#e8708a", "#8a5ee8", "#35aae2"],
    check: "Passes; slot 5 is a little pale on white",
  },
  {
    id: "ocean",
    name: "Ocean & coral",
    note: "A clear blue leads, coral and teal behind it.",
    names: ["blue", "coral", "teal", "violet", "pink"],
    light: ["#1f7ae0", "#f0574a", "#0aa39a", "#7c5cff", "#d9468f"],
    dark: ["#3d93f5", "#f26a5e", "#18b3a9", "#9a83ff", "#ea5ea4"],
    check: "Passes, light and dark",
  },
];

const route = useRoute();
const router = useRouter();
const activeId = ref(
  PALETTES.some((p) => p.id === route.query.p) ? String(route.query.p) : "fresh-coral",
);
watch(activeId, (id) => router.replace({ query: { ...route.query, p: id } }));
const active = computed(() => PALETTES.find((p) => p.id === activeId.value)!);
// Both modes go on the wrapper; CSS picks by the page's own `dark` class, so
// the swatches and charts can never disagree with the theme on screen.
const modeVars = (p: Palette) =>
  Object.fromEntries([
    ...p.light.map((c, i) => [`--lab-l-${i + 1}`, c]),
    ...p.dark.map((c, i) => [`--lab-d-${i + 1}`, c]),
  ]);
const labVars = computed(() => modeVars(active.value));

// Arrow keys step through the options.
const step = (d: number) => {
  const i = PALETTES.findIndex((p) => p.id === activeId.value);
  activeId.value = PALETTES[(i + d + PALETTES.length) % PALETTES.length]!.id;
};
const onKey = (e: KeyboardEvent) => {
  if ((e.target as HTMLElement)?.closest("input, textarea")) return;
  if (e.key === "ArrowRight") step(1);
  if (e.key === "ArrowLeft") step(-1);
};
onMounted(() => window.addEventListener("keydown", onKey));
onBeforeUnmount(() => window.removeEventListener("keydown", onKey));

// Redraw on a switch, so each palette gets the draw-in.
const drawKey = computed(() => activeId.value);

// ── Sample data (fixed, so a switch is the only thing that changes) ─────────
const usd = (v: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(v);

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const moneySeries = [
  { key: "income", label: "Money in", color: "var(--chart-1)" },
  { key: "expense", label: "Money out", color: "var(--chart-3)" },
];
const moneyData = months.map((label, i) => ({
  label,
  income: 14000 + ((i * 1733) % 4200),
  expense: 9000 + ((i * 2711) % 7800),
}));

const fiveSeries = [
  { key: "a", label: "Maintenance" },
  { key: "b", label: "Amenities" },
  { key: "c", label: "Utilities" },
  { key: "d", label: "Insurance" },
  { key: "e", label: "Admin" },
];
const fiveData = ["Q1", "Q2", "Q3", "Q4"].map((label, i) => ({
  label,
  a: 8 + ((i * 3) % 5),
  b: 4 + ((i * 7) % 4),
  c: 6 + ((i * 5) % 3),
  d: 5,
  e: 2 + ((i * 2) % 3),
}));

const trendSeries = [
  { key: "sent", label: "Sent" },
  { key: "opened", label: "Opened" },
];
const trendData = [
  { label: "Mon", sent: 120, opened: 58 },
  { label: "Tue", sent: 96, opened: 61 },
  { label: "Wed", sent: 141, opened: 84 },
  { label: "Thu", sent: 88, opened: 40 },
  { label: "Fri", sent: 132, opened: 77 },
  { label: "Sat", sent: 41, opened: 19 },
  { label: "Sun", sent: 36, opened: 22 },
];

const occupancySeries = [
  { key: "owner", label: "Owner-occupied", color: "var(--chart-1)" },
  { key: "tenant", label: "Tenanted", color: "var(--chart-3)" },
  { key: "vacant", label: "Vacant", color: CHART_STATUS_VARS.muted },
];
const occupancy = { owner: 18, tenant: 9, vacant: 1 };
const fiveValues = { a: 34, b: 21, c: 18, d: 15, e: 9 };

const workSeries = [
  { key: "untouched", label: "Not started", color: "var(--chart-3)" },
  { key: "working", label: "In progress", color: "var(--chart-1)" },
  { key: "waiting", label: "Waiting", color: CHART_STATUS_VARS.muted },
];
const workData = [
  { label: "Maintenance", untouched: 6, working: 3, waiting: 1 },
  { label: "ARC", untouched: 2, working: 4, waiting: 2 },
  { label: "Violation", untouched: 1, working: 0, waiting: 0 },
  { label: "Complaint", untouched: 3, working: 1, waiting: 0 },
];

const ageingSeries = [{ key: "amount", label: "Outstanding" }];
const ageingData = [
  { label: "Not yet due", amount: 4200, color: CHART_STATUS_VARS.muted },
  { label: "1–30 days", amount: 2400, color: "var(--chart-2)" },
  { label: "31–60 days", amount: 900, color: CHART_STATUS_VARS.warn },
  { label: "61–90 days", amount: 450, color: CHART_STATUS_VARS.severe },
  { label: "90 days +", amount: 1250, color: CHART_STATUS_VARS.bad },
];

const today = new Date();
const dayOffset = (days: number) => {
  const d = new Date(today);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
};
const timelineItems = [
  { id: "1", label: "Q1 board meeting", row: "Board", start: dayOffset(-150), color: "var(--chart-1)" },
  { id: "2", label: "Q2 board meeting", row: "Board", start: dayOffset(-60), color: "var(--chart-1)" },
  { id: "3", label: "Q3 board meeting", row: "Board", start: dayOffset(30), color: "var(--chart-3)" },
  { id: "4", label: "Annual meeting", row: "Annual", start: dayOffset(-120), color: "var(--chart-2)" },
  { id: "5", label: "Roof replacement", row: "Projects", start: dayOffset(-40), end: dayOffset(25), color: "var(--chart-4)" },
  { id: "6", label: "Lobby refresh", row: "Projects", start: dayOffset(45), end: dayOffset(95), color: "var(--chart-5)" },
];

const spendRows = [
  { key: "repairs", label: "Repairs and maintenance", value: 12200, mark: 14000, inert: true },
  { key: "amenities", label: "Amenities", value: 3600, mark: 3000, inert: true },
  { key: "insurance", label: "Insurance", value: 2900, mark: 3200, inert: true },
  { key: "fees", label: "Bank and processing fees", value: 420, inert: true },
];

const spark = [12, 14, 13, 17, 16, 21, 19, 24, 23, 27, 26, 31];
const heat: Record<string, number> = (() => {
  const out: Record<string, number> = {};
  const start = Date.UTC(2026, 0, 1);
  for (let i = 0; i < 365; i += 1) {
    if ((i * 37) % 11 < 4) out[new Date(start + i * 864e5).toISOString().slice(0, 10)] = ((i * 13) % 7) + 1;
  }
  return out;
})();
const trackSteps = [
  { key: "filed", label: "Filed" },
  { key: "review", label: "Review" },
  { key: "approved", label: "Approved" },
  { key: "done", label: "Done" },
];
</script>

<template>
  <div class="ui-kit chart-lab min-h-screen t-bg t-text" :style="labVars">
    <div class="mx-auto max-w-6xl px-5 py-10 space-y-8">
      <header class="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p class="type-micro">HOA Connect</p>
          <h1 class="type-display">Chart lab</h1>
          <p class="type-body">
            The real charts under each candidate palette. Pick one below, or use ← and →.
          </p>
        </div>
        <AppButton variant="outline" size="sm" @click="appearance.toggle()">
          <Icon :name="appearance.isDark.value ? 'lucide:sun' : 'lucide:moon'" />
          {{ appearance.isDark.value ? "Light" : "Dark" }}
        </AppButton>
      </header>

      <!-- The options, each with its five swatches, as the switcher -->
      <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" role="radiogroup" aria-label="Palette">
        <!-- allow-raw-button: a palette tile in a radio group, not an action -->
        <button
          v-for="p in PALETTES"
          :key="p.id"
          type="button"
          role="radio"
          :aria-checked="p.id === activeId"
          class="lab-option ios-card p-4 text-left"
          :class="{ 'lab-option--on': p.id === activeId }"
          :data-testid="`palette-${p.id}`"
          @click="activeId = p.id"
        >
          <span class="flex items-baseline justify-between gap-2">
            <span class="type-card">{{ p.name }}</span>
            <span class="type-meta" :class="p.check.startsWith('Fails') ? 'text-warning' : ''">
              {{ p.check.startsWith("Fails") ? "Fails checks" : "Passes" }}
            </span>
          </span>
          <span class="lab-mode mt-3 flex gap-1.5" :style="modeVars(p)" aria-hidden="true">
            <span
              v-for="i in 5"
              :key="i"
              class="lab-swatch"
              :style="{ background: `var(--chart-${i})` }"
            />
          </span>
          <span class="type-meta mt-2 block">{{ p.note }}</span>
        </button>
      </div>

      <!-- The active palette, slot by slot -->
      <section class="ios-card p-5">
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h2 class="type-section">{{ active.name }}</h2>
          <p class="type-meta">{{ active.check }}</p>
        </div>
        <div class="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
          <div v-for="(name, i) in active.names" :key="i" class="flex items-center gap-3">
            <span class="lab-chip" :style="{ background: `var(--chart-${i + 1})` }" />
            <span>
              <span class="type-body t-text block">{{ i + 1 }} · {{ name }}</span>
              <code class="type-meta block">{{ active.light[i] }} light</code>
              <code class="type-meta block">{{ active.dark[i] }} dark</code>
            </span>
          </div>
        </div>
        <div class="mt-4 flex flex-wrap items-center gap-4 type-meta">
          <span>Status, unchanged:</span>
          <span class="flex items-center gap-1.5"><span class="lab-dot" :style="{ background: CHART_STATUS_VARS.good }" />good</span>
          <span class="flex items-center gap-1.5"><span class="lab-dot" :style="{ background: CHART_STATUS_VARS.warn }" />warning</span>
          <span class="flex items-center gap-1.5"><span class="lab-dot" :style="{ background: CHART_STATUS_VARS.severe }" />late</span>
          <span class="flex items-center gap-1.5"><span class="lab-dot" :style="{ background: CHART_STATUS_VARS.bad }" />overdue</span>
        </div>
      </section>

      <div :key="drawKey" class="grid gap-4 lg:grid-cols-2">
        <AppChartCard
          class="lg:col-span-2"
          title="By month"
          hint="Finances: money in (slot 1) and money out (slot 3)"
          icon="lucide:bar-chart-3"
          :loading="false"
          :height="220"
        >
          <AppChartBars :data="moneyData" :series="moneySeries" :stacked="false" :height="220" :format="usd" />
        </AppChartCard>

        <AppChartCard
          title="All five slots"
          hint="Stacked, in slot order: every neighbour pair touches"
          icon="lucide:bar-chart-3"
          :loading="false"
          :height="220"
        >
          <AppChartBars :data="fiveData" :series="fiveSeries" stacked :height="220" />
        </AppChartCard>

        <AppChartCard
          title="Spending by category"
          hint="All five slots as slices"
          icon="lucide:pie-chart"
          :loading="false"
          :height="220"
        >
          <AppChartDonut :series="fiveSeries" :values="fiveValues" :height="220" center-label="thousand" />
        </AppChartCard>

        <AppChartCard
          title="Email activity"
          hint="Two lines: slots 1 and 2"
          icon="lucide:line-chart"
          :loading="false"
          :height="200"
        >
          <AppChartTrend :data="trendData" :series="trendSeries" area :height="200" />
        </AppChartCard>

        <AppChartCard
          title="Homes by occupancy"
          hint="Owners (slot 1) against tenants (slot 3)"
          icon="lucide:pie-chart"
          :loading="false"
          :height="200"
        >
          <AppChartDonut :series="occupancySeries" :values="occupancy" :height="200" center-label="homes" />
        </AppChartCard>

        <AppChartCard
          title="Open work by type"
          hint="Not started (slot 3), in progress (slot 1), waiting (grey)"
          icon="lucide:bar-chart-3"
          :loading="false"
          :height="200"
        >
          <AppChartBars :data="workData" :series="workSeries" stacked :height="200" />
        </AppChartCard>

        <AppChartCard
          title="Outstanding by age"
          hint="Slot 2, then the status colours"
          icon="lucide:hourglass"
          :loading="false"
          :height="200"
        >
          <AppChartBars
            :data="ageingData"
            :series="ageingSeries"
            :height="200"
            :format="usd"
            :color-by-row="(row) => String(row.color)"
            hide-legend
          />
        </AppChartCard>

        <AppChartCard
          class="lg:col-span-2"
          title="The year in meetings and projects"
          hint="Timeline using slots 1 to 5"
          icon="lucide:gantt-chart"
          :loading="false"
          :height="160"
        >
          <AppChartTimeline :items="timelineItems" :height="160" :row-height="30" />
        </AppChartCard>

        <div class="ios-card p-5 lg:col-span-2">
          <h3 class="type-card mb-3">Where it went</h3>
          <FinancesBarRows :rows="spendRows" label="Spending by category" />
        </div>

        <div class="ios-card p-5 space-y-4">
          <h3 class="type-card">Marks (slot 1)</h3>
          <div class="flex flex-wrap items-center gap-6">
            <AppChartSparkline :values="spark" label="Dues, last 12 months" />
            <AppChartRing :value="82" label="Dues collected" />
          </div>
          <AppChartStatusTrack :steps="trackSteps" current="review" />
        </div>

        <div class="ios-card p-5 space-y-4">
          <h3 class="type-card">Meters</h3>
          <AppChartMeter :value="6200" :limit="10000" label="Reserve fund" :format="usd" />
          <AppChartMeter :value="9100" :limit="10000" label="Pool hours" />
          <AppChartMeter :value="11400" :limit="10000" label="Budget" :format="usd" />
        </div>

        <div class="ios-card p-5 lg:col-span-2">
          <h3 class="type-card mb-3">Heatstrip (slot 1)</h3>
          <AppChartHeatstrip :year="2026" :values="heat" />
        </div>
      </div>
    </div>
  </div>
</template>

<style>
/* The chart's own grid is near white whatever the theme (as on Finances). */
.chart-lab,
.lab-mode {
  --chart-1: var(--lab-l-1);
  --chart-2: var(--lab-l-2);
  --chart-3: var(--lab-l-3);
  --chart-4: var(--lab-l-4);
  --chart-5: var(--lab-l-5);
}
.dark .chart-lab,
.dark .lab-mode {
  --chart-1: var(--lab-d-1);
  --chart-2: var(--lab-d-2);
  --chart-3: var(--lab-d-3);
  --chart-4: var(--lab-d-4);
  --chart-5: var(--lab-d-5);
}
.chart-lab {
  --vis-axis-grid-color: var(--theme-border);
  --vis-axis-tick-color: var(--theme-border);
}
</style>

<style scoped>
.lab-option {
  transition: box-shadow 150ms ease;
}
.lab-option--on {
  box-shadow: 0 0 0 2px var(--theme-text);
}
.lab-swatch {
  flex: 1;
  height: 1.75rem;
  border-radius: 0.375rem;
}
.lab-chip {
  width: 2.25rem;
  height: 2.25rem;
  border-radius: 0.5rem;
  flex-shrink: 0;
}
.lab-dot {
  width: 0.625rem;
  height: 0.625rem;
  border-radius: 999px;
}
</style>
