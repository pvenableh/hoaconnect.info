import { computed, onBeforeUnmount, onMounted, ref, type Ref } from "vue";

/**
 * Keeps a chart from redrawing on every frame while its column slides.
 *
 * A unovis chart redraws whenever its box changes width, and each redraw
 * measures its axes and marks (~30ms). While a column slides (the Assistant
 * docking beside the page) that is a redraw every frame and the slide
 * stutters. So the chart is always drawn at a fixed width: while the box moves
 * it keeps the width it had and is stretched to fit, and it is redrawn once, at
 * the new width, when the box has held still for a moment.
 *
 * Fixed from the start, not only once a move begins: by the time a move is
 * noticed the chart has already been laid out at the first new width and would
 * redraw for it.
 *
 * Put `box` on a wrapper around the chart (with the `held` class clipping it
 * while stretched), and `drawnStyle` on a div between that wrapper and the
 * chart's container.
 */
export function useChartSettledWidth(settleMs = 160) {
  const box: Ref<HTMLElement | null> = ref(null);
  const drawnWidth = ref<number | null>(null);
  const boxWidth = ref(0);
  let settle: ReturnType<typeof setTimeout> | undefined;
  let watcher: ResizeObserver | undefined;

  onMounted(() => {
    if (!box.value || typeof ResizeObserver === "undefined") return;
    watcher = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? 0;
      if (!width) return;
      boxWidth.value = width;
      if (drawnWidth.value === null) {
        drawnWidth.value = width;
        return;
      }
      clearTimeout(settle);
      settle = setTimeout(() => {
        drawnWidth.value = boxWidth.value;
      }, settleMs);
    });
    watcher.observe(box.value);
  });

  onBeforeUnmount(() => {
    watcher?.disconnect();
    clearTimeout(settle);
  });

  const held = computed(
    () => drawnWidth.value !== null && drawnWidth.value !== boxWidth.value,
  );

  const drawnStyle = computed(() => {
    if (drawnWidth.value === null) return undefined;
    return {
      width: `${drawnWidth.value}px`,
      transform: held.value ? `scaleX(${boxWidth.value / drawnWidth.value})` : undefined,
      transformOrigin: "left top",
    };
  });

  return { box, held, drawnStyle };
}
