/**
 * Reading a poll and counting its JSON options — what the presentation poll
 * slide still uses. Closing and reopening no longer come here: they run
 * `closeDecision` / `readDecisionForClose` (decision-close.ts), which tally
 * option rows and ballots by weight, so the close and the reopen of one poll
 * count the same way.
 *
 * **Only counts leave this file.** The vote rows carry `user` and are read with
 * the admin token, so the aggregation happens here, before anything reaches an
 * entry builder — the builders have no shape that could accept a voter, and
 * that is only a guarantee if nobody hands them the rows.
 */

import { readItems } from "@directus/sdk";
import type { PollOptionTally, PollTally } from "#core/shared/ledger/entries";

export interface PollRow {
  readonly id: string;
  readonly title: string;
  readonly status: string | null;
  readonly options: any[];
  readonly allow_multiple: boolean | null;
  readonly closes_at: string | null;
}

/** One poll of THIS community, or null. Never throws on a foreign id — it misses. */
export async function readOrgPoll(orgId: string, pollId: string): Promise<PollRow | null> {
  const rows = (await getTypedDirectus().request(
    readItems("hoa_polls", {
      filter: { id: { _eq: pollId }, organization: { _eq: orgId } },
      fields: ["id", "title", "status", "options", "allow_multiple", "closes_at"] as any,
      limit: 1,
    })
  )) as any[];
  const poll = rows?.[0];
  if (!poll) return null;
  return {
    id: String(poll.id),
    title: poll.title ?? "",
    status: poll.status ?? null,
    options: Array.isArray(poll.options) ? poll.options : [],
    allow_multiple: poll.allow_multiple === true,
    closes_at: poll.closes_at ?? null,
  };
}

/**
 * The same count over vote rows already read (option_id and user), for a route
 * that reads them in its own batch. Pure. The rows never leave: only counts do.
 */
export function tallyVotes(poll: Pick<PollRow, "options">, votes: readonly any[]): PollTally {
  const counts = new Map<string, number>();
  const voters = new Set<string>();
  for (const v of votes) {
    const optionId = String(v?.option_id ?? "");
    if (optionId) counts.set(optionId, (counts.get(optionId) ?? 0) + 1);
    const who = typeof v?.user === "string" ? v.user : v?.user?.id;
    if (who) voters.add(String(who));
  }

  const results: PollOptionTally[] = poll.options.map((o: any, i: number) => {
    const optionId = String(o?.id ?? i);
    return { optionId, label: String(o?.label ?? optionId), count: counts.get(optionId) ?? 0 };
  });

  return { results, votesCast: votes.length, voters: voters.size };
}
