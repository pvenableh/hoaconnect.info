/**
 * The decision editor's form (docs/spec-decisions.md, "Pages" › Editor): a
 * decision as the fields the page edits, and back as what the routes take.
 *
 *   create   POST /create   kind, the fields, the options
 *   draft    PATCH /:id     the fields (never kind); PUT /:id/options the list
 *   open     PATCH /:id     only what changed of description, body, a later deadline
 *
 * The routes check every limit again (editing.ts); this only shapes the
 * payload and tells the page whether anything changed.
 *
 * Pure: no Directus, no H3, no clock.
 */
import type { DecisionFileOut } from "./files";
import type { DecisionKind } from "./records";
import type { DecisionItem } from "./view";
import { fromLocalInput, toLocalInput } from "./display";

export interface EditorForm {
  kind: DecisionKind;
  title: string;
  description: string;
  body: string;
  /** The date-time field's local "YYYY-MM-DDTHH:mm"; "" for none. */
  closes: string;
  target_audience: string;
  allow_multiple: boolean;
  is_anonymous: boolean;
  results_visibility: "after_vote" | "after_close";
  /** Text fields: "" for none. */
  quorum: string;
  threshold: string;
  threshold_base: "votes_cast" | "eligible";
}

export interface EditorOption {
  /** A stable id for the list while editing (the key once saved). */
  uid: string;
  /** The saved option's key; null until the draft is saved with it. */
  key: string | null;
  label: string;
  summary: string;
  /** Comma-separated, as typed. */
  tags: string;
  cost: string;
  cost_note: string;
  images: readonly DecisionFileOut[];
  attachments: readonly DecisionFileOut[];
}

let counter = 0;
/** A fresh row for a new option. */
export function blankOption(): EditorOption {
  counter += 1;
  return { uid: `new-${Date.now().toString(36)}-${counter}`, key: null, label: "", summary: "", tags: "", cost: "", cost_note: "", images: [], attachments: [] };
}

const pct = (n: number | null | undefined) => (n == null ? "" : String(n));

export function formFromDecision(d: DecisionItem | null, kind: DecisionKind = "poll"): EditorForm {
  return {
    kind: d?.kind ?? kind,
    title: d?.title ?? "",
    description: d?.description ?? "",
    body: d?.body ?? "",
    closes: toLocalInput(d?.closes_at ?? null),
    target_audience: d?.target_audience ?? "all",
    allow_multiple: d?.allow_multiple === true,
    is_anonymous: d?.is_anonymous === true,
    results_visibility: d?.results_visibility === "after_close" ? "after_close" : "after_vote",
    quorum: pct(d?.quorum_percent),
    threshold: pct(d?.threshold_percent),
    threshold_base: d?.threshold_base === "eligible" ? "eligible" : "votes_cast",
  };
}

export function optionsFromDecision(d: DecisionItem | null): EditorOption[] {
  if (!d?.options.length) return [blankOption(), blankOption()];
  return d.options.map((o) => ({
    uid: o.key,
    key: o.key,
    label: o.label,
    summary: o.summary ?? "",
    tags: o.tags.join(", "),
    cost: o.cost == null ? "" : String(o.cost),
    cost_note: o.cost_note ?? "",
    images: o.images,
    attachments: o.attachments,
  }));
}

/** An empty editor body is "<p></p>": send it as nothing. */
const bodyOf = (html: string) => (html.replace(/<[^>]*>/g, "").trim() || /<img\b/i.test(html) ? html : "");

/** The fields of a create or a draft PATCH. A ballot's audience, results and single choice are the route's to force. */
export function fieldsPayload(form: EditorForm): Record<string, unknown> {
  const ballot = form.kind === "ballot";
  return {
    title: form.title.trim(),
    description: form.description.trim() || null,
    body: bodyOf(form.body),
    closes_at: fromLocalInput(form.closes),
    target_audience: ballot ? "owners" : form.target_audience,
    allow_multiple: ballot ? false : form.allow_multiple,
    is_anonymous: form.is_anonymous,
    results_visibility: ballot ? "after_close" : form.results_visibility,
    quorum_percent: ballot && form.quorum.trim() ? form.quorum.trim() : null,
    threshold_percent: ballot && form.threshold.trim() ? form.threshold.trim() : null,
    threshold_base: form.threshold_base,
  };
}

/** What an OPEN decision's PATCH sends: only the summary, write-up and deadline, and only when changed. */
export function openPayload(form: EditorForm, saved: EditorForm): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (form.description.trim() !== saved.description.trim()) out.description = form.description.trim() || null;
  if (bodyOf(form.body) !== bodyOf(saved.body)) out.body = bodyOf(form.body);
  if (form.closes !== saved.closes) out.closes_at = fromLocalInput(form.closes);
  return out;
}

const tagsOf = (text: string) =>
  text
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

/** The full option list as PUT /:id/options and create take it; a saved option keeps its key. */
export function optionsPayload(options: readonly EditorOption[]): Record<string, unknown>[] {
  return options.map((o) => ({
    ...(o.key ? { key: o.key } : {}),
    label: o.label.trim(),
    summary: o.summary.trim() || null,
    tags: tagsOf(o.tags),
    cost: o.cost.trim() || null,
    cost_note: o.cost_note.trim() || null,
  }));
}

/** A fingerprint of what the routes would save, for the unsaved-changes check. Files are saved as they upload, so they are not in it. */
export function editorSnapshot(form: EditorForm, options: readonly EditorOption[]): string {
  return JSON.stringify([fieldsPayload(form), form.kind, optionsPayload(options)]);
}

/** Why the draft cannot be saved yet, in the editor's words; null when it can. */
export function draftProblem(form: EditorForm, options: readonly EditorOption[]): string | null {
  if (!form.title.trim()) return "Write the question first.";
  if (options.length < 2) return "Add at least two options.";
  const blank = options.findIndex((o) => !o.label.trim());
  if (blank >= 0) return `Option ${blank + 1} needs a label.`;
  return null;
}
