/**
 * The operator's history of AI turns (docs/plan-ai-access.md §2.15–2.21): what
 * is stored of a turn, and how the console reads the rows. Operator data: no
 * community page, feed, ledger entry or export carries any of it.
 *
 * Pure: no Directus, no H3, no clock.
 */
import { toCsv } from "../export/csv";
import { AI_SUBJECT_LABELS, type AiSubject } from "./subject";

/** Where a turn happened. */
export const AI_ACTIVITY_SURFACES = ["ask", "assistant", "draft", "email", "landing", "director", "background"] as const;
export type AiActivitySurface = (typeof AI_ACTIVITY_SURFACES)[number];

export const AI_ACTIVITY_SURFACE_LABELS: Record<AiActivitySurface, string> = {
  ask: "Ask the HOA",
  assistant: "Assistant",
  draft: "Draft with AI",
  email: "Email builder",
  landing: "Landing builder",
  director: "Board Room plan",
  background: "Background learning (platform-paid)",
};

export const AI_ACTIVITY_ROUTE_LABELS: Record<string, string> = {
  answer: "From the records",
  cached: "Stored answer",
  compose: "Worded from records",
  reason: "Full assistant turn",
  queued: "Waiting for its batch",
  done: "Learned in the background",
  failed: "Batch failed",
};

/** A question the records could not answer: nothing found, refused, or the person asked the assistant anyway. */
export const UNANSWERED_WHYS = ["nothing_found", "refused", "anyway"] as const;

/** Text is dropped this long after the turn (§2.19); the numbers stay. */
export const AI_TEXT_KEPT_DAYS = 365;

/** A stored question or answer is cut here; a pasted document is not a question. */
export const AI_TEXT_LIMIT = 20_000;

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
/** International ("+44 20 7946 0958"), North American with or without separators, and "555-0134". */
const PHONE =
  /(?<![\w-])(?:\+\d(?:[\s.()-]{0,2}\d){7,14}|(?:1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}|\d{3}[.-]\d{4})(?![\w-])/g;

/** Email addresses and phone numbers replaced, so the stored copy holds less than was typed. */
export function maskContact(text: string): string {
  return text.replace(EMAIL, "[email]").replace(PHONE, "[phone]");
}

/** `maskContact` on every string inside a value (citations). */
export function maskDeep<T>(value: T): T {
  if (typeof value === "string") return maskContact(value) as T;
  if (Array.isArray(value)) return value.map(maskDeep) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskDeep(v)])) as T;
  }
  return value;
}

/** The text as it may be stored: masked, cut, and null when empty. */
export function storedText(text: string | null | undefined): string | null {
  const t = String(text ?? "").trim();
  return t ? maskContact(t).slice(0, AI_TEXT_LIMIT) : null;
}

// ── The console's view ──────────────────────────────────────────────────────

export interface ActivityRow {
  id: string;
  date: string;
  orgId: string | null;
  community: string;
  userId: string | null;
  person: string;
  surface: string;
  route: string | null;
  why: string | null;
  subject: string;
  conversation: string | null;
  credits: number;
  inputTokens: number;
  outputTokens: number;
  model: string | null;
}

const nameOf = (u: any): string =>
  [u?.first_name, u?.last_name].filter(Boolean).join(" ").trim() || u?.email || (u ? "Unknown person" : "No longer a user");

/** A Directus row (organization and user expanded) as the console shows it. No text. */
export function activityRow(raw: any): ActivityRow {
  const org = raw?.organization && typeof raw.organization === "object" ? raw.organization : null;
  const user = raw?.user && typeof raw.user === "object" ? raw.user : null;
  return {
    id: String(raw.id),
    date: String(raw.date_created ?? ""),
    orgId: org?.id ?? (typeof raw?.organization === "string" ? raw.organization : null),
    community: org?.name ?? "Unknown community",
    userId: user?.id ?? (typeof raw?.user === "string" ? raw.user : null),
    person: nameOf(user),
    surface: String(raw.surface ?? ""),
    route: raw.route ?? null,
    why: raw.why ?? null,
    subject: raw.subject ?? "other",
    conversation: raw.conversation ?? null,
    credits: Number(raw.credits) || 0,
    inputTokens: Number(raw.input_tokens) || 0,
    outputTokens: Number(raw.output_tokens) || 0,
    model: raw.model ?? null,
  };
}

export interface ActivityGroup {
  key: string;
  label: string;
  turns: number;
  records: number;
  credits: number;
}

export interface ActivitySummary {
  totals: { turns: number; routed: number; records: number; credits: number; unanswered: number };
  bySubject: ActivityGroup[];
  byCommunity: ActivityGroup[];
  byPerson: ActivityGroup[];
}

const FROM_RECORDS = new Set(["answer", "cached"]);
export const isUnanswered = (why: string | null | undefined) => (UNANSWERED_WHYS as readonly string[]).includes(why ?? "");
export const subjectLabel = (key: string) => AI_SUBJECT_LABELS[key as AiSubject] ?? "Other";

