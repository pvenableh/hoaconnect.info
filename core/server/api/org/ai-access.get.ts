/**
 * GET /api/org/ai-access?orgId= — who may use the assistant here: the policy,
 * the head count per group, the member overrides with names, and each person
 * as the resolver sees them (the screen recomputes "reaches N" from those).
 * With `&member=`, one person of this community instead: 404 for anyone else's.
 *
 * Admin or billing account owner. One batched read (docs/plan-ai-access.md P3).
 */
import { normalizePolicy } from "#core/shared/ai/access";
import { groupCounts } from "#core/shared/ai/people";
import { aiOrgView, aiPeopleFrom, aiPeopleSpecs, readAsAiAdmin } from "#core/server/utils/ai-access-admin";
import { walletSpec, walletSummaryOf } from "#core/server/utils/ai-wallet";
import { requireOrgId } from "#core/server/utils/area-reads";
import { featureOrgFor } from "#core/server/utils/features";

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = requireOrgId(query.orgId);
  const member = String(query.member ?? "").trim();

  // The community's wallet rides along, for the line beside the per-person limit.
  const rows = await readAsAiAdmin(event, orgId, { ...aiPeopleSpecs(orgId, member || undefined), ai_wallet: walletSpec(orgId) });
  // The community row came with the gate's batch: no second read.
  const org = await featureOrgFor(event, orgId);
  const policy = normalizePolicy(org.ai_access);
  const people = aiPeopleFrom(orgId, rows);

  if (member) {
    if (!people[0]) throw createError({ statusCode: 404, message: "No such member in this community." });
    return { org: aiOrgView(org), policy, person: people[0] };
  }
  return {
    org: aiOrgView(org),
    policy,
    improveOptIn: org.ai_improve_opt_in !== false,
    counts: groupCounts(people),
    overrides: people.filter((p) => Object.keys(p.override).length).map((p) => ({ id: p.id, name: p.name, override: p.override })),
    people,
    walletCredits: rows.ai_wallet?.[0] ? walletSummaryOf(rows.ai_wallet[0]).balanceCredits : null,
  };
});
