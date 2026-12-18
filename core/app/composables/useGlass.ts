// useGlass: the Appearance setting behind core/shared/a11y/solid-surfaces.ts.
//
// Full, Simple or Solid, per device (localStorage): someone's phone and their
// desktop can differ. The head script stamps `data-glass` (and, for Solid, the
// existing `data-a11y-solid`) from the same key before first paint; this keeps
// it and the control in step. The person's choice wins over `html.lite`.

import {
  GLASS_ATTR,
  GLASS_KEY,
  SOLID_SURFACES_ATTR,
  SOLID_SURFACES_KEY,
  resolveGlass,
  type GlassMode,
} from "#core/shared/a11y/solid-surfaces";
import { isLiteDevice } from "#core/shared/motion/lite";

function readGlass(): GlassMode {
  try {
    const nav = window.navigator as Navigator & { deviceMemory?: number };
    return resolveGlass({
      stored: window.localStorage.getItem(GLASS_KEY),
      legacySolid: window.localStorage.getItem(SOLID_SURFACES_KEY),
      lite: isLiteDevice({ deviceMemory: nav.deviceMemory, hardwareConcurrency: nav.hardwareConcurrency }),
    });
  } catch {
    return "full";
  }
}

export function useGlass() {
  const glass = useState<GlassMode | null>("glass-mode", () => null);
  if (import.meta.client && glass.value === null) glass.value = readGlass();

  function setGlass(next: GlassMode): void {
    glass.value = next;
    if (!import.meta.client) return;
    const html = document.documentElement;
    html.setAttribute(GLASS_ATTR, next);
    html.toggleAttribute(SOLID_SURFACES_ATTR, next === "solid");
    // A chosen Full or Simple beats the weak-device fallback.
    if (next !== "solid") html.classList.remove("lite");
    try {
      window.localStorage.setItem(GLASS_KEY, next);
      window.localStorage.removeItem(SOLID_SURFACES_KEY);
    } catch {
      // Private mode or storage full: the attributes still hold for this visit.
    }
  }

  return { glass: computed<GlassMode>(() => glass.value ?? "full"), setGlass };
}
