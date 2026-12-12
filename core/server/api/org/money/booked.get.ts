/**
 * GET /api/org/money/booked?orgId=&intent=pi_… → `{ transactionId, status }`:
 * whether the webhook has booked the caller's payment yet (2.6). The pay sheet
 * asks this after Stripe confirms, so the page reads its bills once, when the
 * booking is done, and the done step can link the receipt.
 *
 * Booked means the payment's row exists and, once succeeded, its allocations
 * cover what it paid toward charges (the webhook writes the row first, then the
 * split). A bank payment still clearing is booked as `pending`. Only the
 * caller's own payments (billed to them, or paid by them for an owner); any
 * other answers as not booked.
 */
import { cents } from "#core/shared/money/charge-corrections";

const NOT_YET = { transactionId: null, status: null } as const;
const idOf = (v: unknown): string | null =>
  v == null ? null : typeof v === "object" ? ((v as { id?: unknown }).id == null ? null : String((v as { id: unknown }).id)) : String(v) || null;

export default defineEventHandler(async (event) => {
  await requireAuthenticatedUser(event);
  const q = getQuery(event);
  const orgId = String(q.orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const intent = String(q.intent || "");
  if (!/^pi_[A-Za-z0-9]{8,64}$/.test(intent)) throw createError({ statusCode: 400, message: "intent is required" });
  const { memberId } = (await requireMembership(event, orgId)) as { memberId?: string | null };
  await requireModule(event, orgId, "payments");
  if (!memberId) throw createError({ statusCode: 403, message: "Members of this community only." });

  const org = { organization: { _eq: orgId } };
  const { tx, allocations } = await readItemsBatch({
    tx: {
      collection: "payment_transactions",
      filter: { ...org, stripe_payment_intent_id: { _eq: intent } },
      fields: ["id", "status", "member", "amount", "convenience_fee", "metadata"],
      limit: 1,
    },
    allocations: {
      collection: "payment_allocations",
      filter: { ...org, transaction: { stripe_payment_intent_id: { _eq: intent } }, kind: { _in: ["payment", "credit"] } },
      fields: ["amount"],
      limit: -1,
    },
  });
  const row = ((tx ?? []) as any[])[0];
  if (!row) return NOT_YET;
  const md = (row.metadata && typeof row.metadata === "object" ? row.metadata : {}) as Record<string, unknown>;
  const caller = String(memberId);
  if (idOf(row.member) !== caller && md.paid_by_member_id !== caller) return NOT_YET;

  const status = String(row.status ?? "");
  if (status === "pending") return { transactionId: String(row.id), status };
  if (status !== "succeeded") return { transactionId: null, status };
  const split = ((allocations ?? []) as any[]).reduce((s, a) => s + Math.max(0, cents(a.amount)), 0);
  const owed = cents(row.amount) - Math.max(0, cents(row.convenience_fee));
  return split >= owed ? { transactionId: String(row.id), status } : NOT_YET;
});
