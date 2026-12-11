/**
 * Low-end fallback: tag `<html class="lite">` once at boot on a device that
 * reports little memory or few cores (core/shared/motion/lite.ts). CSS drops
 * the backdrop blur to solid bars and stops the tile jiggle; AppBottomSheet
 * skips the page recede (the scrim still dims).
 */
import { isLiteDevice } from "#core/shared/motion/lite";

export default defineNuxtPlugin(() => {
  if (!import.meta.client) return;
  const nav = window.navigator as Navigator & { deviceMemory?: number };
  if (isLiteDevice({ deviceMemory: nav.deviceMemory, hardwareConcurrency: nav.hardwareConcurrency })) {
    document.documentElement.classList.add("lite");
  }
});