function group(rows: readonly ActivityRow[], keyOf: (r: ActivityRow) => [string, string]): ActivityGroup[] {
  const map = new Map<string, ActivityGroup>();
  for (const r of rows) {
    const [key, label] = keyOf(r);
    const g = map.get(key) ?? { key, label, turns: 0, records: 0, credits: 0 };
    g.turns += 1;
    g.credits += r.credits;
    if (r.route && FROM_RECORDS.has(r.route)) g.records += 1;
    map.set(key, g);
  }
  return [...map.values()].sort((a, b) => b.turns - a.turns || a.label.localeCompare(b.label));
}

/** `routed`: turns that went through the router, the denominator of "answered from records". */
export function summarizeActivity(rows: readonly ActivityRow[]): ActivitySummary {
  return {
    totals: {
      turns: rows.length,
      routed: rows.filter((r) => r.route).length,
      records: rows.filter((r) => r.route && FROM_RECORDS.has(r.route)).length,
      credits: rows.reduce((n, r) => n + r.credits, 0),
      unanswered: rows.filter((r) => isUnanswered(r.why)).length,
    },
    bySubject: group(rows, (r) => [r.subject, subjectLabel(r.subject)]),
    byCommunity: group(rows, (r) => [r.orgId ?? "", r.community]),
    byPerson: group(rows, (r) => [r.userId ?? "", r.person]),
  };
}

/** A spreadsheet runs a cell that starts with one of these as a formula. */
const safeCell = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

export function activityCsv(rows: ReadonlyArray<ActivityRow & { question?: string | null; answer?: string | null }>): string {
  return toCsv(
    ["Date", "Community", "Person", "Surface", "Route", "Subject", "Credits", "Input tokens", "Output tokens", "Model", "Question", "Answer"],
    rows.map((r) => [
      r.date,
      safeCell(r.community),
      safeCell(r.person),
      r.surface,
      r.route ?? "",
      subjectLabel(r.subject),
      r.credits,
      r.inputTokens,
      r.outputTokens,
      r.model ?? "",
      safeCell(r.question ?? ""),
      safeCell(r.answer ?? ""),
    ]),
  );
}

/** Rows (newest first) with a chat's turns together, where its newest turn is. */
export function groupByConversation(rows: readonly ActivityRow[]): Array<{ key: string; chat: boolean; turns: ActivityRow[] }> {
  const groups = new Map<string, { key: string; chat: boolean; turns: ActivityRow[] }>();
  for (const row of rows) {
    const key = row.conversation ?? row.id;
    const group = groups.get(key) ?? { key, chat: !!row.conversation, turns: [] };
    // Read top to bottom like the thread it was.
    group.turns.unshift(row);
    groups.set(key, group);
  }
  return [...groups.values()];
}

// ── The settings trail, in words ────────────────────────────────────────────

const SWITCH_LABELS: Record<string, string> = {
  ai: "Assistant",
  ai_ask: "Ask and search",
  ai_draft: "Draft with AI",
  ai_notices: "Notices",
  ai_director: "Director",
  attention: "Worth a look",
};
const SURFACE_NAMES: Record<string, string> = { ask: "Ask the HOA", assistant: "Assistant", draft: "Draft", notices: "Notices", director: "Director" };

const onOff = (v: unknown) => (v ? "on" : "off");
const list = (v: unknown) => (Array.isArray(v) && v.length ? v.join(", ") : "admins only");
const limit = (v: unknown) => (v == null ? "no limit" : `${v} credits`);
const override = (v: unknown) =>
  v && typeof v === "object"
    ? Object.entries(v as Record<string, string>)
        .map(([k, choice]) => `${k === "*" ? "All" : (SURFACE_NAMES[k] ?? k)}: ${choice}`)
        .join(", ")
    : "inherits";

/** One line per thing that changed: "Ask and search: on → off". */
export function settingsChangeLines(kind: string, before: any, after: any): string[] {
  if (kind === "member_override") return [`${override(before)} → ${override(after)}`];
  const lines: string[] = [];
  if (kind === "feature") {
    for (const key of Object.keys(after ?? {})) lines.push(`${SWITCH_LABELS[key] ?? key}: ${onOff(before?.[key])} → ${onOff(after[key])}`);
    return lines;
  }
  for (const surface of Object.keys(after?.audiences ?? {})) {
    lines.push(`${SURFACE_NAMES[surface] ?? surface}: ${list(before?.audiences?.[surface])} → ${list(after.audiences[surface])}`);
  }
  if (after && "member_monthly_credits" in after) {
    lines.push(`Monthly limit per person: ${limit(before?.member_monthly_credits)} → ${limit(after.member_monthly_credits)}`);
  }
  if (after && "ai_improve_opt_in" in after) {
    lines.push(`Help improve the assistant: ${onOff(before?.ai_improve_opt_in)} → ${onOff(after.ai_improve_opt_in)}`);
  }
  return lines;
}
