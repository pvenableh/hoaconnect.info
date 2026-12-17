/**
 * `ai_actions.feedback`: what a person changed on a proposal before approving it,
 * and why they skipped one. Lessons (`lessons.ts`) are computed from it by rule.
 *
 * Pure: the edit route, the feedback route, the card and the lessons all import it.
 * Modelled on Earnest's `shared/ai-actions/feedback.ts`.
 */

export interface FeedbackEdit {
  /** Dotted path into the payload: `subject`, `line_items.0.amount`. */
  field: string;
  /** What the assistant proposed: the FIRST value, across every edit. */
  from: string | null;
  /** What the person left it at: the latest value. */
  to: string | null;
}

export const SKIP_REASONS = ["wrong_details", "wrong_person", "not_now", "not_needed"] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

export const SKIP_REASON_LABELS: Record<SkipReason, string> = {
  wrong_details: "Wrong Details",
  wrong_person: "Wrong Person",
  not_now: "Not Now",
  not_needed: "Not Needed",
};

export interface ActionFeedback {
  edits?: FeedbackEdit[];
  reason?: SkipReason | null;
  /** Their own words, when the chips did not say it. */
  note?: string | null;
}

export const MAX_EDITS = 12;
const VALUE_CLIP = 160;
const NOTE_CLIP = 300;
/** Payload keys that are plumbing (ids a lesson cannot read), not a choice the person made. */
const IGNORED_KEY = /^(id|ids|organization|user|source|owner)$|(_id|_ids|Id|Ids)$/;
const isPlumbing = (field: string) => field.split(".").some((seg) => IGNORED_KEY.test(seg));

/** A leaf as one short line. Objects and arrays never get here: `flatten` walks them. */
function asText(v: unknown): string | null {
  if (v == null || v === "") return null;
  const t = String(v).replace(/\s+/g, " ").trim();
  if (!t) return null;
  return t.length > VALUE_CLIP ? `${t.slice(0, VALUE_CLIP)}…` : t;
}

/** `{ a: { b: [1, 2] } }` becomes `{ 'a.b.0': 1, 'a.b.1': 2 }`. Depth-capped; HTML bodies stay one leaf. */
function flatten(v: unknown, prefix = "", out: Record<string, unknown> = {}, depth = 0): Record<string, unknown> {
  if (v && typeof v === "object" && depth < 4) {
    const entries = Array.isArray(v) ? v.map((x, i) => [String(i), x] as const) : Object.entries(v);
    if (!entries.length && prefix) out[prefix] = null;
    for (const [k, x] of entries) flatten(x, prefix ? `${prefix}.${k}` : k, out, depth + 1);
    return out;
  }
  if (prefix) out[prefix] = v;
  return out;
}

/** The fields that changed between two payloads. Ids and plumbing are not choices; they are left out. */
export function diffPayload(before: unknown, after: unknown): FeedbackEdit[] {
  const a = flatten(before ?? {});
  const b = flatten(after ?? {});
  const edits: FeedbackEdit[] = [];
  for (const field of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (isPlumbing(field)) continue;
    const from = asText(a[field]);
    const to = asText(b[field]);
    if (from !== to) edits.push({ field, from, to });
  }
  return edits.slice(0, MAX_EDITS);
}

/**
 * Fold a new round of edits into what is already recorded: a field keeps the
 * value the assistant FIRST proposed and takes the latest one the person left,
 * and a field edited back to the original drops out, since nothing changed.
 */
export function mergeEdits(prev: FeedbackEdit[] | null | undefined, next: FeedbackEdit[]): FeedbackEdit[] {
  const byField = new Map<string, FeedbackEdit>();
  for (const e of prev || []) byField.set(e.field, { ...e });
  for (const e of next) {
    const had = byField.get(e.field);
    byField.set(e.field, had ? { field: e.field, from: had.from, to: e.to } : { ...e });
  }
  return [...byField.values()].filter((e) => e.from !== e.to).slice(0, MAX_EDITS);
}

/** A reason from a request body, or null. Never trusts the string. */
export function readSkipReason(v: unknown): SkipReason | null {
  return (SKIP_REASONS as readonly string[]).includes(String(v)) ? (v as SkipReason) : null;
}

export function readSkipNote(v: unknown): string | null {
  const t = String(v ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return t ? t.slice(0, NOTE_CLIP) : null;
}

/** The row's feedback as lessons read it: tolerant of null, strings and junk. */
export function readFeedback(v: unknown): ActionFeedback {
  let raw: unknown = v;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = null;
    }
  }
  const f = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, any>) : {};
  const edits = Array.isArray(f.edits)
    ? f.edits
        .filter((e: any) => e && typeof e.field === "string")
        .map((e: any) => ({ field: e.field as string, from: asText(e.from), to: asText(e.to) }))
        .slice(0, MAX_EDITS)
    : [];
  return { edits, reason: readSkipReason(f.reason), note: readSkipNote(f.note) };
}
