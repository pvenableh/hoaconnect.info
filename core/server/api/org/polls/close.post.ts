/**
 * POST /api/org/polls/close
 *
 * Close a decision by hand — and record what the community decided.
 *
 * The work is `closeDecision` (core/server/utils/decision-close.ts), the one
 * close path the auto-close at the deadline runs too: it reads the tally once,
 * at the moment of closing, decides the outcome (by weight from the frozen
 * eligibility list on a ballot), writes `ballot_closed` or `poll_closed` into
 * the append-only record, and announces the result through the reminder
 * engine. Only counts reach the ledger; the entry builders have no shape that
 * could accept a voter.
 *
 * Who may close it is `requirePollManage`: the community's admins, its board,
 * or a manager or helper holding this community's `feedback` grant — the same
 * guard as create and reopen, so the page and the route cannot drift apart.
 *
 * Closing a decision that is not open is a no-op: no write, no row.
 */

import { ledgerActorFor } from "#core/server/utils/member-names";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const body = await readBody(event);

  const orgId = await resolveOrgId({ orgId: body?.orgId, slug: body?.slug });
  const pollId = String(body?.pollId || "").trim();
  if (!orgId || !pollId) {
    throw createError({
      statusCode: 400,
      statusMessage: "pollId and one of orgId or slug are required",
    });
  }

  await requirePollManage(event, orgId);

  const actor = await ledgerActorFor(orgId, session.user as any);
  const result = await closeDecision(orgId, pollId, actor, { closedBy: "hand" });
  if (!result.found) {
    throw createError({ statusCode: 404, statusMessage: "No such decision in this community." });
  }

  return {
    closed: result.closed,
    recorded: result.recorded,
    recordError: result.recordError,
    summary: result.summary,
    outcome: result.outcome,
  };
});
