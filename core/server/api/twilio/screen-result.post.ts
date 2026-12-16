/**
 * POST /api/twilio/screen-result?line=L&call=C: pressed 1, or not
 * (docs/spec-phone-line.md §6.5). Runs on the rung person's leg: any failure
 * hangs up that leg or lets the call connect, never the caller's apology.
 *
 * Pressing 1 writes `accepted_at` in ONE awaited write whose filter holds the
 * row's id, line and community, so a row that is not this line's is never
 * touched. An empty `<Response/>` lets Twilio connect the two legs.
 */
import { updateItems } from "@directus/sdk";
import { twilioRoute } from "#core/server/utils/twilio-webhook";
import { emptyResponse, hangupDoc } from "#core/shared/phone/twiml";

export default defineEventHandler((event) =>
  twilioRoute(event, async (ctx) => {
    if (String(ctx.params.Digits ?? "").trim() !== "1") return hangupDoc();
    try {
      const lineId = String(ctx.query.line ?? "");
      const callId = String(ctx.query.call ?? "");
      if (!lineId || !callId) return hangupDoc();
      const done = (await getTypedDirectus().request(
        (updateItems as any)("phone_calls", { filter: { id: { _eq: callId }, line: { _eq: lineId }, organization: { _eq: ctx.account.organization } }, limit: 1 }, { accepted_at: new Date().toISOString() })
      )) as unknown[];
      // Not this line's row: nothing was accepted, so nothing connects.
      if (Array.isArray(done) && done.length === 0) return hangupDoc();
    } catch (e: any) {
      // The write failed: connect anyway. dial-complete falls back to `DialBridged`.
      console.warn(`[twilio-screen-result] acceptance not written: ${e?.name ?? "error"}`);
    }
    return emptyResponse();
  })
);
