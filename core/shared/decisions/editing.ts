/**
 * Editing a decision (docs/spec-decisions.md, "Rich options" › Editing, and
 * "Routes"): what create, `PATCH /:id` and `PUT /:id/options` accept, and
 * what an open decision still lets change.
 *
 *   draft   everything but `kind` (set at create, never changed)
 *   open    `body`, `description`, and a LATER `closes_at`; options are locked
 *           because a vote was cast against what they said
 *   closed  nothing
 *
 * Every limit the columns only hold is checked here (records.ts): 2–12 options,
 * label ≤ 200, summary ≤ 500, ≤ 6 tags of ≤ 40, cost ≥ 0, cost note ≤ 120,
 * quorum 0–100, threshold 50–100, body ≤ 20 000 after sanitizing.
 *
 * Each function returns the clean value or a refusal sentence the route sends
 * as a 400 (or 409 for a lock); nothing throws.
 *
 * Pure: no Directus, no H3, no clock (the caller passes `now`).
 */
import { sanitizeDecisionBody } from "./body";
import {
  MAX_BODY_LENGTH,
  MAX_COST_NOTE_LENGTH,
  MAX_OPTIONS,
  MAX_OPTION_KEY_LENGTH,
  MAX_OPTION_LABEL_LENGTH,
  MAX_OPTION_SUMMARY_LENGTH,
  MAX_OPTION_TAGS,
  MAX_OPTION_TAG_LENGTH,
  MIN_OPTIONS,
  QUORUM_RANGE,
  RESULTS_VISIBILITIES,
  THRESHOLD_BASES,
  THRESHOLD_RANGE,
  kindOf,
  type DecisionKind,
  type DecisionRow,
} from "./records";

export const MAX_TITLE_LENGTH = 200;
export const MAX_DESCRIPTION_LENGTH = 500;
export const TARGET_AUDIENCES = ["all", "owners", "tenants", "board_members"] as const;

export type Refusal = { readonly ok: false; readonly reason: string; readonly sentence: string };
export type Accepted<T> = { readonly ok: true; readonly value: T };
export type Checked<T> = Accepted<T> | Refusal;

const refuse = (reason: string, sentence: string): Refusal => ({ ok: false, reason, sentence });
const accept = <T>(value: T): Accepted<T> => ({ ok: true, value });

// ── Options ─────────────────────────────────────────────────────────────────

/** One option as the routes write it (the row's id is `decisionOptionId(poll, key)`). */
export interface OptionInput {
  readonly key: string;
  readonly sort: number;
  readonly label: string;
  readonly summary: string | null;
  readonly tags: string[];
  readonly cost: number | null;
  readonly cost_note: string | null;
}

const KEY_RE = /^[A-Za-z0-9_-]+$/;
const text = (v: unknown): string => (typeof v === "string" ? v : v == null ? "" : String(v)).trim();

/** A key for a new option that none of `taken` uses: o1, o2, … */
function freshKey(taken: Set<string>): string {
  for (let n = 1; ; n++) {
    const key = `o${n}`;
    if (!taken.has(key)) return key;
  }
}

/**
 * The full option list in ballot order, as `PUT /:id/options` and create take
 * it: `[{ key?, label, summary?, tags?, cost?, cost_note? }]`. An option sent
 * with a key keeps it (its files stay with it); one sent without gets the
 * next free `oN`. The old `id` field the poll form sends is read as the key.
 * A blank label is refused, not dropped: the editor shows every row.
 */
