/**
 * POST /api/twilio/dial-complete?line=L: the forwarded part is over
 * (docs/spec-phone-line.md §6.6). Answered or not is decided by the table in
 * the spec: a screened call (a person or a seat) is answered only when they
 * pressed 1 (`accepted_at`); DialCallStatus is not trusted for those, because
 * a carrier voicemail that picked up and was dropped may report `completed`.
 * `DialBridged` covers an `accepted_at` that could not be written: the two legs
 * are joined only after the 1.
 *
 * Reads: the line, the call row, and (only to send a screened call to
 * voicemail) the member's sign-in. One awaited write.
 */
import { callBySidSpec, callFrom, gateLine, lineSpeech, patchCall, twilioApiBase } from "#core/server/utils/phone-calls";
import { readItemsBatch, type BatchSpec } from "#core/server/utils/directus-graphql";
import { twilioRoute } from "#core/server/utils/twilio-webhook";
import { voicemailFor } from "#core/shared/phone/menu";
import { hangupDoc, voicemailDoc } from "#core/shared/phone/twiml";
import type { MemberRow } from "#core/shared/phone/types";

export default defineEventHandler((event) =>
  twilioRoute(event, async (ctx) => {
    const gate = await gateLine(ctx, { needActive: false });
    if (!gate.loaded) return gate.doc;
    const { loaded } = gate;
    const { line, org } = loaded;

    let row = null as ReturnType<typeof callFrom>;
    let unreadable = false;
    if (ctx.callSid) {
      try {
        row = callFrom((await readItemsBatch({ call: callBySidSpec(ctx.callSid, org.id) } as Record<string, BatchSpec>)).call);
      } catch {
        unreadable = true;
        console.warn("[twilio-dial-complete] call row not read");
      }
    }

    const entry = row?.entry ? loaded.entries.find((e) => e.id === row!.entry) : undefined;
    const screened = Boolean(row?.board_title || row?.routed_member || entry?.target_kind === "member");
    const status = String(ctx.params.DialCallStatus ?? "");
    // No row because the read failed: we cannot tell whether it was screened, so only what Twilio says was bridged counts.
    // No row because none was written: a screened choice is never dialed without one, so this was an office.
    const answered = unreadable ? ctx.params.DialBridged === "true" : screened ? Boolean(row?.accepted_at) || ctx.params.DialBridged === "true" : status === "completed" || status === "answered";

    if (answered) {
      const seconds = Math.trunc(Number(ctx.params.DialCallDuration));
      if (row) await patchCall(row, { outcome: "answered", ...(Number.isFinite(seconds) && seconds >= 0 ? { duration: seconds } : {}) });
      return hangupDoc();
    }

    // Not answered: voicemail, heard by the person only when they have a sign-in (§9.1).
    if (row) {
      let hasAccount = false;
      if (screened && row.routed_member) {
        try {
          const m = ((await readItemsBatch({ member: { collection: "hoa_members", filter: { id: { _eq: row.routed_member }, organization: { _eq: org.id } }, fields: ["id", "user", "status"], limit: 1 } } as Record<string, BatchSpec>)).member?.[0] ?? null) as MemberRow | null;
          hasAccount = m?.status === "active" && Boolean(m.user);
        } catch {
          // Not known: keep it private. The audience rule falls back to the admins if there is no sign-in.
          hasAccount = true;
          console.warn("[twilio-dial-complete] member not read");
        }
      }
      const forWhom = voicemailFor({ reach: hasAccount ? "ok" : "no_account", number: null, memberId: row.routed_member ?? null, boardTitle: null, screened, hasAccount });
      await patchCall(row, { voicemail_for: forWhom });
    }
    const { P } = lineSpeech(loaded);
    return voicemailDoc({ base: twilioApiBase(), lineId: line.id, prompt: P("no_answer") });
  })
);
