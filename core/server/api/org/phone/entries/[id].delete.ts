/**
 * DELETE /api/org/phone/entries/:id?orgId|slug  (docs/spec-phone-line.md §10.2)
 *
 * Admin only; no add-on needed. The id must be this community's choice (404).
 * Answers `{ entries }`.
 */
import { deleteItem } from "@directus/sdk";
import { requirePhoneAdmin } from "#core/server/utils/phone-line";
import { loadPhoneState, phoneError, phoneOrgId } from "#core/server/utils/phone-state";
import { renderLineVoice } from "#core/server/utils/phone-voice";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "");
  const orgId = await phoneOrgId(getQuery(event));
  const { rows } = await requirePhoneAdmin(event, orgId, {
    entry: { collection: "phone_directory_entries", filter: { _and: [{ organization: { _eq: orgId } }, { id: { _eq: id } }] }, fields: ["id"], limit: 1 },
  });
  if (!rows.entry[0]) throw phoneError(404, "Not found");
  await getTypedDirectus().request((deleteItem as any)("phone_directory_entries", id));
  await renderLineVoice(orgId).catch((e: any) => console.error("[phone] voice render failed:", e?.message ?? e));
  return { entries: (await loadPhoneState(orgId)).entries };
});
