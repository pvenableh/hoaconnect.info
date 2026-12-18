/**
 * POST /api/org/bank/transactions/classify-payees `{ orgId }` — "Ask about
 * these payees" (docs/spec-bank-learner.md §8). The assistant looks at the
 * money-out payee keys no person, pack or earlier look has answered, at most
 * 25 a call, and its answers are kept as `payee_memory.assistant`:
 * suggestions in the queue, never strong, never counted until a person
 * confirms a row with one. Only payee keys are sent; no amount, date,
 * account, owner, unit, deposit or person-rail payee, nor any key a home's
 * payment name holds (`classifyPayload`).
 *
 * Who: the board and admins (`canMatch`), then the bank feed (bankGate),
 * then the assistant (`requireAiAccess`), then the community's setting
 * (`bank_learner_ai` ask or auto), its AI credits and the monthly cap
 * (`bank_learner_ai_cap`). Answers `{ asked, answered, credits, more }`.
 */
import { bankGate, bankOrgId } from "#core/server/utils/bank";
import { classifyPayees } from "#core/server/utils/payee-classify";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = await bankOrgId(event, raw?.orgId);
  const viewer = await bankGate(event, orgId, "canMatch", "Asking about payees");
  await requireAiAccess(event, "assistant", orgId, { spends: true });
  // allow-ai-activity: classifyPayees records one line of AI history per call (counts, never the payees).
  const out = await classifyPayees({ orgId, mode: "ask", event, userId: viewer.userId });
  return { asked: out.asked, answered: out.answered, credits: out.credits, more: out.more };
});
