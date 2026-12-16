/**
 * GET /api/org/phone/voicemails?orgId|slug&page  (docs/spec-phone-line.md §10.2, §9.1)
 *
 * Any active member of the community; what comes back is only what the caller
 * may hear, which for most people is an empty list. Not a member: 404.
 * The audience rule is applied here, not in the query, so the newest voicemails
 * are scanned in chunks (up to 1000) until the page is full.
 */
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { adminUserIds } from "#core/server/utils/notification-events";
import { fullName } from "#core/shared/members/display-name";
import { canHearVoicemail, type AudienceContext } from "#core/shared/phone/audience";
import {
  CALLS_PAGE_SIZE,
  CALL_FIELDS,
  boardSpec,
  buildAudienceContext,
  readBoard,
  readMembers,
  orgToday,
  orgZoneSpec,
  pageOf,
  phoneOrgId,
  readCall,
  requirePhoneMember,
  toPhoneCall,
} from "#core/server/utils/phone-state";

const CHUNK = 200;
const SCAN_LIMIT = 1000;

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = await phoneOrgId(query);
  const page = pageOf(query.page);
  const { userId, rows } = await requirePhoneMember(event, orgId, { org: orgZoneSpec(orgId) });
  const today = orgToday(rows.org[0]);

  const [boardRows, admins] = await Promise.all([readItemsBatch({ board: boardSpec(orgId) }), adminUserIds(orgId)]);
  const board = readBoard(boardRows.board ?? []);
  const members = new Map(board.members);
  const asked = new Set<string>();
  const build = () => buildAudienceContext({ adminUserIds: admins, board: board.board, members, today, routedMemberIds: asked });

  const want = page * CALLS_PAGE_SIZE + 1;
  const mine: Array<{ call: ReturnType<typeof readCall>; ctx: AudienceContext }> = [];
  for (let offset = 0; offset < SCAN_LIMIT && mine.length < want; offset += CHUNK) {
    const batch = await readItemsBatch({
      calls: {
        collection: "phone_calls",
        filter: { _and: [{ organization: { _eq: orgId } }, { outcome: { _eq: "voicemail" } }] },
        fields: [...CALL_FIELDS],
        sort: ["-date_created"],
        limit: CHUNK,
        offset,
      },
    });
    const chunk = (batch.calls ?? []).map(readCall);
    const missing = chunk.map((c) => c.routed_member).filter((m): m is string => !!m && !members.has(m) && !asked.has(m));
    for (const m of missing) asked.add(m);
    for (const [id, m] of await readMembers(orgId, missing)) members.set(id, m);
    const ctx = build();
    for (const c of chunk) if (canHearVoicemail(c, ctx, userId)) mine.push({ call: c, ctx });
    if (chunk.length < CHUNK) break;
  }
  const names = new Map<string, string>();
  for (const m of members.values()) {
    const n = fullName(m);
    if (m.user && n) names.set(String(m.user), n);
  }
  const ctx = build();
  const start = (page - 1) * CALLS_PAGE_SIZE;
  return {
    calls: mine.slice(start, start + CALLS_PAGE_SIZE).map(({ call }) => toPhoneCall(call, ctx, names, userId)),
    more: mine.length > start + CALLS_PAGE_SIZE,
  };
});
