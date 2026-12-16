/**
 * POST /api/twilio/screen?line=L&call=C: the person answers (docs/spec-phone-line.md §6.4).
 * Runs on the rung person's leg: whatever goes wrong hangs up that leg. The
 * caller's apology line is never spoken to them. One read, no write.
 */
import { callByIdSpec, callFrom, twilioApiBase } from "#core/server/utils/phone-calls";
import { readItemsBatch, type BatchSpec } from "#core/server/utils/directus-graphql";
import { twilioRoute } from "#core/server/utils/twilio-webhook";
import { hangupDoc, screenDoc } from "#core/shared/phone/twiml";

export default defineEventHandler((event) =>
  twilioRoute(event, async (ctx) => {
    try {
      const lineId = String(ctx.query.line ?? "");
      const callId = String(ctx.query.call ?? "");
      const orgId = ctx.account.organization;
      if (!lineId || !callId) return hangupDoc();
      const read = await readItemsBatch({
        call: callByIdSpec(callId, lineId, orgId),
        org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "name"], limit: 1 },
      } as Record<string, BatchSpec>);
      const row = callFrom(read.call);
      const community = String((read.org?.[0] as any)?.name ?? "");
      if (!row || !community) return hangupDoc();
      return screenDoc({ base: twilioApiBase(), lineId, callId: row.id, label: row.entry_label || "the board", community });
    } catch (e: any) {
      console.error(`[twilio-screen] failed: ${e?.name ?? "error"}`);
      return hangupDoc();
    }
  })
);
