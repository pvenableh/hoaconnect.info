/**
 * The callout at the foot of a letter from the board ("We are here for you"):
 * what an admin may set (`block_settings.email_callout`, with its photo in
 * `email_callout_image`), and the words and colours an email draws. Pure.
 *
 * Unset means on, with the default words over the public page's photo, or over
 * the community's colour when there is no photo.
 */
import { contrastRatio } from "../color-contrast";

export const CALLOUT_HEADING_MAX = 60;
export const CALLOUT_MESSAGE_MAX = 200;
export const CALLOUT_HEADING = "We are here for you";
/** Behind the photo while it loads, and where the community's colour is too light for white words. */
const DARK = "#1f2a3a";

export interface CalloutSettings {
  on: boolean;
  /** Blank is the default. */
  heading: string;
  message: string;
}

const line = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** The stored value read safely. */
export function readCallout(stored: unknown): CalloutSettings {
  const from = stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
  return { on: from.off !== true, heading: line(from.heading, CALLOUT_HEADING_MAX), message: line(from.message, CALLOUT_MESSAGE_MAX) };
}

/** What to store: null when it is the default callout. */
export function calloutToStore(typed: CalloutSettings): Record<string, string | boolean> | null {
  const heading = line(typed.heading, CALLOUT_HEADING_MAX);
  const message = line(typed.message, CALLOUT_MESSAGE_MAX);
  const out = { ...(typed.on ? {} : { off: true }), ...(heading ? { heading } : {}), ...(message ? { message } : {}) };
  return Object.keys(out).length ? out : null;
}

/** The default message never promises a reply the board would not get: without a reply address it points at a request, or at nothing. */
export function defaultCalloutMessage(reach: { replies: boolean; requests: boolean }): string {
  if (reach.replies) return "Questions, concerns or ideas? Reply to this email and the board will see it.";
  if (reach.requests) return "Questions, concerns or ideas? Send a request and the board will see it.";
  return "Your board is working for you and your neighbors.";
}

/** White words read on it at 4.5:1, or the dark default. */
export function calloutColor(primary: string | null | undefined): string {
  return primary && /^#[\da-f]{6}$/i.test(primary) && (contrastRatio(primary, "#ffffff") ?? 0) >= 4.5 ? primary : DARK;
}

/**
 * The photo as Directus draws it for the callout: cropped, a JPEG (Outlook
 * draws no WebP) and darkened in the file itself, since a mail app may skip a
 * tint laid over it. At 0.45 a pure white photo still holds white words at 4.5:1.
 */
export function calloutPhotoUrl(directusUrl: string, fileId: string | null | undefined): string | null {
  if (!directusUrl || !fileId) return null;
  const dark = encodeURIComponent(JSON.stringify([["modulate", { brightness: 0.45 }]]));
  return `${directusUrl.replace(/\/+$/, "")}/assets/${encodeURIComponent(fileId)}?width=1160&height=480&fit=cover&format=jpg&quality=75&transforms=${dark}`;
}

export interface EmailCallout {
  heading: string;
  message: string;
  /** The part of the default message that links to a new request, and where. */
  link?: { text: string; href: string };
  photoUrl: string | null;
  color: string;
}

const idOf = (file: unknown) => (typeof file === "string" ? file : ((file as { id?: string } | null)?.id ?? null)) || null;

export function emailCallout(o: {
  settings: unknown;
  heroImage?: unknown;
  replies: boolean;
  requestHref: string | null;
  directusUrl: string;
}): EmailCallout | null {
  const s = (o.settings && typeof o.settings === "object" ? o.settings : {}) as { email_callout?: unknown; email_callout_image?: unknown; colors?: Array<{ primary?: string | null }> | null };
  const set = readCallout(s.email_callout);
  if (!set.on) return null;
  const usesRequest = !set.message && !o.replies && !!o.requestHref;
  return {
    heading: set.heading || CALLOUT_HEADING,
    message: set.message || defaultCalloutMessage({ replies: o.replies, requests: !!o.requestHref }),
    ...(usesRequest ? { link: { text: "Send a request", href: o.requestHref! } } : {}),
    photoUrl: calloutPhotoUrl(o.directusUrl, idOf(s.email_callout_image) ?? idOf(o.heroImage)),
    color: calloutColor(Array.isArray(s.colors) ? s.colors[0]?.primary : null),
  };
}
