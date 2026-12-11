/**
 * Writing votes (docs/spec-decisions.md, "Routes": `POST/DELETE /:id/vote`).
 * The routes decide who may vote with the pure rules in
 * core/shared/decisions/access.ts; this file only writes, with the app token.
 *
 * **Ids are deterministic** (decision-ids.ts): a ballot row is (poll, unit), a
 * poll row (poll, member[, option]). Two owners voting for one unit at the same
 * moment collide on the primary key: the first creates the row and the second
 * becomes a change. No composite index is needed.
 *
 * **The `user` stamp.** `hoa_poll_votes.user` is `special: user-created`, so a
 * create with the app token is stamped with the TOKEN's user, whatever the
 * payload says. A ballot row must carry no user (it is the unit's vote) and a
 * poll row must carry the voter's, so each create is followed by a second write
 * that sets it. If that write fails the row is removed: a vote stamped with the
 * wrong person is worse than none.
 *
 * Every cast, change or withdrawal appends a `hoa_poll_vote_log` row.
 */
import { createItem, deleteItems, readItems, updateItem } from "@directus/sdk";
import type { VoteLogAction } from "#core/shared/decisions/records";
import type { VoteRowIn } from "#core/shared/decisions/view";
import { isCurrentVoterLink, VOTE_REFUSAL_TEXT, type VoteRefusal } from "#core/shared/decisions/access";
import { ballotVoteId, pollVoteId } from "./decision-ids";

const isDuplicate = (e: any): boolean =>
  Array.isArray(e?.errors) && e.errors.some((x: any) => x?.extensions?.code === "RECORD_NOT_UNIQUE");

/** Create a vote row and set its `user` in a second write; "exists" when the id was already taken. */
async function createVoteRow(row: Record<string, unknown>, user: string | null): Promise<"created" | "exists"> {
  const directus = getTypedDirectus();
  try {
    await directus.request(createItem("hoa_poll_votes", row as any));
  } catch (e) {
    if (isDuplicate(e)) return "exists";
    throw e;
  }
  try {
    await directus.request(updateItem("hoa_poll_votes", String(row.id), { user } as any));
  } catch (e) {
    await directus.request(deleteItems("hoa_poll_votes", [String(row.id)])).catch(() => {});
    throw e;
  }
  return "created";
}

export interface BallotWrite {
  readonly orgId: string;
  readonly pollId: string;
  readonly unitId: string;
  readonly optionId: string;
  readonly memberId: string;
  /** The unit's row as read, if any. */
  readonly existing: VoteRowIn | null;
  /** Owns the unit. A representative does not, and never replaces a vote another person set. */
  readonly isOwner: boolean;
  readonly now: Date;
}

/**
 * Set a unit's vote. `cast` when this created the row, `changed` when it
 * updated one (a co-owner's, or one created a moment ago by a co-owner racing
 * this request), null when the unit already had this choice.
 */
export async function writeBallotVote(w: BallotWrite): Promise<{ action: Exclude<VoteLogAction, "withdrawn"> | null; previous: string | null; row: VoteRowIn }> {
  const id = ballotVoteId(w.pollId, w.unitId);
  const at = w.now.toISOString();
  const row: VoteRowIn = { id, poll: w.pollId, organization: w.orgId, unit: w.unitId, option_id: w.optionId, cast_by: w.memberId, user: null, date_created: w.existing?.date_created ?? at, date_updated: at };
  const update = () =>
    getTypedDirectus().request(updateItem("hoa_poll_votes", id, { option_id: w.optionId, cast_by: w.memberId, date_updated: at } as any));

  if (w.existing) {
    if (w.existing.option_id === w.optionId) return { action: null, previous: w.existing.option_id, row: w.existing };
    await update();
    return { action: "changed", previous: w.existing.option_id, row };
  }
  const made = await createVoteRow(
    { id, poll: w.pollId, organization: w.orgId, unit: w.unitId, option_id: w.optionId, cast_by: w.memberId },
    null
  );
  if (made === "exists") {
    // Someone set it while this request was on its way. An owner's change
    // stands as the latest; a representative's would overrule them.
    if (!w.isOwner) throw refused("set_by_other");
    await update();
    return { action: "changed", previous: null, row };
  }
  return { action: "cast", previous: null, row };
}

export interface PollWrite {
  readonly orgId: string;
  readonly pollId: string;
  readonly memberId: string;
  readonly userId: string;
  readonly allowMultiple: boolean;
  /** The caller's rows as read (any id: rows written from the browser before have random ones). */
  readonly mine: readonly VoteRowIn[];
  /** The full choice after this vote; empty withdraws. */
  readonly optionIds: readonly string[];
  readonly now: Date;
}

/**
 * Make the caller's rows on a poll say `optionIds`, and return them. Rows that
 * already say an option are kept; the rest are created or removed.
 */
