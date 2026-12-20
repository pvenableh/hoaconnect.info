/**
 * GET /api/org/board-approvals/meetings?orgId|slug — the meetings a motion can
 * be put on (docs/spec-decision-track.md, slice 2, "Add to a meeting"): board
 * and special meetings that are scheduled or under way, soonest first.
 * `next` is the soonest board meeting; `others` is every other one. A board
 * seat, an admin, or whoever runs decisions or meetings.
 */
import { approvalOrgId, readApprovalsAs } from "#core/server/utils/board-approval-reads";
import { BOARD_MEETING_TYPES, MEETING_VOTE_FIELDS, OPEN_MEETING_STATUSES } from "#core/server/utils/board-approval-view";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = await approvalOrgId({ orgId: query.orgId, slug: query.slug });
  const { viewer, rows } = await readApprovalsAs(event, orgId, {
    meetings: {
      collection: "hoa_meetings",
      filter: { organization: { _eq: orgId }, type: { _in: [...BOARD_MEETING_TYPES] }, status: { _in: [...OPEN_MEETING_STATUSES] } },
      fields: [...MEETING_VOTE_FIELDS],
      sort: ["meeting_date"],
      limit: 50,
    },
  });
  if (!viewer.decides && !viewer.meetings) throw createError({ statusCode: 403, statusMessage: "Only the board or whoever runs meetings chooses a meeting." });
  const list = (rows.meetings ?? []).map((m: any) => ({ id: String(m.id), title: String(m.title ?? ""), date: m.meeting_date ?? null, type: String(m.type), status: String(m.status), quorum: m.quorum ?? null }));
  // Undated meetings last; dated ones are already in order.
  list.sort((a, b) => (a.date && b.date ? a.date.localeCompare(b.date) : a.date ? -1 : b.date ? 1 : 0));
  const next = list.find((m) => m.type === "board") ?? null;
  return { next, others: list.filter((m) => m.id !== next?.id) };
});
