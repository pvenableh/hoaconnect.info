/**
 * GET /api/org/bank/learner-ai?orgId — the community's choice for the assistant's
 * look at new payees (docs/spec-bank-learner.md §8): `{ setting, cap }`.
 * The board and admins read it (the queue shows its button on `ask`); the
 * bank feed gate applies. Unset reads as off and the default cap.
 */
import { readItems } from "@directus/sdk";
import { learnerAiCap, learnerAiSetting } from "#core/shared/bank/payee-classify";
import { bankGate, bankOrgId } from "#core/server/utils/bank";

export default defineEventHandler(async (event) => {
  const orgId = await bankOrgId(event, getQuery(event).orgId);
  await bankGate(event, orgId, "canMatch", "Reading the payee assistant's setting");
  const [org] = ((await getTypedDirectus().request(
    readItems("hoa_organizations" as never, { filter: { id: { _eq: orgId } } as never, fields: ["bank_learner_ai", "bank_learner_ai_cap"] as never, limit: 1 }),
  )) ?? []) as any[];
  return { setting: learnerAiSetting(org?.bank_learner_ai), cap: learnerAiCap(org?.bank_learner_ai_cap) };
});
