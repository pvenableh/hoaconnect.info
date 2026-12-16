/**
 * POST /api/org/phone/voice-preview  { orgId|slug, voice }  (docs/spec-phone-line.md §10.2, §13.6)
 *
 * One fixed sentence in a custom voice, so a community can hear it before it
 * pays for `phone_voice`. Admin, then `phone_line`. Never contains the
 * community's text. `standard` is refused. 30 an hour per community.
 */
import { requireAddon } from "#core/server/utils/addons";
import { requirePhoneAdmin } from "#core/server/utils/phone-line";
import { phoneError, phoneOrgId } from "#core/server/utils/phone-state";
import { previewVoice, voiceConfigured } from "#core/server/utils/phone-voice";
import { rateLimit } from "#core/server/utils/rate-limit";
import { isCustomVoice } from "#core/shared/phone/voices";

export default defineEventHandler(async (event) => {
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await phoneOrgId(body);
  await requirePhoneAdmin(event, orgId);
  await requireAddon(event, orgId, "phone_line");

  if (!isCustomVoice(body.voice)) throw phoneError(400, "Pick a voice from the list.", "voice");
  if (!rateLimit(`phone-preview:${orgId}`, 30, 60 * 60_000)) throw phoneError(429, "That's a lot of previews. Try again in an hour.", "rate_limited");
  if (!voiceConfigured()) throw phoneError(503, "Voice previews aren't available right now.", "not_configured");

  let audio: Buffer;
  try {
    audio = await previewVoice(body.voice);
  } catch (e: any) {
    console.warn("[phone] voice preview failed:", e?.message ?? String(e));
    throw phoneError(503, "Voice previews aren't available right now.", "not_configured");
  }
  setHeader(event, "Content-Type", "audio/mpeg");
  setHeader(event, "Cache-Control", "private, max-age=86400");
  return audio;
});
