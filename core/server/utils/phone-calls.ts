/**
 * The call row and what the webhooks share (docs/spec-phone-line.md §4.4, §6).
 *
 * - `ensureCall` makes the row once per CallSid. A repeated webhook reads the
 *   row that is there; it never makes a second one.
 * - The outcome moves one way: `missed` or `blocked` may become `answered` or
 *   `voicemail`; those two never change again (`nextOutcome`, used by `patchCall`).
 * - Nothing here logs a caller's number, a query, a transcript or a field value.
 */
import { createItem, updateItem } from "@directus/sdk";
import { readItemsBatch, type BatchSpec } from "#core/server/utils/directus-graphql";
import { loadLine, type LoadedLine } from "#core/server/utils/phone-line";
import { speak } from "#core/server/utils/phone-voice";
import type { TwilioContext } from "#core/server/utils/twilio-webhook";
import { notInServiceDoc, notTakingCallsDoc, promptTexts, type Speech } from "#core/shared/phone/twiml";
import { resolveMenu } from "#core/shared/phone/menu";
import type { CallOutcome, PhoneEntryRow, VoicemailFor } from "#core/shared/phone/types";

export const CALL_FIELDS = [
  "id",
  "organization",
  "line",
  "call_sid",
  "from_number",
  "outcome",
  "entry",
  "entry_label",
  "board_title",
  "routed_member",
  "accepted_at",
  "duration",
  "voicemail_for",
  "recording_sid",
  "voicemail_duration",
  "transcription_status",
  "notified_at",
] as const;

export interface CallRecord {
  id: string;
  organization: string;
  line: string | null;
  call_sid: string;
  from_number?: string | null;
  outcome: CallOutcome;
  entry?: string | null;
  entry_label?: string | null;
  board_title?: string | null;
  routed_member?: string | null;
  accepted_at?: string | null;
  duration?: number | null;
  voicemail_for?: VoicemailFor | null;
  recording_sid?: string | null;
  voicemail_duration?: number | null;
  transcription_status?: "pending" | "completed" | "failed" | null;
  notified_at?: string | null;
}

/** What may be written to a call row (never the key or the owner). */
export type CallPatch = Partial<Omit<CallRecord, "id" | "organization" | "line" | "call_sid">>;

const idOf = (v: unknown): string | null => (v && typeof v === "object" ? String((v as { id?: unknown }).id ?? "") || null : v ? String(v) : null);

function shape(raw: any): CallRecord {
  return { ...raw, organization: idOf(raw.organization) ?? "", line: idOf(raw.line), entry: idOf(raw.entry), routed_member: idOf(raw.routed_member) } as CallRecord;
}

// ---- The outcome rule ----------------------------------------------------------

/** `answered` and `voicemail` are final. Before that only those two can be written over `missed` or `blocked`. */
export function nextOutcome(current: CallOutcome | null | undefined, wanted: CallOutcome): CallOutcome {
  if (current === "answered" || current === "voicemail") return current;
  if (!current) return wanted;
  return wanted === "answered" || wanted === "voicemail" ? wanted : current;
}

// ---- Reads (batch specs, so a route can add them to its own batch) ---------------

/** The caller's leg: the row for this CallSid, in this community. */
export function callBySidSpec(callSid: string, orgId: string): BatchSpec {
  return { collection: "phone_calls", filter: { call_sid: { _eq: callSid }, organization: { _eq: orgId } }, fields: [...CALL_FIELDS], limit: 1 };
}

/** The row a query names, only if it belongs to this line and community. */
export function callByIdSpec(callId: string, lineId: string, orgId: string): BatchSpec {
  return { collection: "phone_calls", filter: { id: { _eq: callId }, line: { _eq: lineId }, organization: { _eq: orgId } }, fields: [...CALL_FIELDS], limit: 1 };
}

export const callFrom = (rows: unknown[] | undefined): CallRecord | null => (rows?.[0] ? shape(rows[0]) : null);

// ---- Writes ------------------------------------------------------------------

function notUnique(e: unknown): boolean {
  const errs = (e as { errors?: Array<{ extensions?: { code?: string } }> })?.errors;
  return (Array.isArray(errs) && errs.some((x) => x?.extensions?.code === "RECORD_NOT_UNIQUE")) || (e as { code?: string })?.code === "RECORD_NOT_UNIQUE";
}

