/**
 * GET /api/org/money/my-charges?orgId= — the caller's own charges, each with
 * the name of the fund it lands in, and the credit they hold (not yet applied
 * to a charge), for the resident's payments page (docs/spec-funds.md §6: the
 * statement is grouped by fund).
 *
 * Members read their own charges in Directus but not `finance_funds` or
 * `payment_allocations`, so this reads with the server token and scopes every
 * read itself: 403 unless the caller is an active member of this community;
 * charges are this community's rows whose member is the caller (draft ones
 * left out), and credit counts only the caller's own allocation rows. A
 * charge with no fund set reads as Operating. Nothing about other funds, or
 * other households, is returned.
 */
import { unappliedCredit } from "#core/shared/funds/balances";
import { chargeFundName } from "#core/shared/billing/charge-detail";

const CHARGE_FIELDS = [
  "id", "title", "description", "status", "request_type", "amount", "amount_paid", "amount_remaining",
  "due_date", "paid_at", "reminder_sent_at", "organization", "member", "fund.id", "fund.name",
];

export default defineEventHandler(async (event) => {
  const { userId } = await requireAuthenticatedUser(event);
  const orgId = String(getQuery(event).orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const { memberId } = (await requireMembership(event, orgId)) as { memberId?: string | null };

  const { charges, operating, allocations } = await readItemsBatch({
    charges: {
      collection: "payment_requests",
      filter: { _and: [{ organization: { _eq: orgId } }, { member: { user: { _eq: String(userId) } } }, { status: { _neq: "draft" } }] },
      fields: CHARGE_FIELDS,
      sort: ["-date_created"],
      limit: 500,
    },
    operating: {
      collection: "finance_funds",
      filter: { organization: { _eq: orgId }, kind: { _eq: "operating" } },
      fields: ["id", "name"],
      limit: 1,
    },
    allocations: {
      collection: "payment_allocations",
      filter: { organization: { _eq: orgId }, member: memberId ? { _eq: memberId } : { user: { _eq: String(userId) } } },
      fields: ["member", "payment_request", "amount"],
      limit: 2000,
    },
  });

  const op = ((operating ?? []) as Array<{ id?: string; name?: string | null }>)[0];
  const credit = memberId ? (unappliedCredit((allocations ?? []) as any[]).get(String(memberId)) ?? 0) / 100 : 0;
  return {
    charges: ((charges ?? []) as any[]).map((c) => {
      const own = c.fund && typeof c.fund === "object" ? c.fund : null;
      return {
        ...c,
        fund: own?.id ?? op?.id ?? null,
        fundName: chargeFundName(c, op) ?? "Operating",
      };
    }),
    credit,
  };
});
