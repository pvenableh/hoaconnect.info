<!--
  1033 Lenox's access control cost calculator: the one part of the old site's
  /access-control page that the page blocks cannot express. Pick 1, 3 or 5
  years and the chart, the three cost cards and the insights follow (Swiftlane's
  commitment discount changes with the term). The rest of that page is ordinary
  blocks an admin can edit; this section sits among them.

  A custom section (core/shared/pages/custom.ts): drawn in the community's site
  theme with the page blocks' own pieces (PageBlocksSection, page-card,
  page-btn), and the chart's three lines in the theme's chart colours.

  The numbers are the proposals', as the old page had them.
-->
<script setup lang="ts">
import { VisXYContainer, VisLine, VisArea, VisAxis, VisCrosshair, VisTooltip } from "@unovis/vue";
import { chartColor } from "#core/app/composables/useChartColors";
import { useChartSettledWidth } from "#core/app/composables/useChartSettledWidth";

defineProps<{ alt?: boolean; continues?: boolean }>();

const UNIFI = { hardwareAndInstall: 4875 };
const SWIFTLANE = { hardware: 2350, installation: 1500, monthly: 30, facePerResidentYear: 21.99 };
const AMAZON = { activation: 800, installation: 1500, monthly: 40, phoneLine: 40 };
const PHONE_LINE = 40;

/** Swiftlane discounts its monthly rate by the length of the commitment. */
const TERMS = [
  { years: 1, label: "1 year", discount: 5 },
  { years: 3, label: "3 years", discount: 10 },
  { years: 5, label: "5 years", discount: 15 },
] as const;
const years = ref<1 | 3 | 5>(5);
const term = computed(() => TERMS.find((t) => t.years === years.value)!);
const months = computed(() => years.value * 12);

const swiftlaneMonthly = computed(() => Math.round(SWIFTLANE.monthly * (1 - term.value.discount / 100)));
const amazonMonthly = AMAZON.monthly + AMAZON.phoneLine;
const start = { unifi: UNIFI.hardwareAndInstall, swiftlane: SWIFTLANE.hardware + SWIFTLANE.installation, amazon: AMAZON.activation + AMAZON.installation };
const total = computed(() => ({
  unifi: start.unifi,
  swiftlane: start.swiftlane + swiftlaneMonthly.value * months.value,
  amazon: start.amazon + amazonMonthly * months.value,
}));
const recurring = computed(() => ({ swiftlane: swiftlaneMonthly.value * months.value, amazon: amazonMonthly * months.value }));
/** Positive when Swiftlane is the cheaper of the two subscriptions over the term. */
const swiftlaneSaves = computed(() => total.value.amazon - total.value.swiftlane);

const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const termWord = computed(() => `${years.value}-year`);

// ── The chart: what each system has cost by each month ──────────────────────
const SERIES = [
  { key: "unifi", label: "UniFi G3", color: chartColor(3) },
  { key: "swiftlane", label: "Swiftlane", color: chartColor(1) },
  { key: "amazon", label: "Amazon Key", color: chartColor(0) },
] as const;
type Point = { label: string; unifi: number; swiftlane: number; amazon: number };
const points = computed<Point[]>(() => {
  const step = Math.max(1, Math.floor(months.value / 12));
  const out: Point[] = [];
  for (let m = 0; m <= months.value; m += step) {
    out.push({
      label: m === 0 ? "Start" : `Month ${m}`,
      unifi: start.unifi,
      swiftlane: start.swiftlane + swiftlaneMonthly.value * m,
      amazon: start.amazon + amazonMonthly * m,
    });
  }
  return out;
});
const x = (_: Point, i: number) => i;
const lines = SERIES.map((s) => (d: Point) => d[s.key]);
const colors = SERIES.map((s) => s.color);
const tick = (i: number) => points.value[Math.round(i)]?.label ?? "";

