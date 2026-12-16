/**
 * POST /api/twilio/voicemail-complete?line=L: the recording ended
 * (docs/spec-phone-line.md §6.8). Three seconds or more is a voicemail; less,
 * or nothing, leaves the outcome as it was. Reads the line and the call row;
 * one awaited write.
 */
import { callBySidSpec, callFrom, ensureCall, gateLine, lineSpeech, patchCall } from "#core/server/utils/phone-calls";
import { readItemsBatch, type BatchSpec } from "#core/server/utils/directus-graphql";
import { deliverVoicemail } from "#core/server/utils/phone-notify";
import { twilioRoute } from "#core/server/utils/twilio-webhook";
import { VOICEMAIL_MIN_SECONDS } from "#core/shared/phone/limits";
import { voicemailDoneDoc } from "#core/shared/phone/twiml";

export default defineEventHandler((event) =>
  twilioRoute(event, async (ctx) => {
    const gate = await gateLine(ctx, { needActive: false });
    if (!gate.loaded) return gate.doc;
    const { loaded } = gate;
    const { P } = lineSpeech(loaded);
    const seconds = Math.trunc(Number(ctx.params.RecordingDuration));
    const sid = String(ctx.params.RecordingSid ?? "");

    if (!ctx.callSid || !/^RE[0-9a-f]{32}$/i.test(sid) || !Number.isFinite(seconds) || seconds < VOICEMAIL_MIN_SECONDS) return voicemailDoneDoc(P("no_message"));

    let row = callFrom((await readItemsBatch({ call: callBySidSpec(ctx.callSid, loaded.org.id) } as Record<string, BatchSpec>)).call);
    row = await ensureCall({ organization: loaded.org.id, line: loaded.line.id, callSid: ctx.callSid, from: ctx.params.From, outcome: "voicemail", voicemailFor: "admins" }, row);
    if (row) {
      // A transcript that came first stays as it is.
      const done = row.transcription_status === "completed" || row.transcription_status === "failed";
      const saved = await patchCall(row, {
        outcome: "voicemail",
        recording_sid: sid,
        voicemail_duration: seconds,
        ...(done ? {} : { transcription_status: "pending" as const }),
        ...(row.voicemail_for ? {} : { voicemail_for: "admins" as const }),
      });
      if (saved && done) await deliverVoicemail(saved.id).catch(() => console.warn("[twilio-voicemail-complete] delivery failed"));
    }
    return voicemailDoneDoc(P("saved"));
  })
);
