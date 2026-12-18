/**
 * Low-end fallback: tag `<html class="lite">` once at boot on a device that
 * reports little memory or few cores (core/shared/motion/lite.ts). CSS drops
 * the backdrop blur to solid bars and stops the tile jiggle; AppBottomSheet
 * skips the page recede (the scrim still dims).
 *
 * A person's own Glass choice (Full or Simple, Appearance) wins over it.
 */
import { isLiteDevice } from "#core/shared/motion/lite";
import { GLASS_KEY } from "#core/shared/a11y/solid-surfaces";

export default defineNuxtPlugin(() => {
  if (!import.meta.client) return;
  const nav = window.navigator as Navigator & { deviceMemory?: number };
  if (!isLiteDevice({ deviceMemory: nav.deviceMemory, hardwareConcurrency: nav.hardwareConcurrency })) return;
  let chose: string | null = null;
  try {
    chose = window.localStorage.getItem(GLASS_KEY);
  } catch {
    // Storage blocked: no choice to honour.
  }
  if (chose === "full" || chose === "simple") return;
  document.documentElement.classList.add("lite");
});
