/**
 * The low-end fallback (plan-home-hybrid (b), "Performance on low-end phones").
 *
 * A device is "lite" when Chromium reports at most 2 GB of memory or at most
 * 4 logical cores. Safari and Firefox report neither (deviceMemory is
 * Chromium-only and Safari caps hardwareConcurrency reporting), so an unknown
 * value never counts: iPhones handle the blur and the recede well.
 *
 * Under `html.lite` the blurred bars fall back to solid, the page does not
 * recede behind a sheet (the scrim still dims) and tiles do not jiggle.
 * Set once at boot by core/app/plugins/lite.client.ts.
 */
export interface LiteSignals {
  deviceMemory?: number;
  hardwareConcurrency?: number;
}

export const LITE_MAX_MEMORY_GB = 2;
export const LITE_MAX_CORES = 4;

export function isLiteDevice({ deviceMemory, hardwareConcurrency }: LiteSignals): boolean {
  const known = (n: number | undefined): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
  if (known(deviceMemory) && deviceMemory <= LITE_MAX_MEMORY_GB) return true;
  if (known(hardwareConcurrency) && hardwareConcurrency <= LITE_MAX_CORES) return true;
  return false;
}
