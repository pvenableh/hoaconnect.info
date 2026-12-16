/**
 * What the org phone routes answer, and the reads behind it
 * (docs/spec-phone-line.md §9.1, §10.1, §10.2).
 *
 * Privacy, in one place:
 *  - A member's phone number is read here to decide `reach`, and goes no
 *    further. No answer holds it, a SID or a token.
 *  - `buildAudienceContext` is the ONE place the voicemail audience's inputs are
 *    made (seat holder or member who is inactive or has no sign-in is null).
 *    The call list, "heard", the recording route and PH.7's delivery all use it.
 *  - A voicemail's transcript goes only to its audience.
 */
import type { H3Event } from "h3";
import { readItemsBatch, type BatchSpec } from "#core/server/utils/directus-graphql";
import { PHONE_ACCOUNT_FIELDS, phoneEnvLimit, type PhoneAccountRow } from "#core/server/utils/phone-account";
import { PHONE_LINE_FIELDS, type PhoneLineRow } from "#core/server/utils/phone-line";
import { isPhoneConfigured } from "#core/server/utils/twilio-master";
import { adminUserIds } from "#core/server/utils/notification-events";
import { orgTimeZone, localIsoDate } from "#core/shared/org-timezone";
import { fullName } from "#core/shared/members/display-name";
import { phoneAddonsOf, PHONE_HOLD_DAYS } from "#core/shared/phone/addons";
import { canHearVoicemail, voicemailAudience, type AudienceContext } from "#core/shared/phone/audience";
import { isBlocked, usageMonth, usagePercent, TRANSCRIPT_MAX_CHARS } from "#core/shared/phone/limits";
import { resolveTarget, seatHolder } from "#core/shared/phone/menu";
import { formatPhone, isDialableNumber, toE164 } from "#core/shared/phone/numbers";
import { DEFAULT_AFTER_HOURS, defaultGreeting } from "#core/shared/phone/twiml";
import { isVoiceKey, STANDARD_VOICE_KEY } from "#core/shared/phone/voices";
import {
  BOARD_SEATS,
  type BoardTermRow,
  type MemberRow,
  type PhoneCall,
  type PhoneCallRow,
  type PhoneEntry,
  type PhoneEntryRow,
  type PhoneState,
  type TranscriptionStatus,
} from "#core/shared/phone/types";

export const CALLS_PAGE_SIZE = 50;

const idOf = (v: unknown): string => (v && typeof v === "object" ? String((v as { id?: unknown }).id ?? "") : v ? String(v) : "");

// ---- The reads ---------------------------------------------------------------

const ENTRY_FIELDS = ["id", "menu_key", "label", "target_kind", "board_title", "member", "number", "active", "date_created"] as const;

/** Member fields read for names, reach and sign-in. The phone is read to judge `reach` and never leaves. */
const MEMBER_FIELDS = ["id", "user", "status", "phone", "first_name", "last_name"] as const;

export const CALL_FIELDS = [
  "id",
  "date_created",
  "from_number",
  "outcome",
  "entry_label",
  "board_title",
  "routed_member",
  "duration",
  "voicemail_for",
  "recording_sid",
  "voicemail_duration",
  "transcription",
  "transcription_status",
  "heard_at",
] as const;

/** The community's four seats' terms, with each holder inline. */
export const boardSpec = (orgId: string): BatchSpec => ({
  collection: "hoa_board_members",
  filter: { _and: [{ status: { _eq: "published" } }, { hoa_member: { organization: { _eq: orgId } } }] },
  fields: ["title", "status", "term_start", "term_end", ...MEMBER_FIELDS.map((f) => `hoa_member.${f}`)],
  limit: -1,
});

/** The specs `loadPhoneState` needs, to ride in a route's role batch. */
export function phoneStateSpecs(orgId: string): Record<"line" | "account" | "entries" | "org" | "board", BatchSpec> {
  return {
    line: { collection: "phone_lines", filter: { organization: { _eq: orgId } }, fields: [...PHONE_LINE_FIELDS], limit: 1 },
    account: { collection: "phone_accounts", filter: { organization: { _eq: orgId } }, fields: [...PHONE_ACCOUNT_FIELDS], limit: 1 },
    entries: { collection: "phone_directory_entries", filter: { organization: { _eq: orgId } }, fields: [...ENTRY_FIELDS], limit: -1 },
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "name", "timezone", "active_addons", "is_demo"], limit: 1 },
    board: boardSpec(orgId),
  };
}

