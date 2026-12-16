/**
 * GET /api/org/phone/calls/:id/recording?orgId|slug  (docs/spec-phone-line.md §9.3, §10.2)
 *
 * The voicemail's audio, for any active member who may hear it (§9.1); anyone
 * else: 404. The Twilio address is built from the community's stored
 * sub-account SID and the call's stored recording SID, each checked against its
 * shape (phone-recordings.ts). `Range` is passed through.
 */
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { streamRecording } from "#core/server/utils/phone-recordings";
import { callSpec, orgZoneSpec, phoneError, phoneOrgId, requireHeardCall, requirePhoneMember } from "#core/server/utils/phone-state";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "");
  const orgId = await phoneOrgId(getQuery(event));
  const { userId, rows } = await requirePhoneMember(event, orgId, { call: callSpec(orgId, id), org: orgZoneSpec(orgId) });
  const call = await requireHeardCall(orgId, rows.call[0], rows.org[0], userId);
  if (!call.recording_sid) throw phoneError(404, "Not found");

  const account = (
    await readItemsBatch({ account: { collection: "phone_accounts", filter: { organization: { _eq: orgId } }, fields: ["twilio_subaccount_sid"], limit: 1 } })
  ).account?.[0];
  setResponseHeader(event, "Cache-Control", "private, no-store");
  const res = await streamRecording(account?.twilio_subaccount_sid, call.recording_sid, getRequestHeader(event, "range"));
  setResponseStatus(event, res.status);
  for (const [k, v] of res.headers) setResponseHeader(event, k, v);
  return res.body;
});
