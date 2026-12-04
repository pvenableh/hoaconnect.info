/**
 * GET /api/org/polls?slug=…|orgId=…&statuses=open,closed
 *
 * The community's polls, for whoever is asking.
 *
 * Polls were read straight from Directus by the browser, which serves the
 * people the Directus policies name — members and admins — and silently
 * excludes the one party an admin might want to include: a property manager.
 * Their role policy has no `hoa_polls` at all, and adding it there would be the
 * wrong shape of answer, because a role permission is identical for every
 * community that manager works for and no admin can turn it off.
 *
 * So the decision moves here, next to the per-manager `feedback` grant. A
 * manager sees this community's polls when THIS community's admin has said so,
 * and stops the moment that switch goes off.
 *
 * The route also answers "may I run these?" rather than leaving the page to
 * infer it from roles — the same reason `/api/org/ledger` returns a `viewer`.
 * A page that computes its own permissions is a page that eventually disagrees
 * with the route enforcing them.
 */

import { visibleStatusesFor } from "#core/shared/polls/access";
import { decisionView, type DecisionItem } from "#core/shared/decisions/view";
import { pollListRowsFor, pollListSpecs, type PollListKey } from "#core/server/utils/poll-reads";
import { decisionCaller, decisionListSpecs, rowsForDecision, viewerFromPollAccess, type DecisionListKey } from "#core/server/utils/decision-reads";
import { readItemsBatchRest, type BatchSpec } from "#core/server/utils/directus-graphql";

type ListKey = PollListKey | DecisionListKey;

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const userId = String((session.user as any)?.id ?? "");
  const query = getQuery(event);

  const statuses = String(query.statuses || "open,closed")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  // Takes a slug OR an id. The page lives under `/{slug}/polls` and the
  // client's SELECTED org resets to the user's first membership on a hard
  // navigation — resolving from the URL means a bookmarked page shows the
  // community it names rather than a different one, emptily.
  //
  // The polls ride with the caller's access snapshot: one request
  // (poll-reads.ts), the slug lookup included when the page names its
  // community by slug (batchWithAccessSnapshotBySlug). The access answer
  // below decides which rows, if any, go back. A failed batch (a malformed
  // id, say) leaves the snapshot unread, and the route reads as it always
  // did, failing the same way; a slug two communities share is resolved as
  // before.
  let orgId = String(query.orgId ?? "").trim();
  let batched: Partial<Record<ListKey, any[]>> | null = null;
  const slug = String(query.slug ?? "").trim();
  if (!orgId && slug) {
    const bySlug = await batchWithAccessSnapshotBySlug(
      event,
      slug,
      (org) => ({ ...pollListSpecs("", statuses, org), ...decisionListSpecs(userId, statuses, org) }) as Record<ListKey, BatchSpec>
    );
    if (bySlug) {
      orgId = bySlug.orgId;
      batched = bySlug.rows;
      if (!orgId) throw createError({ statusCode: 400, statusMessage: "orgId or slug is required" });
    }
  }
  if (!orgId) orgId = await resolveOrgId({ orgId: query.orgId, slug: query.slug });
  if (!orgId) {
    throw createError({ statusCode: 400, statusMessage: "orgId or slug is required" });
  }

  const listSpecs = () =>
    ({ ...pollListSpecs(orgId, statuses), ...decisionListSpecs(userId, statuses, { _eq: orgId }) }) as Record<ListKey, BatchSpec>;
  batched ??= await batchWithAccessSnapshot(event, orgId, listSpecs()).catch(() => null);

  const access = await requirePollAccess(event, orgId);

  const visibleStatuses = visibleStatusesFor(access, statuses);
  if (!visibleStatuses.length) {
    return { polls: [], viewer: viewerOf(access) };
  }

  // A failed batch reads the same specs one by one, after the gate.
  const read = batched ?? (await readItemsBatchRest(listSpecs()));
  const rows = pollListRowsFor(read, statuses, visibleStatuses);

  // Each decision as this caller may see it: an audience that does not reach
  // a member leaves it out, and results only as visibility allows.
  const viewer = viewerFromPollAccess(access, read.dec_me);
  const caller = decisionCaller(viewer, userId || null, read.dec_me);
  const polls = rows
    .map((poll) => decisionView(rowsForDecision(poll, read), caller))
    .filter((d): d is DecisionItem => d !== null);

  return { polls, viewer: viewerOf(access) };
});

function viewerOf(access: import("#core/shared/polls/access").PollAccess) {
  return {
    canManage: access.canManage,
    canVote: access.canVote,
    /** True only for a manager reading on a grant — the page says so out loud. */
    viaGrant: access.viaGrant,
  };
}