export interface BoardRead {
  board: BoardTermRow[];
  members: Map<string, MemberRow & { first_name?: string | null; last_name?: string | null }>;
}

type MemberLike = MemberRow & { first_name?: string | null; last_name?: string | null };

function toMember(raw: any): MemberLike | null {
  const id = idOf(raw);
  if (!id || typeof raw !== "object") return null;
  return {
    id,
    user: raw.user ? idOf(raw.user) : null,
    status: raw.status ?? null,
    phone: raw.phone ?? null,
    first_name: raw.first_name ?? null,
    last_name: raw.last_name ?? null,
  };
}

/** Flatten board rows (holder inline) into term rows and a member map. */
export function readBoard(rows: any[]): BoardRead {
  const members = new Map<string, MemberLike>();
  const board: BoardTermRow[] = [];
  for (const r of rows ?? []) {
    const m = toMember(r.hoa_member);
    if (m) members.set(m.id, m);
    board.push({ title: r.title, member: m?.id ?? null, status: r.status ?? null, term_start: r.term_start ?? null, term_end: r.term_end ?? null });
  }
  return { board, members };
}

/** One read of the line, account, choices, community and board, for a route that did not read them with its role check. */
export async function readPhoneRows(orgId: string) {
  return (await readItemsBatch(phoneStateSpecs(orgId) as Record<string, BatchSpec>)) as Record<keyof ReturnType<typeof phoneStateSpecs>, any[]>;
}

/** Members of this community by id (names, reach, sign-in). Another community's member is simply absent. */
export async function readMembers(orgId: string, ids: Iterable<string>): Promise<Map<string, MemberLike>> {
  const list = [...new Set([...ids].filter(Boolean))];
  const out = new Map<string, MemberLike>();
  if (!list.length) return out;
  const rows = await readItemsBatch({
    members: { collection: "hoa_members", filter: { _and: [{ organization: { _eq: orgId } }, { id: { _in: list } }] }, fields: [...MEMBER_FIELDS], limit: -1 },
  });
  for (const r of rows.members ?? []) {
    const m = toMember(r);
    if (m) out.set(m.id, m);
  }
  return out;
}

// ---- Audience (one builder, shared with PH.7's delivery) -----------------------

const userOf = (m: MemberRow | null | undefined): string | null => (m && m.status === "active" && m.user ? String(m.user) : null);

/**
 * The inputs of `voicemailAudience` (spec §9.1), built once. A seat holder or
 * member who is inactive or has no sign-in comes through as null, so the rule
 * falls back to the admins. `members` must hold each seat holder and each
 * `routed_member` of the calls being judged; a member that is missing counts as null.
 */
export function buildAudienceContext(input: {
  adminUserIds: readonly string[];
  board: readonly BoardTermRow[];
  members: ReadonlyMap<string, MemberRow> | Iterable<MemberRow>;
  today: string;
  routedMemberIds?: Iterable<string | null | undefined>;
}): AudienceContext {
  const byId: ReadonlyMap<string, MemberRow> = input.members instanceof Map ? input.members : new Map([...(input.members as Iterable<MemberRow>)].map((m) => [m.id, m]));
  const seatHolderUserIds: Record<string, string | null> = {};
  for (const title of BOARD_SEATS) {
    const holder = seatHolder(input.board, title, input.today);
    seatHolderUserIds[title] = holder?.member ? userOf(byId.get(holder.member)) : null;
  }
  const memberUserIds: Record<string, string | null> = {};
  for (const [id, m] of byId) memberUserIds[id] = userOf(m);
  for (const id of input.routedMemberIds ?? []) if (id && !(id in memberUserIds)) memberUserIds[id] = null;
  return { adminUserIds: [...input.adminUserIds], seatHolderUserIds, memberUserIds };
}

/**
 * Read what `buildAudienceContext` needs for these calls: the board, the calls'
 * routed members and the admins. Two reads. `names` maps a sign-in to the member's name.
 */
