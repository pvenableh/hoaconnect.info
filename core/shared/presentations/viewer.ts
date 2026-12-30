/**
 * The presentation viewer's arithmetic (docs/spec-meeting-presentations.md,
 * "Pages and components"): which slide `?slide=n` opens, what a key does,
 * which images load now, and the URL a slide image is asked for at.
 *
 * Pure: no DOM, no router. The viewer page and the editor's thumbnails use it.
 */

import { WIDTH_PRESETS, widthPreset } from "../asset-url";

/** Widths a slide image is asked for at: the full-width image presets, so a screen size never makes a new transform. */
export const SLIDE_IMAGE_WIDTHS = WIDTH_PRESETS;

/** A slide image through the asset proxy, at the full-width preset (WebP) for `width` (one of the ladder's steps). */
export function slideImageUrl(fileId: string, width: number): string {
  return `/api/directus/assets/${fileId}?key=${widthPreset(slideImageWidth(width))}`;
}

/** The smallest step that covers `cssWidth` at `dpr`, capped at the largest. */
export function slideImageWidth(cssWidth: number, dpr = 1): number {
  const wanted = Math.max(1, Math.round((Number(cssWidth) || 0) * Math.min(Math.max(Number(dpr) || 1, 1), 3)));
  return SLIDE_IMAGE_WIDTHS.find((w) => w >= wanted) ?? SLIDE_IMAGE_WIDTHS[SLIDE_IMAGE_WIDTHS.length - 1]!;
}

/** `?slide=n` (1-based) as a 0-based index into `count` slides. Anything else is the first slide. */
export function slideIndexFromQuery(raw: unknown, count: number): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const n = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value.trim()) : 1;
  if (count <= 0) return 0;
  return Math.min(Math.max(n, 1), count) - 1;
}

/** The `?slide=` value for a 0-based index; the first slide carries none. */
export function slideQueryFor(index: number): string | undefined {
  return index > 0 ? String(index + 1) : undefined;
}

export type ViewerAction = "next" | "prev" | "first" | "last" | "fullscreen" | "reveal";

/** What a key does in the viewer. Esc is the browser's own, for leaving full screen. R reveals a poll slide's counts. */
export function viewerKeyAction(e: { key: string; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }): ViewerAction | null {
  if (e.altKey || e.ctrlKey || e.metaKey) return null;
  switch (e.key) {
    case "ArrowRight":
    case "PageDown":
      return "next";
    case " ":
    case "Spacebar":
      return e.shiftKey ? "prev" : "next";
    case "ArrowLeft":
    case "PageUp":
      return "prev";
    case "Home":
      return "first";
    case "End":
      return "last";
    case "f":
    case "F":
      return "fullscreen";
    // A live poll's counts, for whoever works meetings (live-poll.ts).
    case "r":
    case "R":
      return "reveal";
    default:
      return null;
  }
}

/** Where an action lands from `index` among `count` slides. No wrap: the deck ends. */
export function viewerTarget(action: ViewerAction, index: number, count: number): number {
  const last = Math.max(0, count - 1);
  switch (action) {
    case "next":
      return Math.min(index + 1, last);
    case "prev":
      return Math.max(index - 1, 0);
    case "first":
      return 0;
    case "last":
      return last;
    default:
      return index;
  }
}

/**
 * How slide `index` loads while `active` is on screen: the active one now, its
 * neighbour ahead preloaded, the rest when they come near.
 */
export function slideLoading(index: number, active: number): "eager" | "lazy" {
  return index === active || index === active + 1 ? "eager" : "lazy";
}
