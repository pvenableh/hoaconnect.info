// useGlassMorph: a thick-glass popper grows out of its trigger and shrinks back
// into it (Liquid Glass v2, P7; docs/liquid-glass-study.html).
//
// The motion itself is CSS (earnest-ui.css, "P7: the morph"): a transform and
// opacity keyframe that starts from the trigger's box. This module only
// measures: once Reka has placed a popper, it reads the trigger's rect and the
// popper's, and writes the start pose as four custom properties on the popper.
// Without a trigger (none found, or reduced motion) the CSS falls back to a
// small grow from Reka's own transform origin.
//
// It reaches the poppers by their material (`.lg--thick[data-side]`: menus,
// submenus, popovers, selects, combobox, tooltips) and their triggers by the
// ARIA link Reka already writes (`aria-controls`, or `aria-describedby` for a
// tooltip), so app/components/ui stays as shipped. One observer on <body>'s
// children (Reka teleports every popper there) and one per open popper; no
// per-frame work.

export const MORPH_POPPER = ".lg--thick[data-side]";

/** Poppers whose trigger hides for the length of the morph, as in the study.
 *  Not tooltips (the pointer is on the trigger), submenus (the trigger is a
 *  row of the menu) or the combobox (the trigger is the field being typed in). */
const TRIGGER_HIDES = new Set(["dropdown-menu-content", "popover-content", "select-content"]);

export interface MorphBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * The popper's start pose: translate its top-left corner onto the trigger's and
 * scale it to the trigger's size (transform-origin 0 0). Scales are floored so
 * a very small trigger under a very large pane never collapses to nothing.
 */
export function morphStartPose(trigger: MorphBox, popper: MorphBox): Record<string, string> | null {
  if (!(popper.width > 0 && popper.height > 0 && trigger.width > 0 && trigger.height > 0)) return null;
  const sx = Math.max(0.05, Math.min(1, trigger.width / popper.width));
  const sy = Math.max(0.05, Math.min(1, trigger.height / popper.height));
  return {
    "--lg-morph-x": `${Math.round(trigger.left - popper.left)}px`,
    "--lg-morph-y": `${Math.round(trigger.top - popper.top)}px`,
    "--lg-morph-sx": sx.toFixed(4),
    "--lg-morph-sy": sy.toFixed(4),
  };
}

function isOpen(el: Element) {
  const s = el.getAttribute("data-state");
  return s === "open" || s === "delayed-open" || s === "instant-open";
}

/** Reka parks an unplaced popper at translate(0, -200%) until floating-ui lands it. */
function isPlaced(el: HTMLElement) {
  const wrapper = el.parentElement;
  if (!wrapper?.hasAttribute("data-reka-popper-content-wrapper")) return true;
  const t = wrapper.style.transform;
  return !!t && !t.includes("-200%");
}

function findTrigger(el: HTMLElement): HTMLElement | null {
  if (!el.id) return null;
  const id = CSS.escape(el.id);
  return document.querySelector<HTMLElement>(`[aria-controls="${id}"]`)
    ?? document.querySelector<HTMLElement>(`[aria-describedby~="${id}"]`);
}

function reducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// The trigger shows again when the morph ends, or after this at the latest
// (an animation that never fires `animationend`: a background tab, a popper
// removed mid-flight).
const TRIGGER_BACK_MS = 700;

export function installGlassMorph(): () => void {
  if (typeof window === "undefined" || typeof MutationObserver === "undefined") return () => {};

  const watched = new Map<Element, MutationObserver>();
  const triggers = new WeakMap<HTMLElement, HTMLElement>();
  const state = new WeakMap<HTMLElement, "open" | "closed">();

  function hideTrigger(popper: HTMLElement) {
    const trigger = triggers.get(popper);
    if (!trigger || !TRIGGER_HIDES.has(popper.getAttribute("data-slot") ?? "")) return;
    trigger.setAttribute("data-lg-morph-source", "");
    let done = false;
    const show = () => {
      if (done) return;
      done = true;
      trigger.removeAttribute("data-lg-morph-source");
      popper.removeEventListener("animationend", onEnd);
    };
    const onEnd = (e: AnimationEvent) => {
      if (e.target === popper) show();
    };
    popper.addEventListener("animationend", onEnd);
    setTimeout(show, TRIGGER_BACK_MS);
  }

  function visit(popper: HTMLElement) {
    if (reducedMotion()) return;
    const open = isOpen(popper);
    const was = state.get(popper);
    if (open && was !== "open") {
      if (!isPlaced(popper)) return; // the next style mutation brings us back
      state.set(popper, "open");
      const trigger = findTrigger(popper);
      if (!trigger) return;
      const wrapper = popper.parentElement ?? popper;
      const w = wrapper.getBoundingClientRect();
      const t = trigger.getBoundingClientRect();
      const pose = morphStartPose(
        { left: t.left, top: t.top, width: t.width, height: t.height },
        { left: w.left + popper.offsetLeft, top: w.top + popper.offsetTop, width: popper.offsetWidth, height: popper.offsetHeight },
      );
      if (!pose) return;
      for (const [k, v] of Object.entries(pose)) popper.style.setProperty(k, v);
      popper.setAttribute("data-lg-morph", "");
      triggers.set(popper, trigger);
      hideTrigger(popper);
    } else if (!open && was === "open") {
      state.set(popper, "closed");
      hideTrigger(popper);
    }
  }

  function watch(root: Element) {
    if (watched.has(root)) return;
    const poppers = root.matches(MORPH_POPPER) ? [root] : Array.from(root.querySelectorAll(MORPH_POPPER));
    if (!poppers.length) return;
    const mo = new MutationObserver((records) => {
      for (const r of records) {
        const target = r.target as HTMLElement;
        if (target.matches?.(MORPH_POPPER)) visit(target);
        else if (target.hasAttribute?.("data-reka-popper-content-wrapper")) {
          const p = target.querySelector<HTMLElement>(MORPH_POPPER);
          if (p) visit(p);
        }
      }
    });
    mo.observe(root, { subtree: true, attributes: true, attributeFilter: ["data-state", "style"] });
    watched.set(root, mo);
    for (const p of poppers) visit(p as HTMLElement);
  }

  const bodyObserver = new MutationObserver((records) => {
    for (const r of records) {
      r.addedNodes.forEach((n) => {
        if (n instanceof Element) watch(n);
      });
      r.removedNodes.forEach((n) => {
        const mo = watched.get(n as Element);
        if (mo) {
          mo.disconnect();
          watched.delete(n as Element);
        }
      });
    }
  });
  bodyObserver.observe(document.body, { childList: true });
  for (const el of Array.from(document.body.children)) watch(el);

  return () => {
    bodyObserver.disconnect();
    for (const mo of watched.values()) mo.disconnect();
    watched.clear();
  };
}
