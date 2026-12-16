/**
 * POST /api/twilio/leg-status?line=L&call=C: the same facts from the rung
 * person's leg (docs/spec-phone-line.md §6.7). A callback: 204, no body.
 * Twilio does not say whether `dial-complete` runs when the caller hangs up
 * first, so this records the result too. The outcome rule keeps a late
 * event from changing `answered` or `voicemail`.
 */
import { callByIdSpec, callFrom, patchCall } from "#core/server/utils/phone-calls";
import { readItemsBatch, type BatchSpec } from "#core/server/utils/directus-graphql";
import { twilioRoute } from "#core/server/utils/twilio-webhook";

export default defineEventHandler((event) =>
  twilioRoute(
    event,
    async (ctx) => {
      const lineId = String(ctx.query.line ?? "");
      const callId = String(ctx.query.call ?? "");
      if (!lineId || !callId) return null;
      const row = callFrom((await readItemsBatch({ call: callByIdSpec(callId, lineId, ctx.account.organization) } as Record<string, BatchSpec>)).call);
      if (!row) return null;

      const status = String(ctx.params.CallStatus ?? "");
      // A person's or a seat's leg counts only once they pressed 1; an office's, once it connects.
      const screened = Boolean(row.board_title || row.routed_member);
      const connected = screened ? Boolean(row.accepted_at) : status === "in-progress" || status === "completed";
      if (!connected) return null;

      const seconds = Math.trunc(Number(ctx.params.CallDuration));
      const wantsDuration = status === "completed" && row.duration == null && Number.isFinite(seconds) && seconds >= 0;
      await patchCall(row, { outcome: "answered", ...(wantsDuration && row.outcome !== "voicemail" ? { duration: seconds } : {}) });
      return null;
    },
    { kind: "callback" }
  )
);