export function normalizeOptions(raw: unknown): Checked<OptionInput[]> {
  if (!Array.isArray(raw)) return refuse("options", "Send the options as a list.");
  if (raw.length < MIN_OPTIONS) return refuse("options", `A decision needs at least ${MIN_OPTIONS} options.`);
  if (raw.length > MAX_OPTIONS) return refuse("options", `A decision has at most ${MAX_OPTIONS} options.`);

  const taken = new Set<string>();
  const sentKeys: (string | null)[] = [];
  for (const o of raw) {
    const key = text((o as any)?.key ?? (o as any)?.id);
    if (!key) {
      sentKeys.push(null);
      continue;
    }
    if (key.length > MAX_OPTION_KEY_LENGTH || !KEY_RE.test(key)) {
      return refuse("option_key", "An option key is letters, digits, - and _, at most 64 characters.");
    }
    if (taken.has(key)) return refuse("option_key", "Two options share a key.");
    taken.add(key);
    sentKeys.push(key);
  }

  const out: OptionInput[] = [];
  for (let i = 0; i < raw.length; i++) {
    const o = (raw[i] ?? {}) as Record<string, unknown>;
    const n = i + 1;
    const label = text(o.label);
    if (!label) return refuse("option_label", `Option ${n} needs a label.`);
    if (label.length > MAX_OPTION_LABEL_LENGTH) return refuse("option_label", `Option ${n}'s label is over ${MAX_OPTION_LABEL_LENGTH} characters.`);
    const summary = text(o.summary);
    if (summary.length > MAX_OPTION_SUMMARY_LENGTH) return refuse("option_summary", `Option ${n}'s summary is over ${MAX_OPTION_SUMMARY_LENGTH} characters.`);

    if (o.tags != null && !Array.isArray(o.tags)) return refuse("option_tags", `Option ${n}'s tags should be a list.`);
    const tags: string[] = [];
    for (const t of (o.tags as unknown[] | undefined) ?? []) {
      const tag = text(t);
      if (!tag || tags.includes(tag)) continue;
      if (tag.length > MAX_OPTION_TAG_LENGTH) return refuse("option_tags", `A tag on option ${n} is over ${MAX_OPTION_TAG_LENGTH} characters.`);
      tags.push(tag);
    }
    if (tags.length > MAX_OPTION_TAGS) return refuse("option_tags", `Option ${n} has more than ${MAX_OPTION_TAGS} tags.`);

    let cost: number | null = null;
    if (o.cost != null && text(o.cost) !== "") {
      const c = typeof o.cost === "number" ? o.cost : Number(text(o.cost).replace(/[$,\s]/g, ""));
      if (!Number.isFinite(c) || c < 0) return refuse("option_cost", `Option ${n}'s cost should be an amount of 0 or more.`);
      cost = Math.round(c * 100) / 100;
    }
    const costNote = text(o.cost_note);
    if (costNote.length > MAX_COST_NOTE_LENGTH) return refuse("option_cost_note", `Option ${n}'s cost note is over ${MAX_COST_NOTE_LENGTH} characters.`);

    let key = sentKeys[i];
    if (!key) {
      key = freshKey(taken);
      taken.add(key);
    }
    out.push({ key, sort: n, label, summary: summary || null, tags, cost, cost_note: costNote || null });
  }
  return accept(out);
}

/** The JSON `options` mirror on `hoa_polls` (required until step 6 drops it): `{ id: key, label }`. */
export function optionsMirror(options: readonly Pick<OptionInput, "key" | "label">[]): { id: string; label: string }[] {
  return options.map((o) => ({ id: o.key, label: o.label }));
}

/** Did anything an option row holds change? */
export function optionChanged(
  before: { label?: unknown; summary?: unknown; tags?: unknown; cost?: unknown; cost_note?: unknown; sort?: unknown },
  after: OptionInput
): boolean {
  const num = (v: unknown) => (v == null || v === "" ? null : Number(v));
  return (
    String(before.label ?? "") !== after.label ||
    (before.summary ?? null) !== after.summary ||
    JSON.stringify(Array.isArray(before.tags) ? before.tags : []) !== JSON.stringify(after.tags) ||
    num(before.cost) !== after.cost ||
    (before.cost_note ?? null) !== after.cost_note ||
    Number(before.sort) !== after.sort
  );
}

// ── Decision fields ─────────────────────────────────────────────────────────

/** The fields of `hoa_polls` a create or a PATCH may write. */
export interface DecisionPatch {
  title?: string;
  description?: string | null;
  body?: string | null;
  allow_multiple?: boolean;
  is_anonymous?: boolean;
  closes_at?: string | null;
  target_audience?: string;
  results_visibility?: "after_vote" | "after_close";
  quorum_percent?: number | null;
  threshold_percent?: number | null;
  threshold_base?: "votes_cast" | "eligible";
}

/** Fields an open decision still lets change. */
export const OPEN_EDITABLE = ["body", "description", "closes_at"] as const;

