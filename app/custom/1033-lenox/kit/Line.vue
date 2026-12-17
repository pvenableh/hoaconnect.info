<!--
  The page's cumulative cost chart. It takes the data the old chart took
  (`labels` and `datasets[].label` / `.data`) and draws the same three lines
  over soft fills with the app's chart library: UniFi purple, Swiftlane blue,
  Amazon Key amber, dollars up the side, months along the bottom, the legend
  underneath.
-->
<script setup lang="ts">
import { VisXYContainer, VisLine, VisArea, VisAxis, VisCrosshair, VisTooltip } from "@unovis/vue";

const props = defineProps<{
  data: { labels: string[]; datasets: { label: string; data: number[] }[] };
  options?: unknown;
}>();

const COLORS = ["#8B5CF6", "#3B82F6", "#F59E0B"];
type Point = { label: string; values: number[] };

const points = computed<Point[]>(() => props.data.labels.map((label, i) => ({ label, values: props.data.datasets.map((d) => d.data[i] ?? 0) })));
const series = computed(() => props.data.datasets.map((d, i) => ({ label: d.label, color: COLORS[i % COLORS.length]! })));
const x = (_: Point, i: number) => i;
const y = computed(() => series.value.map((_, s) => (d: Point) => d.values[s] ?? 0));
const colors = computed(() => series.value.map((s) => s.color));
const money = (n: number) => `$${Math.round(n).toLocaleString()}`;
const tickFormat = (i: number) => points.value[Math.round(i)]?.label ?? "";
const numTicks = computed(() => Math.min(points.value.length, 7));
</script>

<template>
  <div class="ac-chart flex h-full flex-col">
    <ClientOnly>
      <div class="min-h-0 flex-1">
        <VisXYContainer :data="points" :height="250" :margin="{ top: 8, right: 16, bottom: 8, left: 8 }" :y-domain="[0, undefined]">
          <!-- One area per system: a single area with three values would stack them. -->
          <VisArea v-for="(fn, i) in y" :key="i" :x="x" :y="fn" :color="colors[i]" :opacity="0.12" curve-type="monotoneX" />
          <VisLine :x="x" :y="y" :color="colors" :line-width="3" curve-type="monotoneX" />
          <VisAxis type="x" label="Time Period" :tick-format="tickFormat" :num-ticks="numTicks" :grid-line="true" />
          <VisAxis type="y" label="Cumulative Cost ($)" :tick-format="(v: number) => money(v)" :grid-line="true" :num-ticks="6" />
          <VisCrosshair :template="() => ''" :color="colors" />
          <VisTooltip>
            <template #default="{ data: d }">
              <div v-if="d" class="rounded-lg border border-gray-200 bg-white/95 p-3 text-sm shadow-lg">
                <div class="mb-1 font-semibold text-gray-800">{{ d.label }}</div>
                <div v-for="(s, i) in series" :key="s.label" class="flex items-center gap-1.5 text-gray-700">
                  <span class="h-2 w-2 rounded-full" :style="{ backgroundColor: s.color }" />
                  <span>{{ s.label }}:</span>
                  <span class="ml-auto pl-3 tabular-nums">{{ money(d.values[i] ?? 0) }}</span>
                </div>
              </div>
            </template>
          </VisTooltip>
        </VisXYContainer>
      </div>
    </ClientOnly>
    <ul class="mt-3 flex flex-wrap items-center justify-center gap-x-6 gap-y-1 text-sm font-semibold text-gray-700">
      <li v-for="s in series" :key="s.label" class="flex items-center gap-2">
        <span class="h-2.5 w-2.5 rounded-full" :style="{ backgroundColor: s.color }" aria-hidden="true" />{{ s.label }}
      </li>
    </ul>
  </div>
</template>

<style scoped>
.ac-chart {
  --vis-axis-tick-label-color: #6b7280;
  --vis-axis-label-color: #374151;
  --vis-axis-grid-color: rgba(156, 163, 175, 0.2);
  --vis-axis-tick-label-font-size: 12px;
  --vis-axis-label-font-size: 14px;
}
</style>
