/**
 * POST /api/twilio/handle-key?line=L&try=T[&none=1]: a key, or silence
 * (docs/spec-phone-line.md §6.3). Repeats the "not in service", "not taking
 * calls" and blocked-month checks, since a setting can change mid-call.
 *
 * Reads: the line (one batch), then in one batch the call row and, for a
 * person's choice, the board terms or the member; a seat needs one more read
 * for its holder. One awaited write. No Twilio REST call.
 */
import { callBySidSpec, callFrom, ensureCall, gateLine, lineSpeech, patchCall, twilioApiBase, type CallPatch, type CallRecord } from "#core/server/utils/phone-calls";
import { readItemsBatch, type BatchSpec } from "#core/server/utils/directus-graphql";
import { twilioRoute } from "#core/server/utils/twilio-webhook";
import { forwardedNow, isBlocked, MAX_CALL_SECONDS, MAX_FORWARDED_CALLS, MAX_MENU_TRIES } from "#core/shared/phone/limits";
import { entryForDigits, resolveTarget, rings, voicemailFor } from "#core/shared/phone/menu";
import { callerIdFrom } from "#core/shared/phone/numbers";
import { dialDoc, entryPromptKey, menuDoc, voicemailDoc } from "#core/shared/phone/twiml";
import type { BoardTermRow, MemberRow, PhoneEntryRow } from "#core/shared/phone/types";

const MEMBER_FIELDS = ["id", "user", "status", "phone"];

const memberSpec = (id: string, orgId: string): BatchSpec => ({
  collection: "hoa_members",
  filter: { id: { _eq: id }, organization: { _eq: orgId } },
  fields: MEMBER_FIELDS,
  limit: 1,
});

/** Over the calls one line may forward at once. Unreadable: no, the call goes on. */
async function tooManyAtOnce(lineId: string): Promise<boolean> {
  try {
    const now = new Date();
    const since = new Date(now.getTime() - (MAX_CALL_SECONDS + 600) * 1000).toISOString();
    const { calls } = await readItemsBatch({
      calls: {
        collection: "phone_calls",
        filter: { _and: [{ line: { _eq: lineId } }, { date_created: { _gte: since } }, { entry: { _nnull: true } }, { voicemail_for: { _null: true } }, { duration: { _null: true } }] },
        fields: ["date_created", "outcome", "entry", "voicemail_for", "accepted_at", "duration"],
        limit: 200,
        sort: ["-date_created"],
      },
    } as Record<string, BatchSpec>);
    return forwardedNow((calls ?? []) as any[], now) > MAX_FORWARDED_CALLS;
  } catch {
    console.warn("[twilio-handle-key] calls at once not read");
    return false;
  }
}

