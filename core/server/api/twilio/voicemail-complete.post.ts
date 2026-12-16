/**
 * POST /api/twilio/voicemail-complete?line=L: the recording ended
 * (docs/spec-phone-line.md §6.8). Three seconds or more is a voicemail; less,
 * or nothing, leaves the outcome as it was. Reads the line and the call row;
 * one awaited write.
 */
import { callBySidSpec, callFrom, ensureCall, gateLine, lineSpeech, patchCall, type CallRecord } from "#core/server/utils/phone-calls";
import { readItemsBatch, type BatchSpec } from "#core/server/utils/directus-graphql";
import { deliverVoicemail } from "#core/server/utils/phone-notify";
import { twilioRoute } from "#core/server/utils/twilio-webhook";
import { VOICEMAIL_MIN_SECONDS } from "#core/shared/phone/limits";
import { voicemailDoneDoc } from "#core/shared/phone/twiml";

/** True when the row holds a transcript although its status says `pending`; the status is put right. */
async function lateTranscript(row: CallRecord): Promise<boolean> {
  try {
    const held = (await readItemsBatch({ call: { collection: "phone_calls", filter: { id: { _eq: row.id } }, fields: ["id", "transcription"], limit: 1 } } as Record<string, BatchSpec>)).call?.[0];
    if (!String(held?.transcription ?? "").trim()) return false;
    return Boolean(await patchCall(row, { transcription_status: "completed" }));
  } catch {
    return false; // the sweep delivers it
  }
}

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
        ...(row.voicemail_for ? {} : { voicemail_for: row.routed_member || row.board_title ? ("person" as const) : ("admins" as const) }),
      });
      // The transcript may have landed between our read and our write, which then put it back to `pending`.
      const late = saved && !done ? await lateTranscript(saved) : false;
      if (saved && (done || late)) await deliverVoicemail(saved.id).catch(() => console.warn("[twilio-voicemail-complete] delivery failed"));
    }
    return voicemailDoneDoc(P("saved"));
  })
);
