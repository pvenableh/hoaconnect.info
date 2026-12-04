/**
 * Adding many spaces at once (docs/spec-spaces.md, "Routes" › POST /bulk):
 * a pattern ("P-1 … P-28") and/or pasted labels, one type and map for all.
 * Like the units bulk-add sheet (core/shared/units/bulk-units.ts), the sheet
 * previews with these functions and the route runs them again on what it is
 * sent.
 *
 * The pattern grammar, one range:
 *
 *   <first> <separator> <last>
 *   separator   …  ...  ..  –  —   or a spaced " - " or " to "
 *   first/last  a label whose LAST run of digits is the number that counts:
 *               "P-1", "Locker 07", "B12-north". The text around it is kept.
 *   last        may be the number alone ("P-1 … 28"); otherwise its text
 *               around the number must be the first's (case ignored).
 *   padding     a first number written with a leading zero pads every number
 *               to its width ("L01 … L12" → L01, L02, …, L12).
 *
 * Pasted labels: one per line (commas and tabs also separate). Blank entries
 * are skipped.
 *
 * Refused, nothing created: no label at all, a pattern this grammar does not
 * read, more than 500, a label that is too long, and any label twice (in the
 * list, or already a space of the community, case and spacing ignored), with
 * the offending labels listed.
 *
 * Pure: no Directus, no H3.
 */
import { MAX_SPACE_LABEL_LENGTH, normalizeSpaceLabel, spaceLabelKey } from "./records";

/** One request never creates more than this. */
export const MAX_BULK_SPACES = 500;

const SEPARATOR = /\s*(?:…|\.{2,3}|–|—)\s*|\s+(?:to|-)\s+/i;
const NUMBERED = /^(.*?)(\d+)(\D*)$/;

export type BulkPatternRefusal = "bad_pattern" | "backwards" | "too_many";

/** The labels a pattern makes, or why it makes none. */
export function labelsFromPattern(
  pattern: unknown
): { readonly ok: true; readonly labels: string[] } | { readonly ok: false; readonly reason: BulkPatternRefusal } {
  const text = normalizeSpaceLabel(pattern);
  const sides = text.split(SEPARATOR);
  if (sides.length !== 2) return { ok: false, reason: "bad_pattern" };
  const first = NUMBERED.exec(sides[0]!.trim());
  const lastText = sides[1]!.trim();
  const last = NUMBERED.exec(lastText);
  if (!first || !last) return { ok: false, reason: "bad_pattern" };
  const [, prefix, fromDigits, suffix] = first as unknown as [string, string, string, string];
  const [, lastPrefix, toDigits, lastSuffix] = last as unknown as [string, string, string, string];
  const numberOnly = /^\d+$/.test(lastText);
  if (!numberOnly && (lastPrefix.toLowerCase() !== prefix.toLowerCase() || lastSuffix.toLowerCase() !== suffix.toLowerCase())) {
    return { ok: false, reason: "bad_pattern" };
  }
  const from = Number(fromDigits);
  const to = Number(toDigits);
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to)) return { ok: false, reason: "bad_pattern" };
  if (from > to) return { ok: false, reason: "backwards" };
  if (to - from + 1 > MAX_BULK_SPACES) return { ok: false, reason: "too_many" };
  const width = fromDigits.length > 1 && fromDigits.startsWith("0") ? fromDigits.length : 0;
  const labels: string[] = [];
  for (let n = from; n <= to; n++) labels.push(`${prefix}${String(n).padStart(width, "0")}${suffix}`);
  return { ok: true, labels };
}

/** Pasted labels: one per line, or separated by commas or tabs. */
export function labelsFromText(text: unknown): string[] {
  const source = Array.isArray(text) ? text.map((t) => String(t ?? "")).join("\n") : String(text ?? "");
  return source
    .split(/[\r\n,\t]+/)
    .map(normalizeSpaceLabel)
    .filter(Boolean);
}

export type BulkRefusal = BulkPatternRefusal | "empty" | "too_long" | "duplicate";

export type BulkPlan =
  | { readonly ok: true; readonly labels: string[] }
  | {
      readonly ok: false;
      readonly reason: BulkRefusal;
      /** The labels at fault: too long, or listed twice / already a space. */
      readonly labels: string[];
    };

/**
 * The labels to create from a pattern and/or pasted labels, checked against
 * every space of the community (`existing`).
 */
export function planBulkSpaces(
  input: { readonly pattern?: unknown; readonly labels?: unknown },
  existing: readonly { readonly label?: string | null }[]
): BulkPlan {
  const labels: string[] = [];
  if (typeof input.pattern === "string" && input.pattern.trim()) {
    const made = labelsFromPattern(input.pattern);
    if (made.ok === false) return { ok: false, reason: made.reason, labels: [] };
    labels.push(...made.labels);
  }
  labels.push(...labelsFromText(input.labels));
  if (!labels.length) return { ok: false, reason: "empty", labels: [] };
  if (labels.length > MAX_BULK_SPACES) return { ok: false, reason: "too_many", labels: [] };

  const tooLong = labels.filter((l) => l.length > MAX_SPACE_LABEL_LENGTH);
  if (tooLong.length) return { ok: false, reason: "too_long", labels: tooLong };

  const have = new Set(existing.map((s) => spaceLabelKey(s.label)));
  const seen = new Set<string>();
  const dupes: string[] = [];
  for (const l of labels) {
    const key = spaceLabelKey(l);
    if ((have.has(key) || seen.has(key)) && !dupes.some((d) => spaceLabelKey(d) === key)) dupes.push(l);
    seen.add(key);
  }
  if (dupes.length) return { ok: false, reason: "duplicate", labels: dupes };
  return { ok: true, labels };
}

export const BULK_REFUSAL_TEXT: Record<BulkRefusal, string> = {
  empty: "Give a pattern like P-1 … P-28, or paste the labels.",
  bad_pattern: "Write the pattern as the first and last label, like P-1 … P-28.",
  backwards: "The pattern's first number is after its last.",
  too_many: `Add at most ${MAX_BULK_SPACES} spaces at a time.`,
  too_long: `A space's label is at most ${MAX_SPACE_LABEL_LENGTH} characters.`,
  duplicate: "Some labels are listed twice or are already spaces.",
};