// ── The three cards ─────────────────────────────────────────────────────────
type Row = { label: string; value: string; tone?: "good" | "bad"; note?: string };
type Card = { key: string; title: string; tag: string; color: string; once: Row[]; ongoing: Row[]; total: number; after: Row[]; note?: string };
const noPhoneLine: Row[] = [
  { label: "Phone line required", value: "No", tone: "good" },
  { label: "Monthly savings", value: money(PHONE_LINE), tone: "good", note: "no phone line" },
];
const cards = computed<Card[]>(() => [
  {
    key: "unifi",
    title: "UniFi system",
    tag: "One-time only",
    color: SERIES[0].color,
    once: [{ label: "Hardware + installation", value: money(UNIFI.hardwareAndInstall) }],
    ongoing: [{ label: "Monthly fees", value: "$0", tone: "good" }, { label: "Annual recurring", value: "$0", tone: "good" }, ...noPhoneLine],
    total: total.value.unifi,
    after: [],
    note: "No ongoing costs, but the system may become outdated and need updates in 1–2 years.",
  },
  {
    key: "swiftlane",
    title: "Swiftlane",
    tag: "Facial recognition available",
    color: SERIES[1].color,
    once: [
      { label: "Hardware", value: money(SWIFTLANE.hardware) },
      { label: "Installation", value: money(SWIFTLANE.installation) },
    ],
    ongoing: [
      { label: "Base monthly cost", value: money(SWIFTLANE.monthly) },
      { label: `With ${term.value.discount}% discount`, value: money(swiftlaneMonthly.value), tone: "good" },
      ...noPhoneLine,
      { label: "Facial recognition", value: `$${SWIFTLANE.facePerResidentYear}/year`, tone: "good", note: "per resident" },
    ],
    total: total.value.swiftlane,
    after: [
      { label: "Annual recurring cost", value: money(swiftlaneMonthly.value * 12) },
      { label: `${termWord.value} total recurring`, value: money(recurring.value.swiftlane) },
      ...(swiftlaneSaves.value > 0 ? [{ label: `${termWord.value} savings vs Amazon Key`, value: money(swiftlaneSaves.value), tone: "good" as const }] : []),
    ],
  },
  {
    key: "amazon",
    title: "Amazon Key",
    tag: "Linear integration",
    color: SERIES[2].color,
    once: [
      { label: "Activation fees", value: money(AMAZON.activation) },
      { label: "Installation + new Linear panel", value: money(AMAZON.installation) },
    ],
    ongoing: [
      { label: "Monthly subscription", value: money(AMAZON.monthly) },
      { label: "Phone line monthly", value: money(AMAZON.phoneLine), tone: "bad" },
      { label: "Total monthly", value: money(amazonMonthly) },
    ],
    total: total.value.amazon,
    after: [
      { label: "Annual recurring cost", value: money(amazonMonthly * 12) },
      { label: `${termWord.value} total recurring`, value: money(recurring.value.amazon) },
      ...(swiftlaneSaves.value < 0 ? [{ label: `${termWord.value} savings vs Swiftlane`, value: money(-swiftlaneSaves.value), tone: "good" as const }] : []),
    ],
  },
]);
const TONE = { good: "text-success", bad: "text-destructive" } as const;

// Draws at a fixed width while the window is resized; redraws once it settles.
const { box, held, drawnStyle } = useChartSettledWidth();
</script>

