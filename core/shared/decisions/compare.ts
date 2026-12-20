/**
 * Side by side (docs/spec-decision-track.md, slice 4): which two or three
 * options are being compared.
 *
 * Pure.
 */
export const COMPARE_MAX = 3;
export const COMPARE_MIN = 2;

/**
 * Press one option's name: add it (dropping the one picked longest ago when
 * three are showing), or take it off while more than two remain. The answer
 * is in the order picked.
 */
export function toggleCompare(picked: readonly string[], key: string): string[] {
  if (picked.includes(key)) return picked.length > COMPARE_MIN ? picked.filter((k) => k !== key) : [...picked];
  return [...picked, key].slice(-COMPARE_MAX);
}
