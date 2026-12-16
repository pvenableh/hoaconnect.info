/**
 * POST /api/twilio/voice?line=L: a call arrives (docs/spec-phone-line.md §6.2).
 * The number's voice URL. One batched read, at most one awaited write, no
 * Twilio REST call. Checks run in the spec's order.
 */
import { ensureCall, gateLine, lineSpeech, twilioApiBase } from "#core/server/utils/phone-calls";
import { phoneEnvLimit } from "#core/server/utils/phone-account";
import { twilioRoute } from "#core/server/utils/twilio-webhook";
import { isQuietNow } from "#core/shared/phone/hours";
import { isBlocked, isHardStopped } from "#core/shared/phone/limits";
import { entryPromptKey } from "#core/shared/phone/twiml";
import { busyDoc, menuDoc, voicemailDoc } from "#core/shared/phone/twiml";

export default defineEventHandler((event) =>
  twilioRoute(event, async (ctx) => {
    const gate = await gateLine(ctx);
    if (!gate.loaded) return gate.doc;
    const { loaded } = gate;
    const { line, org } = loaded;
    const now = new Date();
    const base = twilioApiBase();
    const { menu, P, greeting } = lineSpeech(loaded);
    const row = (outcome: "missed" | "blocked", voicemailFor?: "admins") =>
      ensureCall({ organization: org.id, line: line.id, callSid: ctx.callSid, from: ctx.params.From, outcome, voicemailFor });

    // 4. Twice the limit: a busy signal, free to us. Still in the call list.
    if (isHardStopped(ctx.account, now, phoneEnvLimit())) {
      await row("blocked");
      return busyDoc();
    }

    // 5. The month is blocked: greeting, then the voicemail that says why.
    if (isBlocked(ctx.account, now)) {
      await row("blocked", "admins");
      return voicemailDoc({ base, lineId: line.id, lead: [greeting], prompt: P("blocked") });
    }

    // 6. Quiet hours: the after-hours message only.
    if (isQuietNow({ enabled: line.quiet_hours_enabled === true, start: line.quiet_start ?? null, end: line.quiet_end ?? null }, now, loaded.timeZone)) {
      await row("missed", "admins");
      return voicemailDoc({ base, lineId: line.id, prompt: P("after_hours") });
    }

    // 7. No choices yet.
    if (!menu.length) {
      await row("missed", "admins");
      return voicemailDoc({ base, lineId: line.id, lead: [greeting], prompt: P("leave_message") });
    }

    // 8. The menu.
    await row("missed");
    return menuDoc({
      base,
      lineId: line.id,
      tryNo: 1,
      lead: [greeting],
      entries: menu.map((e) => P(entryPromptKey(e.id))),
      stay: P("menu_stay"),
    });
  })
);
