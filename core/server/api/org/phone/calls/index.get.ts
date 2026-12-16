/**
 * GET /api/org/phone/calls?orgId|slug&page&show=all|voicemail  (docs/spec-phone-line.md §10.2, §9.1)
 *
 * Admins only, no add-on needed (the list stays after the add-on goes off).
 * 50 a page, newest first. An admin outside a voicemail's audience still gets
 * the row, with `message: null`: no transcript, and the recording route says 404.
 */
import { requirePhoneAdmin } from "#core/server/utils/phone-line";
import {
  CALLS_PAGE_SIZE,
  CALL_FIELDS,
  hasVoicemail,
  loadAudienceContext,
  orgToday,
  orgZoneSpec,
  pageOf,
  phoneOrgId,
  readCall,
  toPhoneCall,
} from "#core/server/utils/phone-state";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = await phoneOrgId(query);
  const page = pageOf(query.page);
  const voicemailOnly = query.show === "voicemail";
  const { rows } = await requirePhoneAdmin(event, orgId, {
    org: orgZoneSpec(orgId),
    calls: {
      collection: "phone_calls",
      filter: voicemailOnly ? { _and: [{ organization: { _eq: orgId } }, { outcome: { _eq: "voicemail" } }] } : { organization: { _eq: orgId } },
      fields: [...CALL_FIELDS],
      sort: ["-date_created"],
      limit: CALLS_PAGE_SIZE + 1,
      offset: (page - 1) * CALLS_PAGE_SIZE,
    },
  });
  const raw = rows.calls.map(readCall);
  const shown = raw.slice(0, CALLS_PAGE_SIZE);
  const session = await getUserSession(event);
  const userId = String(session?.user?.id ?? "");
  const voicemails = shown.filter(hasVoicemail);
  const { ctx, names } = voicemails.length
    ? await loadAudienceContext(orgId, { today: orgToday(rows.org[0]), routedMemberIds: voicemails.map((c) => c.routed_member) })
    : { ctx: { adminUserIds: [], seatHolderUserIds: {}, memberUserIds: {} }, names: new Map<string, string>() };
  return { calls: shown.map((c) => toPhoneCall(c, ctx, names, userId)), more: raw.length > CALLS_PAGE_SIZE };
});
