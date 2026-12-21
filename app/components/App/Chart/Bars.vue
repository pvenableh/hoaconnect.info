<script setup lang="ts">
/**
 * Bars over a categorical axis — stacked when the parts sum to something a
 * reader cares about (requests by status per type), grouped when they're
 * separate quantities being compared side by side.
 *
 * The x axis is index-based rather than value-based on purpose: the categories
 * are months or labels, not numbers, and letting unovis infer a numeric scale
 * from "Jan" produces an axis that lies.
 */
import { VisXYContainer, VisStackedBar, VisGroupedBar, VisAxis, VisTooltip } from "@unovis/vue";
import { StackedBar, GroupedBar } from "@unovis/ts";
import { useChartSettledWidth } from "#core/app/composables/useChartSettledWidth";
import { chartDatum, chartTip } from "#core/app/composables/useChartTip";
import { resolveSeries, type ChartSeries } from "#core/app/composables/useChartColors";

interface Row {
  label: string;
  [key: string]: string | number;
}

const props = withDefaults(
  defineProps<{
    data: Row[];
    series: ChartSeries[];
    /** Stack the series instead of putting them side by side. */
    stacked?: boolean;
    height?: number;
    /** Formats a value in the tooltip and on the y axis. */
    format?: (n: number) => string;
    /** Hide the legend when a single series makes it redundant. */
    hideLegend?: boolean;
    /**
     * Colour each BAR instead of each series. Only meaningful with one series,
     * where the category is the x value rather than the stack — an ageing
     * chart, where "90 days +" should be red because of what it means.
     */
    colorByRow?: (row: Row, index: number) => string;
  }>(),
  { height: 200, stacked: true },
);

// Draws at a fixed width while its column slides; redraws once it settles.
const { box, held, drawnStyle } = useChartSettledWidth();

/**
 * A bar was tapped. Emits the category's row, so a page can turn it into a
 * filter (ResourceIndex's summary slot). Per bar, not per stacked piece.
 */
const emit = defineEmits<{ select: [row: Row] }>();
// unovis hands the handler its bar record; the row the page gave us is `datum`.
const onBarClick = (d: unknown) => emit("select", ((d as { datum?: Row })?.datum ?? d) as Row);
const stackedEvents = { [StackedBar.selectors.bar]: { click: onBarClick } };
const groupedEvents = { [GroupedBar.selectors.bar]: { click: onBarClick } };

const fmt = (n: number) => (props.format ? props.format(n) : String(n));

const resolved = computed(() => resolveSeries(props.series));

const x = (_: Row, i: number) => i;
const y = computed(() => resolved.value.map((s) => (d: Row) => Number(d[s.key] ?? 0)));
// One series + colorByRow → a per-datum accessor; otherwise one colour per
// series, which is what unovis expects for a stack.
const color = computed(() =>
  props.colorByRow && resolved.value.length === 1
    ? (d: Row, i: number) => props.colorByRow!(d, i)
    : resolved.value.map((s) => s.color),
);

// One tick per bar, at its index: asked for `numTicks` alone, d3 also ticks
// between bars (0, 0.5, 1 for two), and a rounded half-tick repeats a label.
const tickValues = computed(() => props.data.map((_, i) => i));
const tickFormat = (i: number) => (Number.isInteger(i) ? props.data[i]?.label ?? "" : "");

const legend = computed(() =>
  resolved.value.map((s) => ({ key: s.key, label: s.label, color: s.color })),
);

// A row's total, for the tooltip header — the thing a stacked bar is actually
// showing and the one number the segments don't give you directly. Not shown
// for bars side by side: money in plus money out is no one's number.
const rowTotal = (d: Row) =>
  resolved.value.reduce((sum, s) => sum + Number(d[s.key] ?? 0), 0);

const tipOf = (d: unknown) => {
  const row = chartDatum<Row>(d);
  return chartTip({
    title: row.label,
    note: props.stacked && props.series.length > 1 ? fmt(rowTotal(row)) : undefined,
    rows: resolved.value.map((s) => ({
      label: s.label,
      color: props.colorByRow && resolved.value.length === 1 ? props.colorByRow(row, props.data.indexOf(row)) : s.color,
      value: fmt(Number(row[s.key] ?? 0)),
    })),
  });
};
const tipTriggers = { [StackedBar.selectors.bar]: tipOf, [GroupedBar.selectors.bar]: tipOf };
</script>

<template>
  <div>
    <div ref="box" :class="{ 'chart-box--held': held }">
      <div :style="drawnStyle">
        <VisXYContainer
          :data="data"
          :height="height"
          :margin="{ top: 8, right: 8, bottom: 24, left: 40 }"
        >
          <VisStackedBar
            v-if="stacked"
            :x="x"
            :y="y"
            :color="color"
            :roundedCorners="4"
            :barPadding="0.25"
            :events="stackedEvents"
          />
          <VisGroupedBar
            v-else
            :x="x"
            :y="y"
            :color="color"
            :roundedCorners="4"
            :barPadding="0.2"
            :groupPadding="0.1"
            :events="groupedEvents"
          />
          <VisAxis type="x" :tickFormat="tickFormat" :tickValues="tickValues" :gridLine="false" />
          <VisAxis type="y" :tickFormat="(v: number) => fmt(v)" :gridLine="true" :numTicks="4" />
          <VisTooltip :triggers="tipTriggers" />
        </VisXYContainer>
      </div>
    </div>

    <AppChartLegend v-if="!hideLegend && series.length > 1" :series="legend" />
  </div>
</template>

<style scoped>
/* Clips the held chart while its column is still moving; only then, so the
   tooltip can reach past the chart's edge the rest of the time. */
.chart-box--held {
  overflow: hidden;
}
</style>
