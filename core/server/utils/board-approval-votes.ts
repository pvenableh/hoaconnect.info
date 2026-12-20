/**
 * The named votes on a board approval (docs/spec-decision-track.md, slice 2):
 * the current seats, the votes cast, who may vote, and the view the routes
 * answer with. A vote row's id is a UUIDv5 of (approval, member), so a director
 * has one vote and two taps at once collide on the key.
 *
 * Only current seats vote and only current seats count (`boardOutcome`). A
 * manager or admin with no seat runs the vote and casts none.
 */
import { createItem, deleteItems, updateItem } from "@directus/sdk";
import type { ReadSpec } from "./directus-graphql";
import { uuidV5 } from "./decision-ids";
import { boardOutcome, type BoardOutcome, type BoardSeat, type NamedVote } from "#core/shared/track/board-rule";
import { isCurrentBoardTerm, todayUtc } from "#core/shared/roles/role-context";
import { BOARD_VOTES, type ApprovalMethod, type BoardVote } from "#core/shared/track/records";

export const VOTES = "hoa_board_approval_votes";

const idOf = (v: any): string | null => (v == null ? null : typeof v === "string" ? v : (v.id ?? null));

export const boardVoteId = (approvalId: string, memberId: string) => uuidV5(`approval-vote:${approvalId}:${memberId}`);

/** The community's board terms with the member and their login: seats are worked out from these. */
export function seatsSpec(orgId: string): ReadSpec {
  return {
    collection: "hoa_board_members",
    filter: { status: { _eq: "published" }, hoa_member: { organization: { _eq: orgId }, status: { _eq: "active" } } },
    fields: ["id", "title", "status", "term_start", "term_end", "sort", "hoa_member.id", "hoa_member.first_name", "hoa_member.last_name", "hoa_member.user"],
    limit: -1,
  };
}

/** Every vote cast on one approval. */
export function votesSpec(orgId: string, approvalId: string): ReadSpec {
  return { collection: VOTES, filter: { organization: { _eq: orgId }, approval: { _eq: approvalId } }, fields: ["id", "member.id", "member.first_name", "member.last_name", "vote", "date_updated"], limit: -1 };
}

export interface SeatRow extends BoardSeat {
  readonly userId: string | null;
  /** The day the seat's term began (YYYY-MM-DD), when the board recorded one. */
  readonly since?: string | null;
}

/** The current seats, one per person, in the order the board lists them. */
export function currentSeats(rows: readonly any[] | undefined, today = todayUtc()): SeatRow[] {
  const out: SeatRow[] = [];
  const sorted = [...(rows ?? [])].sort((a, b) => Number(a?.sort ?? 0) - Number(b?.sort ?? 0));
  for (const r of sorted) {
    if (!isCurrentBoardTerm(r, today)) continue;
    const m = r.hoa_member && typeof r.hoa_member === "object" ? r.hoa_member : null;
    const memberId = idOf(m);
    if (!memberId || out.some((s) => s.memberId === memberId)) continue;
    const name = `${m.first_name ?? ""} ${m.last_name ?? ""}`.trim() || "A board member";
    out.push({ memberId, name, office: r.title ?? null, userId: idOf(m.user), since: r.term_start ? String(r.term_start).slice(0, 10) : null });
  }
  return out;
}

/** A vote with the voter's name when the read carried it (a director who has since left the board still reads by name). */
export type CastVote = NamedVote & { readonly name?: string };

export function namedVotes(rows: readonly any[] | undefined): CastVote[] {
  const out: CastVote[] = [];
  for (const r of rows ?? []) {
    const memberId = idOf(r.member);
    if (!memberId || !(BOARD_VOTES as readonly string[]).includes(r.vote)) continue;
    const name = r.member && typeof r.member === "object" ? `${r.member.first_name ?? ""} ${r.member.last_name ?? ""}`.trim() : "";
    out.push({ memberId, vote: r.vote, ...(name ? { name } : {}) });
  }
  return out;
}

/** The outcome the rule gives for what is cast now. */
export function outcomeOf(method: string, seats: readonly SeatRow[], votes: readonly NamedVote[]): BoardOutcome {
  return boardOutcome({ method: method === "board_vote" ? "board_vote" : ("meeting_vote" as ApprovalMethod), seats, votes });
}

/** The caller's seat, by their login. */
export const seatOfUser = (seats: readonly SeatRow[], userId: string): SeatRow | null => seats.find((s) => s.userId && s.userId === userId) ?? null;

