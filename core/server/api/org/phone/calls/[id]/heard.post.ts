/**
 * POST /api/org/phone/calls/:id/heard  { orgId|slug }  (docs/spec-phone-line.md §10.2)
 *
 * Any active member who may hear this voicemail (§9.1); anyone else, and a
 * call that is not this community's or not a voicemail: 404. Writes `heard_at`
 * only if it is empty. Answers `{ heardAt }`.
 */
import { updateItem } from "@directus/sdk";
import { callSpec, orgZoneSpec, phoneOrgId, requireHeardCall, requirePhoneMember } from "#core/server/utils/phone-state";

export default defineEventHandler(async (event) => {
  const body = (await readBody(event).catch(() => null)) ?? {};
  const id = String(getRouterParam(event, "id") ?? "");
  const orgId = await phoneOrgId(body);
  const { userId, rows } = await requirePhoneMember(event, orgId, { call: callSpec(orgId, id), org: orgZoneSpec(orgId) });
  const call = await requireHeardCall(orgId, rows.call[0], rows.org[0], userId);
  if (call.heard_at) return { heardAt: call.heard_at };
  const heardAt = new Date().toISOString();
  await getTypedDirectus().request((updateItem as any)("phone_calls", call.id, { heard_at: heardAt }));
  return { heardAt };
});