export async function loadAudienceContext(
  orgId: string,
  opts: { today: string; board?: BoardRead; routedMemberIds?: Iterable<string | null | undefined> }
): Promise<{ ctx: AudienceContext; names: Map<string, string> }> {
  const board = opts.board ?? readBoard((await readItemsBatch({ board: boardSpec(orgId) })).board ?? []);
  const routed = [...(opts.routedMemberIds ?? [])].filter((x): x is string => !!x && !board.members.has(x));
  const [extra, admins] = await Promise.all([readMembers(orgId, routed), adminUserIds(orgId)]);
  const members = new Map([...board.members, ...extra]);
  const names = new Map<string, string>();
  for (const m of members.values()) {
    const u = userOf(m);
    const n = fullName(m);
    if (u && n) names.set(u, n);
  }
  return { ctx: buildAudienceContext({ adminUserIds: admins, board: board.board, members, today: opts.today, routedMemberIds: opts.routedMemberIds }), names };
}

// ---- The role gate for people who are not admins -------------------------------

/**
 * `voicemails`, `heard` and `recording` admit any active member (spec §10.2).
 * Not a member, or not active: the same 404 as everywhere. Returns the caller's
 * sign-in and whether they are an admin; `rows` are the route's own.
 */
export async function requirePhoneMember<K extends string>(
  event: H3Event,
  orgId: string,
  specs: Record<K, BatchSpec> = {} as Record<K, BatchSpec>
): Promise<{ userId: string; rows: Record<K, any[]> }> {
  const read = await getRoleContextWith(event, String(orgId), specs);
  const session = await getUserSession(event);
  const userId: string | null = session?.user?.id ? String(session.user.id) : null;
  if (!read.context?.active || !userId) throw createError({ statusCode: 404, statusMessage: "Not found" });
  return { userId, rows: read.rows as Record<K, any[]> };
}

// ---- Calls ---------------------------------------------------------------------

export interface CallRead extends PhoneCallRow {
  date_created?: string | null;
  from_number?: string | null;
  outcome: PhoneCall["outcome"];
  entry_label?: string | null;
  duration?: number | null;
  recording_sid?: string | null;
  voicemail_duration?: number | null;
  transcription?: string | null;
  transcription_status?: TranscriptionStatus | null;
  heard_at?: string | null;
}

/** The call, normalised: relations as ids. */
export function readCall(raw: any): CallRead {
  return { ...raw, routed_member: raw?.routed_member ? idOf(raw.routed_member) : null };
}

/** A call row has a message left on it. */
export const hasVoicemail = (c: CallRead): boolean => c.outcome === "voicemail";

/**
 * A call as the list shows it. The recording's SID, the call's SID and any
 * number of a member never appear. The message (transcript) is there only if
 * `userId` is in the audience; otherwise `message` is null.
 */
export function toPhoneCall(call: CallRead, ctx: AudienceContext, names: ReadonlyMap<string, string>, userId: string): PhoneCall {
  const base: PhoneCall = {
    id: String(call.id),
    at: String(call.date_created ?? ""),
    from: formatPhone(call.from_number ?? null),
    outcome: call.outcome,
    label: call.entry_label ?? null,
    duration: typeof call.duration === "number" ? call.duration : null,
    voicemail: null,
  };
  if (!hasVoicemail(call)) return base;
  const audience = voicemailAudience(call, ctx);
  const may = canHearVoicemail(call, ctx, userId);
  // Twilio answers in minutes: one still pending after an hour is not coming.
  const waited = Date.now() - Date.parse(String(call.date_created ?? ""));
  const status: TranscriptionStatus = (call.transcription_status ?? "pending") === "pending" && waited > 3_600_000 ? "failed" : (call.transcription_status ?? "pending");
  const text = typeof call.transcription === "string" && call.transcription.trim() ? call.transcription.slice(0, TRANSCRIPT_MAX_CHARS) : null;
  return {
    ...base,
    voicemail: {
      duration: typeof call.voicemail_duration === "number" ? call.voicemail_duration : 0,
      heardAt: call.heard_at ?? null,
      forName: audience.kind === "person" && audience.userId ? (names.get(audience.userId) ?? null) : null,
      message: may ? { transcript: status === "completed" ? text : null, status } : null,
    },
  };
}

