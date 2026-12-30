/**
 * What a send would get wrong in its merge tags: the ones some recipients would see
 * blank, and the ones that go out as written. Pure; the send check route runs it over
 * the same values the send merges (docs/email-composer-tracking-plan.md, H5).
 */
import { MERGE_FIELD_BY_KEY, MERGE_TAG_RE, inlineFallback } from "./merge-fields";

export interface BlankTag {
  /** The tag as a sender writes it, e.g. `{{unit}}`. */
  tag: string;
  /** The recipients who would see nothing there. */
  missing: string[];
}

export interface MergeCheck {
  blanks: BlankTag[];
  /** Tags that go out as written: unknown, broken, or another service's. */
  foreign: string[];
}

/** Mailchimp `*|FNAME|*`, single-brace `{firstname}`, ExactTarget `%%FirstName%%`. */
const FOREIGN_RES = [/\*\|[A-Z0-9_:]+\|\*/g, /(?<!\{)\{[A-Za-z_]\w*\}(?!\})/g, /%%[A-Za-z_]\w*%%/g];
/** What is left of a tag the merge can't read: `{{first name}}`, `{{<b>unit</b>}}`, `{{unit}`. */
const BROKEN_RE = /\{\{[^{}]{0,120}\}{1,2}/g;

const visibleText = (s: string) => s.replace(/<!--[\s\S]*?-->|<style[\s\S]*?<\/style>|<mj-style[\s\S]*?<\/mj-style>/gi, "");
const withoutMarkup = (s: string) => s.replace(/<[^>]*>/g, "");

export function checkMergeTags(input: {
  /** Text the send merges: subject, greeting, body. */
  merged: Array<string | null | undefined>;
  /** Text the send does NOT merge, so any tag in it prints: the sign-off. */
  literal?: Array<string | null | undefined>;
  recipients: ReadonlyArray<{ id: string; values: Record<string, string> }>;
}): MergeCheck {
  const text = visibleText(input.merged.filter(Boolean).join("\n"));
  const literal = visibleText((input.literal ?? []).filter(Boolean).join("\n"));

  const bare = new Set<string>();
  const foreign = new Set<string>();

  const rest = text.replace(MERGE_TAG_RE, (match, token: string, inline?: string) => {
    const key = token.toLowerCase();
    const field = MERGE_FIELD_BY_KEY.get(key);
    if (!field) foreign.add(withoutMarkup(match));
    else if (inlineFallback(inline) === null && !field.fallback) bare.add(key);
    return "";
  });
  for (const m of literal.matchAll(MERGE_TAG_RE)) foreign.add(withoutMarkup(m[0]));
  for (const source of [rest, literal.replace(MERGE_TAG_RE, "")]) {
    for (const m of source.matchAll(BROKEN_RE)) foreign.add(withoutMarkup(m[0]));
    for (const re of FOREIGN_RES) for (const m of source.matchAll(re)) foreign.add(m[0]);
  }

  const blanks: BlankTag[] = [];
  for (const key of bare) {
    const missing = input.recipients.filter((r) => !r.values[key]?.trim()).map((r) => r.id);
    if (missing.length) blanks.push({ tag: `{{${key}}}`, missing });
  }
  return { blanks: blanks.sort((a, b) => b.missing.length - a.missing.length), foreign: [...foreign] };
}

/**
 * The author's own words as HTML the preflight checks can read: MJML's buttons and
 * images as links and images, without its head (defaults, not content). An editor's
 * empty paragraph, or MJML with nothing in it, reads as empty.
 */
export function checkableHtml(content: string | null | undefined, mode: "visual" | "mjml"): string {
  let html = visibleText(content ?? "");
  if (mode === "mjml") {
    html = html
      .replace(/<mj-head[\s\S]*?<\/mj-head>/gi, "")
      .replace(/<mj-button\b/gi, "<a")
      .replace(/<\/mj-button>/gi, "</a>")
      .replace(/<mj-image\b/gi, "<img");
  }
  const words = html
    .replace(/<(?:img|hr|table|mj-(?:carousel|social|raw|divider|include))\b[^>]*>/gi, "x")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#160;/g, " ")
    .trim();
  return words ? html : "";
}
