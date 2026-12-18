/**
 * The light on a Liquid Glass pane (`.lg`, earnest-ui.css): turns the rim's
 * brightest edge toward a mouse pointer by writing `--lg-light` on the pane.
 * Mouse only, and off under reduced motion; on leave the angle goes back to
 * the resting top-left light, which `.lg` eases to (docs/liquid-glass-study.html).
 */
import { onBeforeUnmount, type Ref } from "vue";

export function useGlassLight(el: Ref<HTMLElement | null>) {
  let frame = 0;
  let last: PointerEvent | null = null;

  const still = () =>
    typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function paint() {
    frame = 0;
    const pane = el.value;
    if (!pane || !last) return;
    const r = pane.getBoundingClientRect();
    const deg = (Math.atan2(last.clientY - (r.top + r.height / 2), last.clientX - (r.left + r.width / 2)) * 180) / Math.PI + 90;
    pane.style.setProperty("--lg-light", `${deg.toFixed(1)}deg`);
  }

  function onLightMove(e: PointerEvent) {
    if (e.pointerType !== "mouse" || still()) return;
    last = e;
    if (!frame) frame = requestAnimationFrame(paint);
  }

  function onLightLeave() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    last = null;
    el.value?.style.removeProperty("--lg-light");
  }

  onBeforeUnmount(onLightLeave);

  return { onLightMove, onLightLeave };
}