/** `page` from a query: 1 or more. */
export const pageOf = (v: unknown): number => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 1000) : 1;
};

// ---- PhoneState ----------------------------------------------------------------

/** When a held number goes back: the hold's start plus 30 days, as an ISO time. Null if not suspended or no start. */
export function releaseOnOf(state: string, suspendedAt: string | null | undefined): string | null {
  if (state !== "suspended" || !suspendedAt) return null;
  const at = Date.parse(suspendedAt);
  return Number.isNaN(at) ? null : new Date(at + PHONE_HOLD_DAYS * 86_400_000).toISOString();
}

/**
 * `PhoneState` from the rows `phoneStateSpecs` reads (plus `members` for the
 * choices that name one). Pure.
 */
export function buildPhoneState(input: {
  org: any;
  line: PhoneLineRow | null;
  account: PhoneAccountRow | null;
  entries: PhoneEntryRow[];
  board: BoardRead;
  members: ReadonlyMap<string, MemberLike>;
  configured: boolean;
  now?: Date;
}): PhoneState {
  const now = input.now ?? new Date();
  const org = input.org ?? {};
  const zone = orgTimeZone(org);
  const today = localIsoDate(zone, now);
  const addons = phoneAddonsOf(org.active_addons);
  const line = input.line;

  const member = (id: string) => input.members.get(id) ?? input.board.members.get(id) ?? null;
  const entries: PhoneEntry[] = [...input.entries]
    .sort((a, b) => a.menu_key - b.menu_key || String(a.date_created ?? "").localeCompare(String(b.date_created ?? "")))
    .map((e) => {
      const t = resolveTarget(e, { board: input.board.board, member, lineNumber: line?.phone_number ?? null, today });
      const person = t.memberId ? member(t.memberId) : null;
      const target: PhoneEntry["target"] =
        e.target_kind === "board_seat"
          ? { kind: "board_seat", title: (e.board_title ?? "president") as any }
          : e.target_kind === "member"
            ? { kind: "member", memberId: e.member ?? null }
            : e.target_kind === "number"
              ? { kind: "number", number: e.number ?? "" }
              : { kind: "voicemail" };
      return { id: e.id, key: e.menu_key, label: e.label, active: e.active !== false, target, reach: t.reach, who: person ? fullName(person) : null };
    });

  const voiceChoice = isVoiceKey(line?.voice) ? line!.voice : STANDARD_VOICE_KEY;
  const audio = (line?.audio ?? null) as { items?: Record<string, { voice?: string }>; failed?: unknown } | null;
  const rendered = Object.values(audio?.items ?? {}).some((i) => i?.voice === voiceChoice);
  const custom = addons.phone_voice && voiceChoice !== STANDARD_VOICE_KEY && rendered;

  return {
    configured: input.configured,
    demo: org.is_demo === true,
    addons,
    line: line
      ? {
          id: line.id,
          state: line.state,
          number: line.phone_number ?? null,
          numberLabel: line.phone_number ? formatPhone(line.phone_number) : null,
          releaseOn: releaseOnOf(line.state, input.account?.suspended_at),
          greeting: line.greeting_text?.trim() ? line.greeting_text : null,
          afterHours: line.after_hours_text?.trim() ? line.after_hours_text : null,
          defaults: { greeting: defaultGreeting(String(org.name ?? "")), afterHours: DEFAULT_AFTER_HOURS },
          quiet: { enabled: line.quiet_hours_enabled === true, start: line.quiet_start ?? null, end: line.quiet_end ?? null, timeZone: zone },
          showOnSite: line.show_on_site === true,
          voice: {
            choice: voiceChoice,
            inUse: custom ? "custom" : "standard",
            failed: Array.isArray(audio?.failed) ? (audio!.failed as unknown[]).filter((x): x is string => typeof x === "string") : [],
          },
        }
      : null,
    entries,
    usage: input.account
      ? { percent: usagePercent(input.account, now, phoneEnvLimit()), blocked: isBlocked(input.account, now), month: usageMonth(now) }
      : null,
  };
}

