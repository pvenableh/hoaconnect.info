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
 *
 * Each open charge carries `credit_covers`: how much of it the held credit
 * will pay when the billing worker next applies it (creditCoverage, in the
 * community's apply order). The owner's Pay amount is what is left after it.
 *
 * While QuickBooks leads (`quickbooks_leads`, read inside the same batch;
 * docs/spec-quickbooks.md Decided 12, core/shared/quickbooks/owner-view.ts):
 * no charge is `payable`, only mirrored charges are `counted` in the balance,
 * the credit is the mirror's unapplied payments only, and `credit_covers` is
 * 0 (QuickBooks applies credit, not the billing worker).
 */
import { unappliedCredit } from "#core/shared/funds/balances";
import { countsInBalance, creditRowsFor, payableOnline } from "#core/shared/quickbooks/owner-view";
import { readBatchWithLead } from "#core/server/utils/quickbooks";
import { chargeFundName } from "#core/shared/billing/charge-detail";
import { creditCoverage } from "#core/shared/funds/allocate";
import { asApplyOrder, toAllocCharge } from "#core/server/utils/allocations";

const CHARGE_FIELDS = [
  "id", "title", "description", "status", "request_type", "source", "amount", "amount_paid", "amount_remaining",
  "due_date", "paid_at", "reminder_sent_at", "organization", "member", "fund.id", "fund.name", "date_created",
];

const OPEN = new Set(["active", "overdue", "partially_paid"]);

export default defineEventHandler(async (event) => {
  const { userId } = await requireAuthenticatedUser(event);
  const orgId = String(getQuery(event).orgId || "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const { memberId } = (await requireMembership(event, orgId)) as { memberId?: string | null };
  await requireModule(event, orgId, "payments");

  const { read, lead } = await readBatchWithLead(readItemsBatch, {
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
      fields: ["member", "payment_request", "amount", "refund_ref"],
      limit: 2000,
    },
    org: {
      collection: "hoa_organizations",
      filter: { id: { _eq: orgId } },
      fields: ["allocation_order"],
      limit: 1,
    },
  }, orgId);
  const { charges, operating, allocations, org } = read;

  const op = ((operating ?? []) as Array<{ id?: string; name?: string | null }>)[0];
  const credit = memberId ? (unappliedCredit(creditRowsFor(lead, (allocations ?? []) as any[])).get(String(memberId)) ?? 0) / 100 : 0;
  const order = asApplyOrder(((org ?? []) as Array<{ allocation_order?: string | null }>)[0]?.allocation_order);
  const open = ((charges ?? []) as any[]).filter((c) => OPEN.has(String(c.status)));
  const covers = credit > 0 && !lead ? creditCoverage(Math.round(credit * 100), open.map(toAllocCharge), order) : new Map<string, number>();
  return {
    charges: ((charges ?? []) as any[]).map((c) => {
      const own = c.fund && typeof c.fund === "object" ? c.fund : null;
      return {
        ...c,
        fund: own?.id ?? op?.id ?? null,
        fundName: chargeFundName(c, op) ?? "Operating",
        credit_covers: (covers.get(String(c.id)) ?? 0) / 100,
        payable: payableOnline(lead, c),
        counted: countsInBalance(lead, c),
      };
    }),
    credit,
    quickbooks_leads: lead,
  };
});