const has = (o: Record<string, unknown>, k: string) => Object.prototype.hasOwnProperty.call(o, k);

function percent(v: unknown, range: { min: number; max: number }, what: string, reason: string): Checked<number | null> {
  if (v == null || text(v) === "") return accept(null);
  const n = typeof v === "number" ? v : Number(text(v));
  if (!Number.isFinite(n) || n < range.min || n > range.max) {
    return refuse(reason, `The ${what} is a percentage from ${range.min} to ${range.max}.`);
  }
  return accept(Math.round(n * 100) / 100);
}

function deadline(v: unknown): Checked<string | null> {
  if (v == null || text(v) === "") return accept(null);
  const at = new Date(text(v));
  if (Number.isNaN(at.getTime())) return refuse("closes_at", "The deadline is not a date.");
  return accept(at.toISOString());
}

/**
 * The fields of a create or a draft PATCH, checked. `kind` decides what a
 * ballot refuses (multiple choice) and forces (owners; results after close).
 * Only the keys present in `body` are returned, except on create, where every
 * field gets its default.
 */
export function draftFields(body: Record<string, unknown>, kind: DecisionKind, mode: "create" | "patch"): Checked<DecisionPatch> {
  const out: DecisionPatch = {};
  const sent = (k: string) => mode === "create" || has(body, k);

  if (sent("title")) {
    const title = text(body.title);
    if (!title) return refuse("title", "A decision needs a question.");
    if (title.length > MAX_TITLE_LENGTH) return refuse("title", `The question is over ${MAX_TITLE_LENGTH} characters.`);
    out.title = title;
  }
  const shared = commonFields(body, mode);
  if ("reason" in shared) return shared;
  Object.assign(out, shared.value);

  if (sent("allow_multiple")) {
    const multiple = body.allow_multiple === true;
    if (multiple && kind === "ballot") return refuse("multiple", "A ballot is one choice per unit.");
    out.allow_multiple = multiple;
  }
  if (sent("is_anonymous")) out.is_anonymous = body.is_anonymous === true;
  if (sent("closes_at")) {
    const d = deadline(body.closes_at);
    if ("reason" in d) return d;
    out.closes_at = d.value;
  }
  if (sent("target_audience")) {
    const audience = text(body.target_audience) || "all";
    if (!(TARGET_AUDIENCES as readonly string[]).includes(audience)) return refuse("audience", "Pick who the decision is for.");
    // A ballot's audience is always owners (access.ts decisionAudience).
    out.target_audience = kind === "ballot" ? "owners" : audience;
  }
  if (sent("results_visibility")) {
    const v = text(body.results_visibility) || "after_vote";
    if (!(RESULTS_VISIBILITIES as readonly string[]).includes(v)) return refuse("results_visibility", "Pick when results show.");
    out.results_visibility = kind === "ballot" ? "after_close" : (v as DecisionPatch["results_visibility"]);
  }

  // Rules: ballots only. A poll's are cleared rather than refused, so a form
  // that switches kind before saving does not trip over stale values.
  for (const [field, range, what] of [
    ["quorum_percent", QUORUM_RANGE, "quorum"],
    ["threshold_percent", THRESHOLD_RANGE, "threshold"],
  ] as const) {
    if (!sent(field)) continue;
    const p = percent(body[field], range, what, field === "quorum_percent" ? "quorum" : "threshold");
    if ("reason" in p) return p;
    out[field] = kind === "ballot" ? p.value : null;
  }
  if (sent("threshold_base")) {
    const base = text(body.threshold_base) || "votes_cast";
    if (!(THRESHOLD_BASES as readonly string[]).includes(base)) return refuse("threshold_base", "Pick what the threshold is a share of.");
    out.threshold_base = base as DecisionPatch["threshold_base"];
  }
  if (has(body, "cover_image")) {
    return refuse("cover_image", "A cover is added and removed through POST and DELETE /:id/cover.");
  }
  return accept(out);
}