/** Build `PhoneState` from rows read with `phoneStateSpecs` (a second read only when choices name members). */
export async function phoneStateFromRows(orgId: string, rows: Record<string, any[]>, now = new Date()): Promise<PhoneState> {
  const entries = (rows.entries ?? []) as PhoneEntryRow[];
  const board = readBoard(rows.board ?? []);
  const wanted = entries.filter((e) => e.target_kind === "member" && e.member).map((e) => idOf(e.member));
  const members = await readMembers(orgId, wanted.filter((id) => !board.members.has(id)));
  const line = rows.line?.[0] ? ({ ...rows.line[0], organization: orgId } as PhoneLineRow) : null;
  return buildPhoneState({
    org: rows.org?.[0] ?? {},
    line,
    account: (rows.account?.[0] as PhoneAccountRow | undefined) ?? null,
    entries: entries.map((e) => ({ ...e, member: e.member ? idOf(e.member) : null })),
    board,
    members,
    configured: isPhoneConfigured(),
    now,
  });
}

/** Read and build the community's `PhoneState`. */
export async function loadPhoneState(orgId: string): Promise<PhoneState> {
  return phoneStateFromRows(orgId, await readPhoneRows(orgId));
}

// ---- Small helpers the routes share --------------------------------------------

/** An error with `data.reason`, as the routes answer them (spec §10.3). */
export const phoneError = (statusCode: number, statusMessage: string, reason?: string) =>
  createError({ statusCode, statusMessage, ...(reason ? { data: { reason } } : {}) });

/** The community of a request (`orgId` or `slug`); 404 when there is none. Reads nothing private. */
export async function phoneOrgId(source: Record<string, unknown> | null | undefined): Promise<string> {
  const { resolveOrgId } = await import("#core/server/utils/org-id");
  const id = await resolveOrgId({ orgId: source?.orgId, slug: source?.slug });
  if (!id) throw phoneError(404, "Not found");
  return String(id);
}

const FIVE_MINUTES = 5 * 60_000;

/** A `pending` line is stale after five minutes (spec §10.4, §11.5). */
export function isStalePending(line: { state: string; state_changed_at?: string | null }, now = Date.now()): boolean {
  if (line.state !== "pending") return false;
  const at = line.state_changed_at ? Date.parse(line.state_changed_at) : NaN;
  return Number.isNaN(at) || now - at >= FIVE_MINUTES;
}

/** How long a purchase waits after claiming a released line before it trusts the claim. Exported so a test can shorten it. */
export const purchaseTuning = { settleMs: 1200 };

/**
 * Settle a `pending` purchase older than 5 minutes (spec §10.4, §11.5 step 3):
 * if the number is on the community's sub-account the line becomes `active`;
 * if not, the row is deleted, or put back to `released` when it has choices.
 * If Twilio cannot be asked, throws 502 `provider` and changes nothing. PH.9's
 * sweep may reuse this.
 */
export async function recoverStalePurchase(orgId: string, lineId: string): Promise<"active" | "released" | "deleted"> {
  const { updateItem, deleteItem } = await import("@directus/sdk");
  const { findOwnedNumber, logTwilioFailure } = await import("#core/server/utils/twilio-master");
  const read = await readItemsBatch({
    line: { collection: "phone_lines", filter: { _and: [{ id: { _eq: lineId } }, { organization: { _eq: orgId } }] }, fields: ["id", "phone_number", "twilio_number_sid"], limit: 1 },
    entries: { collection: "phone_directory_entries", filter: { line: { _eq: lineId } }, fields: ["id"], limit: 1 },
  });
  const line = read.line?.[0];
  if (!line) return "deleted";
  let owned: { sid: string; phoneNumber: string } | null;
  try {
    owned = line.phone_number ? await findOwnedNumber(orgId, String(line.phone_number)) : null;
  } catch (e) {
    logTwilioFailure("find purchased number", e);
    throw phoneError(502, "We couldn't reach the phone company. Try again in a minute.", "provider");
  }
  const directus = getTypedDirectus();
  const now = new Date().toISOString();
  if (owned) {
    await directus.request((updateItem as any)("phone_lines", lineId, { state: "active", state_changed_at: now, phone_number: owned.phoneNumber, twilio_number_sid: owned.sid }));
    return "active";
  }
  // A claim mark means the row was a released line being reused: its greeting and settings are kept, menu or not.
  const reused = String(line.twilio_number_sid ?? "").startsWith("claim-");
  if (reused || read.entries?.length) {
    await directus.request((updateItem as any)("phone_lines", lineId, { state: "released", state_changed_at: now, phone_number: null, twilio_number_sid: null }));
    return "released";
  }
  await directus.request((deleteItem as any)("phone_lines", lineId));
  return "deleted";
}