/**
 * What a read says about the vote: each seat and whether it has voted, the
 * votes by name, the rule's result as things stand, and the caller's own vote.
 * Before the vote closes everyone who may see the approval sees it named; the
 * board's own record is named by the vote's own decision.
 */
/**
 * The seats a vote's record names. While it is open, today's seats. Once
 * decided, the seats held when it was decided: today's seats whose term had
 * begun by then (a director who joined later was not "not voting"), and
 * whoever voted, even if their seat has since ended.
 */
export function seatsOfRecord(approval: { status?: string; decidedAt?: string | null }, seatsNow: readonly SeatRow[], votes: readonly CastVote[]): SeatRow[] {
  const decided = approval.status === "passed" || approval.status === "failed";
  if (!decided) return [...seatsNow];
  const day = approval.decidedAt ? String(approval.decidedAt).slice(0, 10) : null;
  const voted = new Set(votes.map((v) => v.memberId));
  const seats = seatsNow.filter((s) => voted.has(s.memberId) || !day || !s.since || s.since <= day);
  for (const v of votes) if (v.name && !seats.some((s) => s.memberId === v.memberId)) seats.push({ memberId: v.memberId, name: v.name, office: null, userId: null });
  return seats;
}

export function voteView(approval: { method: string; status?: string; decidedAt?: string | null }, seatsNow: readonly SeatRow[], votes: readonly CastVote[], userId: string) {
  const seats = seatsOfRecord(approval, seatsNow, votes);
  const byMember = new Map(votes.map((v) => [v.memberId, v.vote]));
  const mine = seatOfUser(seats, userId);
  const signOff = approval.method === "sign_off";
  const outcome = signOff ? null : outcomeOf(approval.method, seats, votes);
  return {
    seats: seats.map((s) => ({ memberId: s.memberId, name: s.name, office: s.office ?? null, voted: byMember.has(s.memberId) })),
    votes: seats.filter((s) => byMember.has(s.memberId)).map((s) => ({ memberId: s.memberId, name: s.name, office: s.office ?? null, vote: byMember.get(s.memberId)! })),
    myVote: mine ? (byMember.get(mine.memberId) ?? null) : null,
    isSeat: !!mine,
    standing: outcome ? { result: outcome.result, tally: outcome.tally, sentence: outcome.sentence, notVoting: outcome.notVoting } : null,
  };
}

/**
 * One director's vote, written in place: create the row, or change it when
 * their earlier vote already holds the id. Never a delete first, so a failed
 * write leaves the earlier vote standing rather than losing it.
 */
export async function putVote(orgId: string, approvalId: string, memberId: string, vote: BoardVote): Promise<void> {
  const directus = getTypedDirectus();
  const id = boardVoteId(approvalId, memberId);
  try {
    await directus.request((createItem as any)(VOTES, { id, approval: approvalId, organization: orgId, member: memberId, vote }));
  } catch (e: any) {
    if (e?.errors?.[0]?.extensions?.code !== "RECORD_NOT_UNIQUE") throw e;
    await directus.request((updateItem as any)(VOTES, id, { vote }));
  }
}

/**
 * Write these votes (one per seat; null takes a vote back). The ids are fixed,
 * so a director's earlier vote is changed in place (`putVote`); only the votes
 * taken back are deleted.
 */
export async function writeVotes(orgId: string, approvalId: string, entries: ReadonlyArray<{ memberId: string; vote: BoardVote | null }>): Promise<void> {
  for (const e of entries) if (e.vote) await putVote(orgId, approvalId, e.memberId, e.vote);
  const gone = entries.filter((e) => !e.vote).map((e) => boardVoteId(approvalId, e.memberId));
  if (gone.length) await getTypedDirectus().request((deleteItems as any)(VOTES, { filter: { id: { _in: gone }, organization: { _eq: orgId }, approval: { _eq: approvalId } } }));
}

/** Take every vote off an approval (a vote that was tabled starts fresh at the next meeting). */
export async function clearVotes(orgId: string, approvalId: string): Promise<void> {
  await getTypedDirectus().request((deleteItems as any)(VOTES, { filter: { organization: { _eq: orgId }, approval: { _eq: approvalId } } }));
}

/** Undo one director's vote that landed too late: back to what it was, or gone. */
export async function clearOneVote(orgId: string, approvalId: string, memberId: string, earlier: BoardVote | null): Promise<void> {
  await writeVotes(orgId, approvalId, [{ memberId, vote: earlier }]);
}
