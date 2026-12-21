/**
 * Dock magnification for the rail (App/Rail.vue) and the public site's dock
 * (Org/Landing/LandingDock.vue), ported from Earnest's App/Rail.vue. With a
 * mouse on a wide screen, the chips near the pointer grow (peak 1.65× within
 * 160px) and their neighbours step aside; the pill grows at each end by however
 * far its end chips overhang. Off for touch, under reduced motion, and when
 * `compact`. Only the chip scales; the link (the hit target) slides with it at
 * its own size, so no target shrinks below --target-min.
 *
 * The chips are found by `[data-rail-app]` inside `railEl`, keyed by its value.
 */
import type { MaybeRefOrGetter, Ref } from "vue";

export function useRailMagnify(railEl: Ref<HTMLElement | null>, compact: MaybeRefOrGetter<boolean> = false, chip = 44) {
  const MAGNIFY_QUERY =
    "(min-width: 980px) and (any-hover: hover) and (any-pointer: fine) and (prefers-reduced-motion: no-preference)";
  const REACH = 160;
  const PEAK = 0.65;
  /** The chip's resting width: 44 on the public dock, less on the app rail. */
  const CHIP = chip;

  const magnifyMatches = ref(false);
  const magnify = computed(() => magnifyMatches.value && !toValue(compact));
  const scales = ref<Record<string, number>>({});
  const shifts = ref<Record<string, number>>({});
  const grow = ref({ left: 0, right: 0 });

  let query: MediaQueryList | null = null;
  const syncMagnify = () => {
    magnifyMatches.value = !!query?.matches;
    if (!magnify.value) reset();
  };
  // The window narrowed under the pointer: no chip keeps its shift.
  watch(magnify, (on) => {
    if (!on) reset();
  });
  onMounted(() => {
    if (typeof window.matchMedia !== "function") return;
    query = window.matchMedia(MAGNIFY_QUERY);
    syncMagnify();
    query.addEventListener("change", syncMagnify);
  });
  onBeforeUnmount(() => query?.removeEventListener("change", syncMagnify));

  function reset() {
    scales.value = {};
    shifts.value = {};
    grow.value = { left: 0, right: 0 };
  }

  function onPointerMove(e: PointerEvent) {
    if (!magnify.value || e.pointerType !== "mouse" || !railEl.value) return;
    const links = railEl.value.querySelectorAll<HTMLElement>("[data-rail-app]");
    // Measured from each link's resting centre: its current translate is taken
    // off, or the chips would chase their own shift.
    const data = Array.from(links, (el) => {
      const id = el.dataset.railApp!;
      const rect = el.getBoundingClientRect();
      const centre = rect.left + rect.width / 2 - (shifts.value[id] ?? 0);
      const t = Math.max(0, 1 - Math.abs(e.clientX - centre) / REACH);
      return { id, scale: 1 + t * t * (3 - 2 * t) * PEAK };
    });
    // Each chip's extra width pushes the ones after it right and those before it
    // left by half, so the gap opens round the pointer.
    const nextShifts: Record<string, number> = {};
    const nextScales: Record<string, number> = {};
    data.forEach((cur, i) => {
      let shift = 0;
      data.forEach((other, j) => {
        if (j === i) return;
        const half = ((other.scale - 1) * CHIP) / 2;
        shift += j < i ? half : -half;
      });
      nextShifts[cur.id] = shift;
      nextScales[cur.id] = cur.scale;
    });
    // The pill grows at each end by however far its end chips overhang.
    const overhang = (entry: (typeof data)[number] | undefined, sign: 1 | -1) =>
      entry ? Math.max(0, sign * (nextShifts[entry.id] ?? 0) + ((entry.scale - 1) * CHIP) / 2) : 0;
    scales.value = nextScales;
    shifts.value = nextShifts;
    grow.value = { left: overhang(data[0], -1), right: overhang(data[data.length - 1], 1) };
  }

  const pillStyle = computed(() =>
    grow.value.left || grow.value.right
      ? { "--rail-grow-l": `${grow.value.left.toFixed(2)}px`, "--rail-grow-r": `${grow.value.right.toFixed(2)}px` }
      : undefined
  );
  const linkStyle = (id: string) => {
    const x = shifts.value[id] ?? 0;
    return Math.abs(x) < 0.25 ? undefined : { transform: `translateX(${x.toFixed(2)}px)` };
  };
  const chipStyle = (id: string) => {
    const s = scales.value[id] ?? 1;
    return s === 1 ? undefined : { transform: `scale(${s.toFixed(3)})` };
  };

  return { magnify, reset, onPointerMove, pillStyle, linkStyle, chipStyle };
}