// ---- Choices (entries) ----------------------------------------------------------

/** The batch spec that finds the member a choice names, in THIS community only. Add it to the route's role batch. */
export function entryMemberSpec(orgId: string, body: Record<string, any> | null | undefined): Record<string, BatchSpec> {
  const t = body?.target;
  const id = t && typeof t === "object" && t.kind === "member" && typeof t.memberId === "string" ? t.memberId : "";
  if (!/^[\w-]{1,64}$/.test(id)) return {};
  return { target_member: { collection: "hoa_members", filter: { _and: [{ organization: { _eq: orgId } }, { id: { _eq: id } }] }, fields: ["id"], limit: 1 } };
}

export interface EntryTargetFields {
  target_kind: "board_seat" | "member" | "number" | "voicemail";
  board_title: string | null;
  member: string | null;
  number: string | null;
}

/**
 * A choice's target from the request, as the four stored fields (the fields of
 * every other kind are null, so changing the target clears the old kind's).
 * 400 `target`, `number`, `own_number` (spec §10.3).
 */
export function parseEntryTarget(raw: unknown, ctx: { lineNumber: string | null; memberFound: boolean }): EntryTargetFields {
  const bad = () => phoneError(400, "Choose who this rings.", "target");
  const t = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!t) throw bad();
  const none = { board_title: null, member: null, number: null };
  switch (t.kind) {
    case "voicemail":
      return { target_kind: "voicemail", ...none };
    case "board_seat":
      if (!(BOARD_SEATS as readonly unknown[]).includes(t.title)) throw bad();
      return { target_kind: "board_seat", ...none, board_title: t.title as string };
    case "member":
      if (typeof t.memberId !== "string" || !ctx.memberFound) throw bad();
      return { target_kind: "member", ...none, member: t.memberId };
    case "number": {
      const e164 = toE164(typeof t.number === "string" ? t.number : null);
      if (!e164 || !isDialableNumber(e164)) throw phoneError(400, "That isn't a US or Canada number we can call.", "number");
      if (e164 === ctx.lineNumber) throw phoneError(400, "That's this phone line's own number.", "own_number");
      return { target_kind: "number", ...none, number: e164 };
    }
    default:
      throw bad();
  }
}

// ---- Calls: shared by the list, "heard" and the recording ---------------------------

/** The community's spec for what the call routes need of it (time zone). */
export const orgZoneSpec = (orgId: string): BatchSpec => ({ collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "timezone"], limit: 1 });

/** The community's date, `YYYY-MM-DD`, from its row. */
export const orgToday = (org: unknown, now = new Date()): string => localIsoDate(orgTimeZone((org ?? {}) as any), now);

/** One call of this community by id (404 filter included), for a route's role batch. */
export const callSpec = (orgId: string, id: string): BatchSpec => ({
  collection: "phone_calls",
  filter: { _and: [{ organization: { _eq: orgId } }, { id: { _eq: id } }] },
  fields: [...CALL_FIELDS],
  limit: 1,
});

/**
 * The voicemail `id` if this person may hear it, else a 404 with nothing in it.
 * "Not there", "not a voicemail", "not yours" and "not a member" all look the same.
 */
export async function requireHeardCall(orgId: string, raw: any, org: unknown, userId: string): Promise<CallRead> {
  const notFound = () => phoneError(404, "Not found");
  if (!raw) throw notFound();
  const call = readCall(raw);
  if (!hasVoicemail(call)) throw notFound();
  const { ctx } = await loadAudienceContext(orgId, { today: orgToday(org), routedMemberIds: [call.routed_member] });
  if (!canHearVoicemail(call, ctx, userId)) throw notFound();
  return call;
}
