/**
 * The header's title hand-off, on Earnest's thresholds (its `useTitleCollapse`):
 * the page title rolls into the bar once the window has scrolled past 28px and
 * hands back once it is within 12px of the top. The gap between the two is the
 * hysteresis that keeps a page parked on the line from flickering while a
 * trackpad settles.
 */
export const TITLE_COLLAPSE_AT = 28;
export const TITLE_RESTORE_AT = 12;

export function nextTitleCollapsed(collapsed: boolean, scrollY: number): boolean {
  if (!collapsed && scrollY > TITLE_COLLAPSE_AT) return true;
  if (collapsed && scrollY < TITLE_RESTORE_AT) return false;
  return collapsed;
}
