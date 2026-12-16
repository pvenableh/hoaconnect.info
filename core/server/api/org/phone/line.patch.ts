/**
 * PATCH /api/org/phone/line  { orgId|slug, greeting?, afterHours?, quiet?, showOnSite?, voice? }
 * (docs/spec-phone-line.md §10.2, §10.3)
 *
 * Admin, then `phone_line`; also `phone_voice` when `voice` is not `standard`.
 * A text of null or "" goes back to the default. After a save that changes a
 * text or the voice: `renderLineVoice`, awaited, and a failure never fails the save.
 */
import { updateItem } from "@directus/sdk";
import { requireAddon } from "#core/server/utils/addons";
import { requirePhoneAdmin } from "#core/server/utils/phone-line";
import { loadPhoneState, phoneError, phoneOrgId } from "#core/server/utils/phone-state";
import { renderLineVoice } from "#core/server/utils/phone-voice";
import { parseClock } from "#core/shared/phone/hours";
import { cleanPhoneText } from "#core/shared/phone/limits";
import { isCustomVoice, isVoiceKey } from "#core/shared/phone/voices";

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

export default defineEventHandler(async (event) => {
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await phoneOrgId(body);
  const { rows } = await requirePhoneAdmin(event, orgId, {
    line: { collection: "phone_lines", filter: { organization: { _eq: orgId } }, fields: ["id", "state", "quiet_start", "quiet_end"], limit: 1 },
  });
  await requireAddon(event, orgId, "phone_line");
  if (has(body, "voice") && isCustomVoice(body.voice)) await requireAddon(event, orgId, "phone_voice");

  const line = rows.line[0] as { id: string; state: string; quiet_start?: string | null; quiet_end?: string | null } | undefined;
  if (!line || line.state === "released") throw phoneError(409, "Choose a number first.", "no_line");

  const patch: Record<string, unknown> = {};
  let rerender = false;

  if (has(body, "greeting")) {
    const raw = body.greeting;
    if (raw === null || (typeof raw === "string" && !raw.trim())) patch.greeting_text = null;
    else {
      const text = cleanPhoneText(raw);
      if (!text) throw phoneError(400, "Keep the greeting under 300 characters.", "greeting");
      patch.greeting_text = text;
    }
    rerender = true;
  }
  if (has(body, "afterHours")) {
    const raw = body.afterHours;
    if (raw === null || (typeof raw === "string" && !raw.trim())) patch.after_hours_text = null;
    else {
      const text = cleanPhoneText(raw);
      if (!text) throw phoneError(400, "Keep the message under 300 characters.", "after_hours");
      patch.after_hours_text = text;
    }
    rerender = true;
  }
  if (has(body, "quiet")) {
    const q = body.quiet && typeof body.quiet === "object" ? (body.quiet as Record<string, unknown>) : {};
    const enabled = q.enabled === true;
    const start = typeof q.start === "string" ? q.start : (line.quiet_start ?? null);
    const end = typeof q.end === "string" ? q.end : (line.quiet_end ?? null);
    if (enabled) {
      const a = parseClock(start);
      const b = parseClock(end);
      if (a === null || b === null) throw phoneError(400, "Choose a start and an end.", "quiet_hours");
      if (a === b) throw phoneError(400, "The start and end can't be the same.", "quiet_hours");
    }
    patch.quiet_hours_enabled = enabled;
    if (typeof q.start === "string" && parseClock(q.start) !== null) patch.quiet_start = q.start;
    if (typeof q.end === "string" && parseClock(q.end) !== null) patch.quiet_end = q.end;
  }
  if (has(body, "showOnSite")) {
    if (typeof body.showOnSite !== "boolean") throw phoneError(400, "Choose on or off.", "show_on_site");
    patch.show_on_site = body.showOnSite;
  }
  if (has(body, "voice")) {
    if (!isVoiceKey(body.voice)) throw phoneError(400, "Pick a voice from the list.", "voice");
    patch.voice = body.voice;
    rerender = true;
  }

  if (Object.keys(patch).length) await getTypedDirectus().request((updateItem as any)("phone_lines", line.id, patch));
  if (rerender) await renderLineVoice(orgId).catch((e: any) => console.error("[phone] voice render failed:", e?.message ?? e));
  return loadPhoneState(orgId);
});
