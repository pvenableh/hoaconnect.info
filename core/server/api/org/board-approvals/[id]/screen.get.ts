/**
 * GET /api/org/board-approvals/:id/screen?orgId|slug[&image=0] — a board motion
 * as the meeting room shows it (docs/spec-decision-track.md, slice 2, "In the
 * meeting"): the motion, the option's image and cost, and how many seats have
 * voted. While the vote is open only the count leaves, never who voted or how
 * (the room's screen is seen by everyone at the table); the caller gets their
 * own vote back, and the buttons when they hold a seat. Once passed or failed,
 * the result sentence and the roll call by name (`motionScreenOf`).
 *
 * Whoever may see board approvals. One read for the approval, the seats and
 * the votes; one more for the option's first image, which the room asks for
 * once and leaves out (`image=0`) on the reads that follow while it is open.
 */
import { loadVoteApproval, isVotable } from "#core/server/utils/board-approval-view";
import { approvalOut } from "#core/server/utils/board-approvals";
import { approvalOrgId } from "#core/server/utils/board-approval-reads";
import { seatOfUser, seatsOfRecord } from "#core/server/utils/board-approval-votes";
import { motionScreenOf, type MotionScreen } from "#core/shared/track/motion-screen";

const idOf = (v: any): string | null => (v == null ? null : typeof v === "object" ? (v.id != null ? String(v.id) : null) : String(v));

export default defineEventHandler(async (event): Promise<MotionScreen> => {
  const query = getQuery(event);
  const orgId = await approvalOrgId({ orgId: query.orgId, slug: query.slug });
  const { approval: row, seats, votes, userId } = await loadVoteApproval(event, orgId);
  const approval = approvalOut(row)!;
  const recordSeats = seatsOfRecord(approval, seats, votes);
  const mine = seatOfUser(seats, userId);

  let image: string | null = null;
  const pollId = idOf(row.decision);
  const optionKey = row.option_id != null ? String(row.option_id) : "";
  if (query.image !== "0" && pollId && optionKey) {
    const read = await readItemsBatch({
      image: {
        collection: "hoa_poll_options_images",
        filter: { hoa_poll_options_id: { poll: { _eq: pollId }, organization: { _eq: orgId }, key: { _eq: optionKey } } },
        fields: ["id", "sort", "directus_files_id.id"],
        sort: ["sort"],
        limit: 1,
      },
    }).catch(() => ({ image: [] as any[] }));
    const fileId = idOf(read.image?.[0]?.directus_files_id);
    image = fileId ? `/api/directus/assets/${fileId}` : null;
  }

  return motionScreenOf({ approval, seats: recordSeats, votes, open: isVotable(approval), mine: mine?.memberId ?? null, image });
});
