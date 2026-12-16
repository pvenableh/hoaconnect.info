/**
 * POST /api/org/phone/voice-render  { orgId|slug }  (docs/spec-phone-line.md §10.2, §11.3, §13.2)
 *
 * "Try again": render what is missing or changed. Admin, then `phone_line`,
 * then `phone_voice`. A failed render never fails the request: the answer is
 * the state, whose `voice.failed` says what is still spoken in the standard voice.
 */
import { requireAddon } from "#core/server/utils/addons";
import { requirePhoneAdmin } from "#core/server/utils/phone-line";
import { loadPhoneState, phoneError, phoneOrgId } from "#core/server/utils/phone-state";
import { renderLineVoice } from "#core/server/utils/phone-voice";

export default defineEventHandler(async (event) => {
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await phoneOrgId(body);
  const { rows } = await requirePhoneAdmin(event, orgId, {
    line: { collection: "phone_lines", filter: { organization: { _eq: orgId } }, fields: ["id", "state"], limit: 1 },
  });
  await requireAddon(event, orgId, "phone_line");
  await requireAddon(event, orgId, "phone_voice");
  const line = rows.line[0] as { id: string; state: string } | undefined;
  if (!line || line.state === "released") throw phoneError(409, "Choose a number first.", "no_line");
  await renderLineVoice(orgId).catch((e: any) => console.error("[phone] voice render failed:", e?.message ?? e));
  return loadPhoneState(orgId);
});