export async function writePollVote(w: PollWrite): Promise<{ changed: boolean; rows: VoteRowIn[] }> {
  const directus = getTypedDirectus();
  const at = w.now.toISOString();
  const want = [...new Set(w.optionIds)];
  const base = { poll: w.pollId, organization: w.orgId, cast_by: w.memberId };
  const keep: VoteRowIn[] = [];
  const drop: string[] = [];
  let changed = false;

  if (!w.allowMultiple && want.length === 1) {
    // One row, (poll, member), updated in place; a row from before (random id) is replaced by it.
    const id = pollVoteId(w.pollId, w.memberId);
    const own = w.mine.find((v) => v.id === id);
    for (const v of w.mine) if (v.id !== id) drop.push(v.id);
    if (own) {
      if (own.option_id !== want[0]) {
        await directus.request(updateItem("hoa_poll_votes", id, { option_id: want[0], cast_by: w.memberId, date_updated: at } as any));
        changed = true;
      }
      keep.push({ ...own, option_id: want[0]!, date_updated: own.option_id !== want[0] ? at : own.date_updated });
    } else {
      const made = await createVoteRow({ id, ...base, option_id: want[0] }, w.userId);
      if (made === "exists") {
        await directus.request(updateItem("hoa_poll_votes", id, { option_id: want[0], cast_by: w.memberId, date_updated: at } as any));
      }
      keep.push({ id, ...base, user: w.userId, option_id: want[0]!, date_created: at, date_updated: at });
      changed = true;
    }
  } else {
    for (const v of w.mine) {
      if (want.includes(v.option_id) && !keep.some((k) => k.option_id === v.option_id)) keep.push(v);
      else drop.push(v.id);
    }
    for (const key of want) {
      if (keep.some((k) => k.option_id === key)) continue;
      const id = pollVoteId(w.pollId, w.memberId, key);
      await createVoteRow({ id, ...base, option_id: key }, w.userId);
      keep.push({ id, ...base, user: w.userId, option_id: key, date_created: at, date_updated: at });
      changed = true;
    }
  }

  if (drop.length) {
    await directus.request(deleteItems("hoa_poll_votes", drop));
    changed = true;
  }
  return { changed, rows: keep };
}

/** Append one row to the vote log. Never throws: the vote stands without it, and the failure is logged. */
export async function appendVoteLog(row: {
  orgId: string;
  pollId: string;
  unitId: string | null;
  memberId: string;
  action: VoteLogAction;
  optionIds: readonly string[];
  at: Date;
}): Promise<{ poll: string; unit: string | null; member: string; action: VoteLogAction; option_ids: string[]; at: string } | null> {
  const out = { poll: row.pollId, unit: row.unitId, member: row.memberId, action: row.action, option_ids: [...row.optionIds], at: row.at.toISOString() };
  try {
    await getTypedDirectus().request(createItem("hoa_poll_vote_log", { ...out, organization: row.orgId } as any));
    return out;
  } catch (e: any) {
    console.error("[decisions/vote] log write failed:", e?.errors?.[0]?.message ?? e?.message ?? e);
    return null;
  }
}

/** The login ids of everyone else who shares a unit's vote: its current owners, and a representative who may vote; active here. */
export async function coOwnerUserIds(orgId: string, unitId: string, exceptUserId: string | null, now: Date): Promise<string[]> {
  const links = (await getTypedDirectus().request(
    readItems("hoa_member_units", {
      filter: {
        unit_id: { _eq: unitId },
        member_type: { _in: ["owner", "representative"] },
        member_id: { organization: { _eq: orgId }, status: { _eq: "active" } },
      },
      fields: ["member_type", "can_vote", "end_date", "member_id.user"] as any,
      limit: -1,
    } as any)
  )) as any[];
  const users = (links ?? [])
    .filter((l) => isCurrentVoterLink(l, now))
    .map((l) => (typeof l?.member_id?.user === "object" ? l.member_id.user?.id : l?.member_id?.user))
    .filter((u): u is string => typeof u === "string" && !!u && u !== exceptUserId);
  return [...new Set(users)];
}

/**
 * Tell the others who share a unit's vote that one of them cast or changed its vote
 * ("Jane changed your unit's vote on the elevator interiors to Option 1").
 * Never throws.
 */
export async function notifyCoOwners(input: {
  orgId: string;
  pollId: string;
  pollTitle: string;
  unitId: string;
  unitNumber: string | null;
  optionLabel: string;
  action: "cast" | "changed";
  actorName: string;
  actorUserId: string | null;
  now: Date;
}): Promise<number> {
  try {
    const recipients = await coOwnerUserIds(input.orgId, input.unitId, input.actorUserId, input.now);
    if (!recipients.length) return 0;
    const verb = input.action === "cast" ? "cast" : "changed";
    const unit = input.unitNumber ? `Unit ${input.unitNumber}` : "your unit";
    const res = await notifyUsers({
      organizationId: input.orgId,
      recipientUserIds: recipients,
      excludeUserId: input.actorUserId,
      category: "announcement",
      subject: `${input.actorName} ${verb} your unit's vote on ${input.pollTitle} to ${input.optionLabel}`,
      message: `Any current owner of ${unit} may change it until voting closes.`,
      collection: "hoa_polls",
      item: input.pollId,
      path: `/polls/${input.pollId}`,
    });
    return res.bell;
  } catch (e: any) {
    console.error("[decisions/vote] co-owner notification failed:", e?.message ?? e);
    return 0;
  }
}

const REFUSAL_STATUS: Record<VoteRefusal, number> = {
  wrong_kind: 400,
  choose_unit: 400,
  not_open: 409,
  past_deadline: 409,
  inactive: 403,
  not_in_audience: 403,
  not_owner: 403,
  not_authorized: 403,
  set_by_other: 403,
  not_eligible: 403,
};

/** A vote refusal as an HTTP error, in the member-facing words. */
export function refused(reason: VoteRefusal) {
  return createError({ statusCode: REFUSAL_STATUS[reason], statusMessage: VOTE_REFUSAL_TEXT[reason], data: { reason } });
}
