/**
 * POST /api/twilio/transcription?line=L: the transcript, or its failure
 * (docs/spec-phone-line.md §6.9). A callback: 204, no body. The text is
 * stored plain and always shown escaped; it is never logged.
 */
import { callBySidSpec, callFrom, patchCall } from "#core/server/utils/phone-calls";
import { readItemsBatch, type BatchSpec } from "#core/server/utils/directus-graphql";
import { deliverVoicemail } from "#core/server/utils/phone-notify";
import { twilioRoute } from "#core/server/utils/twilio-webhook";
import { TRANSCRIPT_MAX_CHARS } from "#core/shared/phone/limits";

export default defineEventHandler((event) =>
  twilioRoute(
    event,
    async (ctx) => {
      if (!ctx.callSid) return null;
      const row = callFrom((await readItemsBatch({ call: callBySidSpec(ctx.callSid, ctx.account.organization) } as Record<string, BatchSpec>)).call);
      if (!row) return null;
      const recording = String(ctx.params.RecordingSid ?? "");
      if (row.recording_sid && recording && row.recording_sid !== recording) return null;

      const text = String(ctx.params.TranscriptionText ?? "").trim().slice(0, TRANSCRIPT_MAX_CHARS);
      const ok = ctx.params.TranscriptionStatus === "completed" && text.length > 0;
      const saved = await patchCall(row, { transcription: ok ? text : null, transcription_status: ok ? "completed" : "failed" } as any);
      // Before the recording's own callback the outcome is not `voicemail` yet; `voicemail-complete` delivers then.
      if (saved && saved.outcome === "voicemail") await deliverVoicemail(saved.id).catch(() => console.warn("[twilio-transcription] delivery failed"));
      return null;
    },
    { kind: "callback" }
  )
);
