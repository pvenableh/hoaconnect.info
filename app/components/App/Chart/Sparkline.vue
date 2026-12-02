<script setup lang="ts">
/**
 * A line with no axes: the shape of a series in a strip of space, beside a
 * number. Dues this month, open requests this week. Draws in once on mount,
 * reads --chart-1, and says so when there are fewer than two points.
 *
 * Client-only with a reserved box, so the row never shifts on hydration.
 *
 * It draws in by uncovering left to right (a clip), not by a stroke dash: with
 * `vector-effect: non-scaling-stroke` WebKit measures a `pathLength` dash in
 * screen space, so on an iPhone the line stopped short of its last points.
 */
const props = withDefaults(
  defineProps<{
    values: number[];
    width?: number;
    height?: number;
    /** Accessible name for the line, e.g. "Dues, last 12 months". */
    label?: string;
    /** Take the container's width (a card of its own) instead of `width`. */
    fill?: boolean;
  }>(),
  { width: 120, height: 32 },
);

const drawn = ref(false);
onMounted(() => requestAnimationFrame(() => (drawn.value = true)));

const points = computed(() => {
  const v = props.values;
  if (v.length < 2) return "";
  const min = Math.min(...v);
  const span = Math.max(...v) - min || 1;
  return v
    .map((n, i) => `${(i / (v.length - 1)) * 100},${100 - ((n - min) / span) * 100}`)
    .join(" ");
});
</script>

<template>
  <ClientOnly>
    <div v-if="values.length < 2" class="flex items-center" :style="{ height: `${height}px`, width: fill ? '100%' : `${width}px` }">
      <!-- allow-bare-empty: a figure beside a number, its note is inline copy, not a page empty state -->
      <span class="type-micro t-text-muted">No trend yet</span>
    </div>
    <svg
      v-else
      role="img"
      :aria-label="label ?? 'Trend'"
      :width="fill ? '100%' : width"
      :height="height"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      class="mark-draw overflow-visible"
      :class="{ 'is-drawn': drawn }"
    >
      <polyline
        :points="points"
        fill="none"
        stroke="var(--chart-1)"
        stroke-width="2.5"
        stroke-linejoin="round"
        stroke-linecap="round"
        vector-effect="non-scaling-stroke"
      />
    </svg>
    <template #fallback>
      <div :style="{ height: `${height}px`, width: fill ? '100%' : `${width}px` }" />
    </template>
  </ClientOnly>
</template>

<style scoped>
/* Uncovered left to right. The inset keeps the round caps and the stroke that
   overflows the box (overflow-visible) from being clipped once drawn. */
.mark-draw {
  clip-path: inset(-4px 100% -4px -4px);
}
.mark-draw.is-drawn {
  clip-path: inset(-4px -4px -4px -4px);
  transition: clip-path 640ms var(--ease-out-expo);
}
@media (prefers-reduced-motion: reduce) {
  .mark-draw,
  .mark-draw.is-drawn {
    clip-path: none;
    transition: none;
  }
}
</style>
