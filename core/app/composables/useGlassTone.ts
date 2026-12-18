/**
 * Adaptive ink for floating glass (`.lg`): over a photo marked `data-tone`
 * ("light" or "dark", measured at upload) the control wears the opposite
 * material, so its glyphs stay readable (`.lg--over-dark` / `.lg--over-light`,
 * earnest-ui.css). Scroll (passive) and resize schedule one read per frame:
 * the `[data-tone]` element under the control's centre decides.
 *
 * Off, and the classes cleared, under Reduce Transparency, Increase Contrast,
 * Solid glass, `html.lite` and the person's "Adapt to photos" switch
 * (`data-adapt="off"`).
 */
import { onBeforeUnmount, onMounted, type Ref } from "vue";
import { onGlassQueryChange } from "./useGlassLens";

export type PhotoTone = "light" | "dark";

/** Pure: is adapting switched off for this document? */
export function adaptOff(root: HTMLElement, media: (q: string) => boolean): boolean {
  return (
    root.dataset.adapt === "off" ||
    root.dataset.glass === "solid" ||
    root.hasAttribute("data-a11y-solid") ||
    root.classList.contains("lite") ||
    media("(prefers-reduced-transparency: reduce)") ||
    media("(prefers-contrast: more)")
  );
}

/** Pure: the tone of the first `[data-tone]` ancestor among the stack at a point. */
export function toneFromStack(stack: Element[], pane: Element): PhotoTone | null {
  for (const node of stack) {
    if (pane.contains(node)) continue;
    const holder = node.closest<HTMLElement>("[data-tone]");
    const tone = holder?.dataset.tone;
    if (tone === "light" || tone === "dark") return tone;
  }
  return null;
}

export function useGlassTone(el: Ref<HTMLElement | null>) {
  let frame = 0;

  const matches = (q: string) => typeof window.matchMedia === "function" && window.matchMedia(q).matches;

  function apply(pane: HTMLElement, tone: PhotoTone | null) {
    pane.classList.toggle("lg--over-dark", tone === "dark");
    pane.classList.toggle("lg--over-light", tone === "light");
  }

  function update() {
    frame = 0;
    const pane = el.value;
    if (!pane) return;
    if (adaptOff(document.documentElement, matches)) return apply(pane, null);
    const b = pane.getBoundingClientRect();
    if (!b.width || !b.height) return;
    const stack = document.elementsFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    apply(pane, toneFromStack(stack, pane));
  }

  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };

  let observer: MutationObserver | null = null;
  let unQuery: (() => void) | null = null;
  onMounted(() => {
    window.addEventListener("scroll", schedule, { passive: true, capture: true });
    window.addEventListener("resize", schedule, { passive: true });
    // The person's switches change <html> attributes without a scroll.
    observer = new MutationObserver(schedule);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-adapt", "data-glass", "data-a11y-solid", "class"],
    });
    unQuery = onGlassQueryChange(schedule);
    schedule();
  });
  onBeforeUnmount(() => {
    window.removeEventListener("scroll", schedule, { capture: true });
    window.removeEventListener("resize", schedule);
    observer?.disconnect();
    unQuery?.();
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  });

  return { refresh: schedule };
}
