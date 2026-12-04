/**
 * Reading one poll of a community — what adding a presentation poll slide
 * checks. Counting lives in the shared decision result (`decisionResult`,
 * core/shared/decisions/view.ts): closing, reopening and the poll live slide
 * all count option rows that way, a ballot by unit weight.
 */

import { readItems } from "@directus/sdk";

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
