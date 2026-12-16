/**
 * DELETE /api/org/phone/line?orgId|slug&confirm=<number>  (docs/spec-phone-line.md §10.4 "Release")
 *
 * Admin only; no add-on needed (an admin may give a held number back). Only
 * with the exact number in `confirm`. The number is removed at Twilio FIRST (a
 * 404 counts as done); if that fails nothing has changed. Then the line is
 * `released` with no number, SID or website link, and the hold on the account
 * is cleared so a released line shows no hold date. Choices, texts, voice and
 * calls are kept, and so is the sub-account.
 */
import { updateItem } from "@directus/sdk";
import { requirePhoneAdmin } from "#core/server/utils/phone-line";
import { loadPhoneState, phoneError, phoneOrgId } from "#core/server/utils/phone-state";
import { logTwilioFailure, releaseNumber } from "#core/server/utils/twilio-master";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = await phoneOrgId(query);
  const { rows } = await requirePhoneAdmin(event, orgId, {
    line: { collection: "phone_lines", filter: { organization: { _eq: orgId } }, fields: ["id", "state", "phone_number", "twilio_number_sid"], limit: 1 },
    account: { collection: "phone_accounts", filter: { organization: { _eq: orgId } }, fields: ["id", "suspended_at"], limit: 1 },
  });
  const line = rows.line[0] as { id: string; state: string; phone_number?: string | null; twilio_number_sid?: string | null } | undefined;
  if (!line || line.state === "released" || !line.phone_number) throw phoneError(409, "Choose a number first.", "no_line");
  if (String(query.confirm ?? "") !== line.phone_number) throw phoneError(400, "That isn't this community's number.", "confirm");
  if (line.state === "pending" || !line.twilio_number_sid) throw phoneError(409, "A number is already being set up. Give it a few minutes.", "setting_up");

  try {
    await releaseNumber(orgId, line.twilio_number_sid);
  } catch (e: any) {
    logTwilioFailure("release number", e);
    throw phoneError(502, "We couldn't release the number. Nothing has changed. Try again.", "provider");
  }

  const directus = getTypedDirectus();
  await directus.request(
    (updateItem as any)("phone_lines", line.id, {
      state: "released",
      state_changed_at: new Date().toISOString(),
      phone_number: null,
      twilio_number_sid: null,
      show_on_site: false,
    })
  );
  const account = rows.account[0] as { id: string; suspended_at?: string | null } | undefined;
  if (account?.suspended_at) {
    await directus.request((updateItem as any)("phone_accounts", account.id, { suspended_at: null })).catch((e: any) => console.error("[phone] hold not cleared:", e?.message ?? e));
  }
  return loadPhoneState(orgId);
});
