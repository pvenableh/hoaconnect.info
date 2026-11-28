// Width classes (docs/plan-apple-platform-direction.md §4): lay out by WIDTH,
// never by device. A narrow Mac window and an iPad in a third-width split both
// get the phone layout; a phone on its side gets the regular one.
//
//   compact  < 640px        iPhone upright, narrow window
//   regular  640 – 1023px   iPad portrait, half window, iPhone on its side
//   wide     ≥ 1024px       Mac, iPad landscape
//
// The lines are Tailwind's `sm` and `lg`, so a template's `sm:` / `lg:` and a
// script's widthClass change at the same pixel.
//
// The pointer is a separate axis: an iPad with a trackpad is regular AND fine,
// a touchscreen laptop is wide AND coarse. It reads the PRIMARY pointer
// (`pointer:`), not `any-pointer:`.

export type WidthClass = "compact" | "regular" | "wide";
export type PointerKind = "fine" | "coarse" | "none";

export const REGULAR_MIN_PX = 640;
export const WIDE_MIN_PX = 1024;
/**
 * Not a fourth class: the line inside `wide` from which the slide-over docks
 * as an inspector beside the list (session 8, E§6g). At 1024 a 28rem column
 * would leave the list about 550px; from 1280 it leaves 800.
 */
export const INSPECTOR_MIN_PX = 1280;

export const COMPACT_QUERY = `(max-width: ${REGULAR_MIN_PX - 1}px)`;
export const WIDE_QUERY = `(min-width: ${WIDE_MIN_PX}px)`;
export const INSPECTOR_QUERY = `(min-width: ${INSPECTOR_MIN_PX}px)`;
export const POINTER_FINE_QUERY = "(pointer: fine)";
export const POINTER_COARSE_QUERY = "(pointer: coarse)";

export function widthClassFor(compact: boolean, wide: boolean): WidthClass {
  if (compact) return "compact";
  return wide ? "wide" : "regular";
}

export function pointerFor(fine: boolean, coarse: boolean): PointerKind {
  if (fine) return "fine";
  return coarse ? "coarse" : "none";
}
