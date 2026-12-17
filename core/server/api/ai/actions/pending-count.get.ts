// GET /api/ai/actions/pending-count — how many proposals await approval, for the
// account menu and the Summon mark. Org-scoped, comms-gated, fails soft to 0.
//
// Optional `entityType` + `entityId` (one record) or `route` (the page's path)
// count within that record or area instead of the whole community
// (docs/plan-ai-companion.md §3.5). The scope only narrows the count: the
// community, the status and the caller's standing are checked the same way, and
// a caller without the review queue is refused before any count is used.
// A scope that is not valid is a 400, not a guess.

import { aggregate } from "@directus/sdk";
import { pendingCountSpec } from "#core/server/utils/ai-action-reads";
import { parseWaitingScope, waitingScopeFilter } from "#core/shared/ai/waiting";

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const q = getQuery(event);
  const orgId = String(q.orgId || "").trim();
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const scope = parseWaitingScope({ entityType: q.entityType, entityId: q.entityId, route: q.route });
  if (!scope) throw createError({ statusCode: 400, message: "That page or record isn't valid" });

  // An area no proposal belongs to has nothing to read: the gates still answer first.
  if (scope.kind === "none") {
    await requireOrgComposeAccess(event, orgId);
    await requireAiAccess(event, "notices", orgId);
    return { count: 0 };
  }

  // The count and the caller's standing as ONE request (ai-action-reads.ts);
  // the gate then answers from the cached standing and refuses before the
  // count is used. A failed batch counts on its own below, as before.
  const batched = await batchWithAccessSnapshot(event, orgId, { pc_count: pendingCountSpec(orgId, scope) }).catch(() => null);
  await requireOrgComposeAccess(event, orgId);
  await requireAiAccess(event, "notices", orgId);

  if (batched) return { count: Number(batched.pc_count[0]?.count ?? 0) };

  try {
    const res = (await getTypedDirectus().request(
      aggregate("ai_actions", {
        aggregate: { count: "*" },
        query: {
          filter: { organization: { _eq: orgId }, status: { _eq: "pending" }, ...waitingScopeFilter(scope) },
        },
      })
    )) as { count: number }[];
    return { count: Number(res?.[0]?.count ?? 0) };
  } catch {
    return { count: 0 };
  }
});