export default defineEventHandler((event) =>
  twilioRoute(event, async (ctx) => {
    const gate = await gateLine(ctx);
    if (!gate.loaded) return gate.doc;
    const { loaded } = gate;
    const { line, org } = loaded;
    const base = twilioApiBase();
    const { menu, P } = lineSpeech(loaded);
    const tryNo = Math.min(Math.max(Math.trunc(Number(ctx.query.try)) || 1, 1), MAX_MENU_TRIES);
    const digits = String(ctx.params.Digits ?? "").trim();
    const mine = { organization: org.id, line: line.id, callSid: ctx.callSid, from: ctx.params.From };
    const vm = (key: string, lead: boolean = false) => voicemailDoc({ base, lineId: line.id, ...(lead ? { lead: [P("greeting")] } : {}), prompt: P(key) });

    /** Read the row (or make it) and write `patch`; a failure is logged and the caller is not told. */
    const log = async (patch: CallPatch, known?: CallRecord | null) => {
      const row = await ensureCall(mine, known);
      return row ? patchCall(row, patch) : null;
    };
    const callRow = async () => callFrom((await readItemsBatch({ call: callBySidSpec(String(ctx.callSid), org.id) } as Record<string, BatchSpec>)).call);

    // The month became blocked while the menu was playing (no greeting this time).
    if (isBlocked(ctx.account, new Date())) {
      if (ctx.callSid) await log({ voicemail_for: "admins" }, await callRow());
      return vm("blocked");
    }

    // Silence, or no key at all.
    if (ctx.query.none === "1" || !digits) {
      if (ctx.callSid) await log({ voicemail_for: "admins" }, await callRow());
      return vm("leave_message");
    }

    const entry = entryForDigits(menu, digits);
    if (!entry) {
      if (tryNo < MAX_MENU_TRIES) {
        return menuDoc({ base, lineId: line.id, tryNo: tryNo + 1, lead: [P("wrong_key")], entries: menu.map((e) => P(entryPromptKey(e.id))), stay: P("menu_stay") });
      }
      if (ctx.callSid) await log({ voicemail_for: "admins" }, await callRow());
      return vm("leave_message");
    }

    const named = { entry: entry.id, entry_label: entry.label };

    if (entry.target_kind === "voicemail") {
      if (ctx.callSid) await log({ ...named, voicemail_for: "admins" }, await callRow());
      return vm("leave_message");
    }

    // A person, a seat or an office: read what is needed to resolve who is rung.
    const specs: Record<string, BatchSpec> = {};
    if (ctx.callSid) specs.call = callBySidSpec(ctx.callSid, org.id);
    if (entry.target_kind === "board_seat") {
      specs.board = {
        collection: "hoa_board_members",
        filter: { hoa_member: { organization: { _eq: org.id } }, status: { _eq: "published" }, title: { _eq: entry.board_title } },
        fields: ["title", "hoa_member", "status", "term_start", "term_end"],
        limit: -1,
      };
    } else if (entry.target_kind === "member" && entry.member) {
      specs.member = memberSpec(entry.member, org.id);
    }
    const first = Object.keys(specs).length ? await readItemsBatch(specs as any) : ({} as Record<string, any[]>);
    const known = callFrom(first.call);
    const board: BoardTermRow[] = ((first.board ?? []) as any[]).map((b) => ({ ...b, member: b.hoa_member && typeof b.hoa_member === "object" ? b.hoa_member.id : (b.hoa_member ?? null) }));
    const members = new Map<string, MemberRow>(((first.member ?? []) as MemberRow[]).map((m) => [String(m.id), m]));
    if (entry.target_kind === "board_seat") {
      const holder = resolveTarget(entry as PhoneEntryRow, { board, member: () => null, lineNumber: null, today: loaded.today });
      if (holder.memberId) {
        const more = await readItemsBatch({ member: memberSpec(holder.memberId, org.id) } as any);
        for (const m of (more.member ?? []) as MemberRow[]) members.set(String(m.id), m);
      }
    }
    const target = resolveTarget(entry as PhoneEntryRow, { board, member: (id) => members.get(id), lineNumber: line.phone_number ?? null, today: loaded.today });
    const who = { ...named, board_title: target.boardTitle, routed_member: target.memberId };

    // Nobody to ring: voicemail, heard by the person only when they have a sign-in.
    if (!rings(target.reach)) {
      if (ctx.callSid) await log({ ...who, voicemail_for: voicemailFor(target) }, known);
      return vm("no_answer");
    }

    // Ring. A person is screened, so acceptance must be recorded: without a row, voicemail.
    let call: CallRecord | null = null;
    if (ctx.callSid) {
      const row = await ensureCall(mine, known);
      call = row ? await patchCall(row, who) : null;
    }
    if (target.screened && !call) return vm("no_answer");
    // Counted after this call's own row says it is ringing, so calls arriving together see each other.
    if (call && (await tooManyAtOnce(line.id))) {
      console.warn("[twilio-handle-key] too many forwarded calls at once; taking a message");
      await patchCall(call, { voicemail_for: voicemailFor(target) });
      return vm("no_answer");
    }
    const callerId = callerIdFrom(ctx.params.From) ?? line.phone_number ?? "";
    return dialDoc({
      base,
      lineId: line.id,
      callId: call?.id ?? null,
      hold: P("connecting"),
      callerId,
      number: target.number!,
      screened: target.screened,
    });
  })
);