/** `description` and `body`, which a draft and an open decision both take. */
function commonFields(body: Record<string, unknown>, mode: "create" | "patch"): Checked<Pick<DecisionPatch, "description" | "body">> {
  const out: Pick<DecisionPatch, "description" | "body"> = {};
  if (mode === "create" || has(body, "description")) {
    const description = text(body.description);
    if (description.length > MAX_DESCRIPTION_LENGTH) return refuse("description", `The summary is over ${MAX_DESCRIPTION_LENGTH} characters.`);
    out.description = description || null;
  }
  if (mode === "create" || has(body, "body")) {
    const raw = typeof body.body === "string" ? body.body : "";
    // Refused before it is parsed: the sanitizer is linear, but there is no
    // reason to walk megabytes the result could never hold.
    if (raw.length > MAX_BODY_LENGTH * 10) return refuse("body", "The write-up is too long. Shorten it or attach the detail to an option.");
    const html = sanitizeDecisionBody(raw);
    if (html.length > MAX_BODY_LENGTH) return refuse("body", "The write-up is too long. Shorten it or attach the detail to an option.");
    out.body = html || null;
  }
  return accept(out);
}

/**
 * Whether a deadline may move on an OPEN decision: only later, and still in
 * the future. No deadline is the latest there is, so one cannot be added to
 * an open decision that had none (close it by hand), and one cannot be
 * cleared (that would end auto-close without a record).
 */
export function deadlineMove(previous: string | null | undefined, next: string | null, now: Date): Checked<{ from: string; to: string } | null> {
  const prev = previous ? new Date(previous) : null;
  if (!next) {
    return prev ? refuse("deadline_earlier", "A deadline can only move later, not be removed.") : accept(null);
  }
  const to = new Date(next);
  if (!prev || Number.isNaN(prev.getTime())) return refuse("deadline_earlier", "An open decision with no deadline stays without one. Close it by hand.");
  if (to.getTime() === prev.getTime()) return accept(null);
  if (to.getTime() < prev.getTime()) return refuse("deadline_earlier", "A deadline can only move later.");
  if (to.getTime() <= now.getTime()) return refuse("deadline_passed", "The new deadline has already passed.");
  return accept({ from: prev.toISOString(), to: to.toISOString() });
}

/**
 * A PATCH, checked against the decision's status: a draft takes the draft
 * fields; an open decision takes `body`, `description` and a later
 * `closes_at`, and refuses anything else by name; a closed one refuses all.
 * `kind` is never changed. `extended` is set when an open deadline moved.
 */
export function decisionPatch(
  decision: Pick<DecisionRow, "kind" | "status" | "closes_at">,
  body: Record<string, unknown>,
  now: Date
): Checked<{ patch: DecisionPatch; extended: { from: string; to: string } | null }> & { status?: number } {
  const kind = kindOf(decision);
  if (has(body, "kind") && text(body.kind) !== kind) return { ...refuse("kind", "A decision's kind is set when it is created."), status: 400 };

  if (decision.status === "draft") {
    const fields = draftFields(body, kind, "patch");
    return "reason" in fields ? fields : accept({ patch: fields.value, extended: null });
  }
  if (decision.status !== "open") return { ...refuse("closed", "A closed decision is the community's record and does not change."), status: 409 };

  const ignored = new Set(["orgId", "slug", "kind", ...OPEN_EDITABLE]);
  const locked = Object.keys(body).filter((k) => !ignored.has(k));
  if (locked.length) {
    return {
      ...refuse("locked", `Once a decision is open only its write-up, summary and a later deadline change (not ${locked.join(", ")}).`),
      status: 409,
    };
  }
  const shared = commonFields(body, "patch");
  if ("reason" in shared) return shared;
  const patch: DecisionPatch = { ...shared.value };
  let extended: { from: string; to: string } | null = null;
  if (has(body, "closes_at")) {
    const d = deadline(body.closes_at);
    if ("reason" in d) return d;
    const move = deadlineMove(decision.closes_at, d.value, now);
    if ("reason" in move) return { ...move, status: 409 };
    extended = move.value;
    if (extended) patch.closes_at = extended.to;
  }
  return accept({ patch, extended });
}

/** 409 unless the decision is a draft: its options and files are locked once it opens. */
export function optionsLocked(decision: Pick<DecisionRow, "status">): Refusal | null {
  if (decision.status === "draft") return null;
  return refuse(
    "locked",
    decision.status === "open"
      ? "This decision is open: its options are locked, because votes were cast against what they said."
      : "A closed decision's options do not change."
  );
}
