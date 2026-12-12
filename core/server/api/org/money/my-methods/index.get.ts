/**
 * GET /api/org/money/my-methods?orgId= — the caller's own saved payment
 * methods in this community (docs/spec-payments-owner.md §3.5): `{ methods:
 * Array<{ id, type, last4, brand, isAutopay, lastUsedAt }> }`, the last used
 * first. Never another member's: a representative sees their own methods,
 * not the owner's (§1 rule 7). While QuickBooks leads no saved method is
 * offered (§1 rule 8): the list is empty.
 *
 * Guards: membership, then `requireModule('payments')`; one batched read with
 * the QuickBooks lead link inside it.
 */
import { readBatchWithLead } from "#core/server/utils/quickbooks";

export interface MyMethod {
  id: string;
  type: "card" | "us_bank_account";
  last4: string | null;
  brand: string | null;
  isAutopay: boolean;
  lastUsedAt: string | null;
}

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const { memberId } = (await requireMembership(event, orgId)) as { memberId?: string | null };
  await requireModule(event, orgId, "payments");
  if (!memberId) return { methods: [] as MyMethod[] };

  const { read, lead } = await readBatchWithLead(
    readItemsBatch,
    {
      methods: {
        collection: "payment_methods",
        filter: { organization: { _eq: orgId }, member: { _eq: memberId }, status: { _eq: "active" } },
        fields: ["id", "type", "last4", "brand", "is_autopay", "date_created", "date_updated"],
        limit: 50,
      },
    },
    orgId,
  );
  if (lead) return { methods: [] as MyMethod[] };
  const methods: MyMethod[] = ((read.methods ?? []) as any[])
    .map((m) => ({
      id: String(m.id),
      type: (m.type === "us_bank_account" ? "us_bank_account" : "card") as MyMethod["type"],
      last4: m.last4 ?? null,
      brand: m.brand ?? null,
      isAutopay: m.is_autopay === true,
      lastUsedAt: m.date_updated ?? m.date_created ?? null,
    }))
    .sort((a, b) => (Date.parse(b.lastUsedAt ?? "") || 0) - (Date.parse(a.lastUsedAt ?? "") || 0));
  return { methods };
});
