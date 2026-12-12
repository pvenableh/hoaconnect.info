/**
 * GET /api/org/money/my-balance?orgId=&payer= → `{ balance }`, the caller's
 * three balance lines (docs/spec-payments-owner.md §5A.2). A representative
 * passes `payer` as on `my-account` and gets only the managed unit's. A read, so
 * it answers while QuickBooks leads.
 */
import { readOwnerBalance } from "#core/server/utils/owner-balance";

export default defineEventHandler(async (event) => {
  await requireAuthenticatedUser(event);
  const q = getQuery(event);
  const orgId = String(q.orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const { memberId } = (await requireMembership(event, orgId)) as { memberId?: string | null };
  await requireModule(event, orgId, "payments");
  if (!memberId) throw createError({ statusCode: 403, message: "Members of this community only." });

  return {
    balance: await readOwnerBalance({ orgId, memberId: String(memberId), payer: queryId(q.payer, "payer"), today: todayDay(), now: new Date().toISOString() }),
  };
});