<template>
  <PageBlocksSection
    :head="{ number_label: '03', category: 'Costs', title: 'Cost Breakdown', body: 'Choose a timeframe to compare what each system costs over it.' }"
    :alt="alt"
    :continues="continues"
  >
    <div class="space-y-8" data-testid="access-control-costs">
      <div class="flex flex-wrap gap-2" role="group" aria-label="Timeframe for comparison">
        <button
          v-for="t in TERMS"
          :key="t.years"
          type="button"
          class="page-btn ac-term flex-1 sm:flex-none"
          :aria-pressed="years === t.years"
          :data-term="t.years"
          @click="years = t.years"
        >
          {{ t.label }}
        </button>
      </div>

      <div class="page-card p-6">
        <h3 class="landing-heading text-xl leading-snug mb-6">{{ termWord }} cumulative cost</h3>
        <ClientOnly>
          <div class="ac-chart">
            <div ref="box" :class="{ 'chart-box--held': held }">
              <div :style="drawnStyle">
                <VisXYContainer :data="points" :height="280" :margin="{ top: 8, right: 16, bottom: 8, left: 8 }" :y-domain="[0, undefined]">
                  <!-- One area per system: a single area with three values would stack them. -->
                  <VisArea v-for="(fn, i) in lines" :key="i" :x="x" :y="fn" :color="colors[i]" :opacity="0.1" curve-type="monotoneX" />
                  <VisLine :x="x" :y="lines" :color="colors" :line-width="3" curve-type="monotoneX" />
                  <VisAxis type="x" label="Time period" :tick-format="tick" :num-ticks="Math.min(points.length, 7)" :grid-line="false" />
                  <VisAxis type="y" label="Cumulative cost" :tick-format="(v: number) => money(v)" :grid-line="true" :num-ticks="6" />
                  <VisCrosshair :template="() => ''" :color="colors" />
                  <VisTooltip>
                    <template #default="{ data: d }">
                      <div v-if="d" class="chart-tooltip">
                        <div class="font-medium t-text mb-1">{{ d.label }}</div>
                        <div v-for="s in SERIES" :key="s.key" class="flex items-center gap-1.5">
                          <span class="w-2 h-2 rounded-full" :style="{ backgroundColor: s.color }" />
                          <span class="t-text-secondary">{{ s.label }}</span>
                          <span class="t-text tabular-nums ml-auto pl-3">{{ money(d[s.key]) }}</span>
                        </div>
                      </div>
                    </template>
                  </VisTooltip>
                </VisXYContainer>
              </div>
            </div>
          </div>
        </ClientOnly>
        <ul class="mt-4 flex flex-wrap justify-center gap-x-6 gap-y-1 text-sm t-text-secondary">
          <li v-for="s in SERIES" :key="s.key" class="flex items-center gap-2">
            <span class="w-2.5 h-2.5 rounded-full" :style="{ backgroundColor: s.color }" aria-hidden="true" />{{ s.label }}
          </li>
        </ul>
        <div class="mt-6 text-sm leading-relaxed t-text-secondary" data-testid="access-control-insights">
          <p class="page-label text-xs tracking-[0.15em] uppercase t-text-accent mb-2">Key insights</p>
          <p v-if="swiftlaneSaves > 0">
            Swiftlane <strong class="t-text">saves {{ money(swiftlaneSaves) }}</strong> vs Amazon Key over {{ term.label }}.
          </p>
          <p v-else>
            Amazon Key <strong class="t-text">saves {{ money(-swiftlaneSaves) }}</strong> vs Swiftlane over {{ term.label }}.
          </p>
          <p>
            Annual recurring cost: <strong class="t-text">Swiftlane {{ money(swiftlaneMonthly * 12) }}</strong> vs
            <strong class="t-text">Amazon Key {{ money(amazonMonthly * 12) }}</strong>.
          </p>
        </div>
      </div>

      <div class="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <article v-for="c in cards" :key="c.key" class="page-card p-6 min-w-0 flex flex-col" :data-system="c.key">
          <p class="page-label text-xs tracking-[0.15em] uppercase t-text-accent mb-3">{{ c.tag }}</p>
          <h3 class="landing-heading text-2xl leading-snug flex items-center gap-2.5">
            <span class="w-2.5 h-2.5 rounded-full shrink-0" :style="{ backgroundColor: c.color }" aria-hidden="true" />{{ c.title }}
          </h3>

          <template v-for="group in [{ name: 'One-time costs', rows: c.once }, { name: 'Ongoing costs', rows: c.ongoing }]" :key="group.name">
            <p class="mt-6 mb-2 text-xs tracking-[0.12em] uppercase t-text-tertiary">{{ group.name }}</p>
            <dl class="space-y-2 text-sm">
              <div v-for="r in group.rows" :key="r.label" class="flex justify-between gap-4">
                <dt class="t-text-secondary">{{ r.label }}</dt>
                <dd class="text-right font-semibold tabular-nums" :class="r.tone ? TONE[r.tone] : 't-text'">
                  {{ r.value }}<span v-if="r.note" class="block text-xs font-normal t-text-tertiary">{{ r.note }}</span>
                </dd>
              </div>
            </dl>
          </template>

          <div class="mt-6 pt-4 border-t t-border flex items-baseline justify-between gap-4" data-testid="access-control-total">
            <span class="text-xs tracking-[0.12em] uppercase t-text-tertiary">{{ months }}-month total</span>
            <span class="t-heading text-2xl t-text tabular-nums">{{ money(c.total) }}</span>
          </div>
          <dl v-if="c.after.length" class="mt-4 space-y-2 text-sm">
            <div v-for="r in c.after" :key="r.label" class="flex justify-between gap-4">
              <dt class="t-text-secondary">{{ r.label }}</dt>
              <dd class="text-right font-semibold tabular-nums" :class="r.tone ? TONE[r.tone] : 't-text'">{{ r.value }}</dd>
            </div>
          </dl>
          <p v-if="c.note" class="mt-4 text-sm leading-relaxed t-text-secondary">{{ c.note }}</p>
        </article>
      </div>

      <p class="text-xs t-text-tertiary">
        Swiftlane's totals include its commitment discount on the $30/month base rate: 5% (1 year), 10% (3 years), 15% (5 years). Amazon Key's
        include the $40/month phone line it needs.
      </p>
    </div>
  </PageBlocksSection>
</template>

<style scoped>
/* The chosen timeframe: the theme's button, filled. */
.ac-term[aria-pressed="true"] {
  background: var(--theme-text-primary);
  color: var(--theme-bg-primary);
}
.ac-chart {
  --vis-axis-tick-label-color: var(--theme-text-muted);
  --vis-axis-label-color: var(--theme-text-secondary);
  --vis-axis-grid-color: var(--theme-border-light);
  --vis-axis-tick-label-font-size: 12px;
  --vis-axis-label-font-size: 13px;
}
/* Clips the held chart while the window is still being resized; only then, so
   the tooltip can reach past the chart's edge the rest of the time. */
.chart-box--held {
  overflow: hidden;
}
</style>
