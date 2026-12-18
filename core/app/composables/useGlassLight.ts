/**
 * The light on a Liquid Glass pane (`.lg`, earnest-ui.css): turns the rim's
 * brightest edge, and the glint inside the pane, toward the light by writing
 * `--lg-light`, `--lg-lx` and `--lg-ly` on the pane.
 *
 * With a mouse over the pane the light follows the pointer. Otherwise (touch,
 * or a mouse elsewhere) it travels round the rim as the page scrolls: the web's
 * stand-in for the iPhone's tilt, which a page cannot read without a
 * permission prompt. Off under reduced motion; at rest the light is top left
 * (docs/liquid-glass-study.html).
 */
import { onBeforeUnmount, onMounted, type Ref } from "vue";

const REST = -45;
/** Degrees of turn per pixel scrolled. */
const PER_PX = 0.35;

export function useGlassLight(el: Ref<HTMLElement | null>) {
  let frame = 0;
  let pointer: PointerEvent | null = null;
  let hovering = false;

  const still = () =>
    typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function setLight(pane: HTMLElement, deg: number) {
    const r = (deg * Math.PI) / 180;
    pane.style.setProperty("--lg-light", `${deg.toFixed(1)}deg`);
    pane.style.setProperty("--lg-lx", `${(50 + 58 * Math.sin(r)).toFixed(1)}%`);
    pane.style.setProperty("--lg-ly", `${(50 - 58 * Math.cos(r)).toFixed(1)}%`);
  }

  function paint() {
    frame = 0;
    const pane = el.value;
    if (!pane || still()) return;
    // Glass: Simple keeps the light at rest.
    if (document.documentElement.dataset.glass === "simple") return setLight(pane, REST);
    if (hovering && pointer) {
      const b = pane.getBoundingClientRect();
      setLight(pane, (Math.atan2(pointer.clientY - (b.top + b.height / 2), pointer.clientX - (b.left + b.width / 2)) * 180) / Math.PI + 90);
    } else {
      setLight(pane, REST + window.scrollY * PER_PX);
    }
  }

  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(paint);
  };

  function onLightMove(e: PointerEvent) {
    if (e.pointerType !== "mouse") return;
    hovering = true;
    pointer = e;
    schedule();
  }

  function onLightLeave() {
    hovering = false;
    pointer = null;
    schedule();
  }

  onMounted(() => window.addEventListener("scroll", schedule, { passive: true }));
  onBeforeUnmount(() => {
    window.removeEventListener("scroll", schedule);
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  });

  return { onLightMove, onLightLeave };
}