const why = (e: any) => `${e?.name ?? "error"} ${e?.status ?? e?.statusCode ?? e?.code ?? ""}`.trim();

export interface EnsureCallInput {
  organization: string;
  line: string;
  callSid: string | null;
  from?: string | null;
  outcome?: CallOutcome;
  voicemailFor?: VoicemailFor | null;
}

/**
 * The call row for this CallSid, made if it is missing. A unique violation
 * (the same webhook twice, or two routes racing) reads the row that won.
 * `known` is a row the caller already read: it is returned as it is.
 *
 * Never throws. Null when there is no CallSid or Directus fails: the caller
 * still gets working TwiML, and the log line is lost.
 */
export async function ensureCall(input: EnsureCallInput, known?: CallRecord | null): Promise<CallRecord | null> {
  if (known) return known;
  if (!input.callSid) return null;
  const data = {
    organization: input.organization,
    line: input.line,
    call_sid: input.callSid,
    from_number: input.from || null,
    outcome: input.outcome ?? "missed",
    ...(input.voicemailFor ? { voicemail_for: input.voicemailFor } : {}),
  };
  try {
    const row = (await getTypedDirectus().request((createItem as any)("phone_calls", data))) as any;
    return shape({ ...data, ...row });
  } catch (e) {
    if (!notUnique(e)) {
      console.warn(`[phone-calls] call row not written: ${why(e)}`);
      return null;
    }
  }
  try {
    const rows = (await readItemsBatch({ call: callBySidSpec(input.callSid, input.organization) } as Record<string, BatchSpec>)).call;
    return callFrom(rows);
  } catch (e) {
    console.warn(`[phone-calls] call row not read: ${why(e)}`);
    return null;
  }
}

/**
 * Write `patch` on a row you have read, keeping the outcome rule. Returns the
 * row as it now is, or null when the write failed (logged, never thrown).
 */
export async function patchCall(row: CallRecord, patch: CallPatch): Promise<CallRecord | null> {
  const data: Record<string, unknown> = { ...patch };
  if (patch.outcome !== undefined) {
    const next = nextOutcome(row.outcome, patch.outcome);
    if (next === row.outcome) delete data.outcome;
    else data.outcome = next;
  }
  for (const k of Object.keys(data)) if (data[k] === undefined) delete data[k];
  if (!Object.keys(data).length) return row;
  try {
    await getTypedDirectus().request((updateItem as any)("phone_calls", row.id, data));
    return { ...row, ...data } as CallRecord;
  } catch (e) {
    console.warn(`[phone-calls] call row not updated: ${why(e)}`);
    return null;
  }
}

// ---- What every route needs ------------------------------------------------------

/**
 * The line a webhook speaks for, read once (`loadLine` with the signature's
 * account). `doc` is the TwiML to answer when the call cannot go on:
 * "not in service" for a missing line or another community's, and, with
 * `needActive`, "not taking calls" for a line that is not active or whose
 * add-on is off.
 */
export async function gateLine(ctx: TwilioContext, opts: { needActive?: boolean } = {}): Promise<{ loaded: LoadedLine; doc: null } | { loaded: null; doc: string }> {
  const loaded = await loadLine(String(ctx.query.line ?? ""), { account: ctx.account });
  if (!loaded) {
    console.warn("[phone-calls] line not found for this account");
    return { loaded: null, doc: notInServiceDoc() };
  }
  if (opts.needActive !== false && (loaded.line.state !== "active" || !loaded.addons.phone_line)) return { loaded: null, doc: notTakingCallsDoc() };
  return { loaded, doc: null };
}

/** The menu (one entry per key, lowest first) and `P(key)` for this line: audio when it has some, else text. */
export function lineSpeech(loaded: LoadedLine): { menu: PhoneEntryRow[]; P: (key: string) => Speech; greeting: Speech } {
  const menu = resolveMenu(loaded.entries);
  const texts = promptTexts({
    community: loaded.org.name,
    greeting: loaded.line.greeting_text,
    afterHours: loaded.line.after_hours_text,
    entries: menu.map((e) => ({ id: e.id, key: e.menu_key, label: e.label })),
  });
  const P = (key: string): Speech => speak(loaded, key, texts[key] ?? "");
  return { menu, P, greeting: P("greeting") };
}

/** `https://{app}/api/twilio` for the addresses inside TwiML. */
export { twilioApiBase } from "#core/server/utils/twilio-master";
