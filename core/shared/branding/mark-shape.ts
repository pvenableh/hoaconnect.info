/**
 * A community has two marks: a logo of any shape (emails, the app header, sign-in
 * and public pages) and a square icon (the community switcher, the browser tab and
 * the Home Screen). Where a slot needs the icon and there is none, the logo stands
 * in: cropped in the switcher's round badge, small on the Home Screen tile.
 */
export interface MarkSize {
  width: number;
  height: number;
}

/** Off square by more than this and the crop shows. */
const SQUARE_TOLERANCE = 0.05;

const known = (s: MarkSize | null | undefined): s is MarkSize => !!s && s.width > 0 && s.height > 0;

export function isSquareMark(size: MarkSize): boolean {
  const ratio = size.width / size.height;
  return Math.abs(ratio - 1) <= SQUARE_TOLERANCE;
}

/** What to fix about the icon, in plain words; null when it's fine or the size isn't known. */
export function iconHint(marks: {
  hasLogo: boolean;
  hasIcon: boolean;
  logo?: MarkSize | null;
  icon?: MarkSize | null;
}): string | null {
  if (marks.hasIcon) {
    if (!known(marks.icon) || isSquareMark(marks.icon)) return null;
    return `This icon isn't square (${marks.icon.width} × ${marks.icon.height}px), so its edges are cut off.`;
  }
  if (!marks.hasLogo || !known(marks.logo) || isSquareMark(marks.logo)) return null;
  return "Your logo isn't square, so it's cropped in the community switcher. Add a square icon to fix that.";
}
