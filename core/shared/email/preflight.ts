/**
 * The pre-send checklist: one list of what is wrong, or doubtful, about an
 * email before it goes. Pure checks over what the send sheet already knows.
 *
 * Self-contained on purpose (no Vue, Directus, org or client types, no other
 * imports): HOA Connect copies this file and its test as they are.
 *
 * Three levels. A BLOCK stops the send. A WARN lets it go once the sender has
 * ticked it ("I know"). A NOTE is worth saying and needs nothing. A field the caller does not know yet (`undefined`) is
 * skipped, never failed: a check that could not run is not a problem found.
 */

export type PreflightLevel = "block" | "warn" | "note";

export interface PreflightItem {
  /** Stable name of the check, e.g. `subject`. */
  id: string;
  level: PreflightLevel;
  /** One short line, what is wrong. */
  label: string;
  /** Sentence of detail, how to fix it. */
  detail: string;
  /** Changes when the problem does (a tick on the old problem does not count for a new one). */
  key: string;
}

export interface PreflightInput {
  /** The subject line as written (merge tags unrendered). undefined = not known. */
  subject?: string | null;
  /** The grey line after the subject. undefined = not known; null/'' = empty. */
  previewText?: string | null;
  /** True when this email sends its own, already-approved preview text: that check is skipped. */
  previewTextFixed?: boolean;
  /** The email's HTML. undefined = not known. */
  html?: string | null;
  /** How many people it goes to. null/undefined = not counted yet. */
  audience?: number | null;
  /** Has a test been sent to the sender? null/undefined = not known. */
  testSent?: boolean | null;
  /** Address-check results on the picked lists. null/undefined = never checked. */
  addressCounts?: { invalid: number; risky: number; unknown: number } | null;
  /** Which of those results the send leaves out. */
  leftOut?: readonly string[];
  /** Bare merge tags some recipients would see blank. */
  blankTags?: ReadonlyArray<{ tag: string; missing: number; total: number }>;
  /** Other services' tags that print as written. */
  foreignTags?: readonly string[];
}

export const SUBJECT_LONG = 70;
export const PREVIEW_MAX = 255;

const ADDRESS_FIX = {
  invalid: "They would bounce, which hurts how inboxes treat your next send. Tick “Leave out” above.",
  risky: "They bounce more often than most. Leave them out above if the list is old.",
  unknown: "Their mail server did not answer, so nobody can say. Leave them out above to be safe.",
} as const;

const n = (v: number) => v.toLocaleString("en-US");
const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

/** `<a>` tags whose href is empty, `#` or `javascript:`; merge-tag hrefs (`{{…}}`) are left alone. */
export function emptyLinks(html: string): number {
  let count = 0;

  for (const m of html.matchAll(/<a\b[^>]*>/gi)) {
    const href = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(m[0]);

    if (!href) {
      count++;
      continue;
    }

    const value = (href[1] ?? href[2] ?? "").trim();
    if (value.includes("{{")) continue;
    if (value === "" || value === "#" || /^javascript:/i.test(value)) count++;
  }

  return count;
}

/** `<img>` tags with no alt text. A 1-pixel image (a spacer) does not count. */
export function imagesWithoutAlt(html: string): number {
  let count = 0;

  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    if (/\s(?:width|height)\s*=\s*["']?1(?:px)?["'\s/>]/i.test(tag)) continue;
    const alt = /\salt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    if (!alt || (alt[1] ?? alt[2] ?? "").trim() === "") count++;
  }

  return count;
}

/** Everything wrong or doubtful, blocks first. An empty list = nothing to say. */
export function runPreflight(input: PreflightInput): PreflightItem[] {
  const items: PreflightItem[] = [];

  const add = (level: PreflightLevel, id: string, label: string, detail: string, key = id) =>
    items.push({ id, level, label, detail, key: `${id}|${key}` });

  if (input.subject !== undefined) {
    const subject = (input.subject ?? "").trim();

    if (!subject) {
      add("block", "subject", "No subject line", "Add a subject in the builder. An email with none goes to spam folders.");
    } else if (subject.length > SUBJECT_LONG) {
      add(
        "warn",
        "subject-long",
        `Subject is ${subject.length} characters`,
        `Inboxes cut it off after about ${SUBJECT_LONG}. Put the point first.`,
        String(subject.length)
      );
    }
  }

  if (!input.previewTextFixed && input.previewText !== undefined) {
    const preview = (input.previewText ?? "").trim();

    if (preview.length > PREVIEW_MAX) {
      add("block", "preview-long", "Preview text is too long", `Keep it to ${PREVIEW_MAX} characters or fewer.`);
    } else if (!preview) {
      add("note", "preview-empty", "No preview text", "The grey line after the subject will show the first words of the email instead.");
    }
  }

  if (input.audience != null && input.audience <= 0) {
    add("block", "audience", "Nobody to send to", "Pick a list or segment with at least one person left in it.");
  }

  if (input.html !== undefined) {
    const html = input.html ?? "";

    if (!html.trim()) {
      add("block", "html", "The email is empty", "There is nothing in it to send.");
    } else {
      const links = emptyLinks(html);

      if (links) {
        add(
          "warn",
          "links",
          `${n(links)} ${plural(links, "link goes", "links go")} nowhere`,
          "It has no address, so a tap on it does nothing. Add the address or remove the link.",
          String(links)
        );
      }

      const images = imagesWithoutAlt(html);

      if (images) {
        add(
          "warn",
          "alt",
          `${n(images)} ${plural(images, "image has", "images have")} no alt text`,
          "People who block images, or use a screen reader, see nothing there.",
          String(images)
        );
      }
    }
  }

  for (const b of input.blankTags ?? []) {
    add(
      "warn",
      `blank:${b.tag}`,
      `${b.tag} is blank for ${n(b.missing)} of ${n(b.total)}`,
      `Write ${b.tag.replace(/\s*\}\}$/, "|there}}")} to fill it.`,
      `${b.missing}/${b.total}`
    );
  }

  if (input.foreignTags?.length) {
    const tags = input.foreignTags.join(" ");

    add(
      "warn",
      "foreign-tags",
      `${tags} ${input.foreignTags.length === 1 ? "is" : "are"} not merge tags here`,
      "It prints as written. Use a {{first_name}} style tag instead.",
      tags
    );
  }

  if (input.addressCounts) {
    const out = new Set(input.leftOut ?? []);

    for (const r of ["invalid", "risky", "unknown"] as const) {
      const count = input.addressCounts[r];

      if (count > 0 && !out.has(r)) {
        add(
          "warn",
          `addresses:${r}`,
          `${n(count)} ${r} ${plural(count, "address is", "addresses are")} still in`,
          ADDRESS_FIX[r],
          String(count)
        );
      }
    }
  }

  if (input.testSent === false) {
    add("warn", "test", "No test email yet", "Send yourself a test to see it in a real inbox first.");
  }

  const rank = { block: 0, warn: 1, note: 2 } as const;
  return items.sort((a, b) => rank[a.level] - rank[b.level]);
}

/** Can Send go? No block, and every warning ticked (notes need nothing) (`acknowledged` = the items' `key`s). */
export function preflightAllows(items: readonly PreflightItem[], acknowledged: ReadonlySet<string>): boolean {
  return items.every((i) => i.level === "note" || (i.level === "warn" && acknowledged.has(i.key)));
}
