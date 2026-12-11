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
 *
 * An owner's representative whose unit link has billing on
 * (core/shared/billing/managed.ts) also gets that unit's owner's charges for
 * the unit, each with `for_owner: { name, unit }`. `credit_covers` on those
 * nets the owner's credit; the credit itself is not returned.
 *
 * A charge with a bank payment still clearing (a `pending` transaction naming
 * it, spec-payments-exact §3) carries `on_its_way: true`: the page says "On its
 * way" and offers no second payment. Read in the same batch.
 */
import { unappliedCredit } from "#core/shared/funds/balances";
import { countsInBalance, creditRowsFor, payableOnline } from "#core/shared/quickbooks/owner-view";
import { readBatchWithLead } from "#core/server/utils/quickbooks";
import { chargeFundName } from "#core/shared/billing/charge-detail";
import { creditCoverage } from "#core/shared/funds/allocate";
import { asApplyOrder, toAllocCharge } from "#core/server/utils/allocations";
import { forOwner, managedChargeFor, type ChargeForOwner, type OwnLink } from "#core/shared/billing/managed";
import type { ReadSpec } from "#core/server/utils/directus-graphql";
import { billingLinksSpec, readManagedOwners } from "#core/server/utils/managed-billing";
import { chargesOnTheirWay, PENDING_TX_FIELDS } from "#core/shared/billing/pending-payments";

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
      // is_demo: the demo community takes no payments (paymentintent refuses), so
      // the pay sheet says so instead of asking for an intent it will not get.
      fields: ["allocation_order", "is_demo"],
      limit: 1,
    },
    pending: pendingSpec(memberId ? { _eq: memberId } : { user: { _eq: String(userId) } }),
    ...((memberId ? { managing: billingLinksSpec(orgId, memberId) } : {}) as { managing: ReadSpec }),
  }, orgId);
  const { charges, operating, allocations, org, pending } = read;
  const managing = (read.managing ?? []) as OwnLink[];

  const op = ((operating ?? []) as Array<{ id?: string; name?: string | null }>)[0];
  const orgRow = ((org ?? []) as Array<{ allocation_order?: string | null; is_demo?: boolean | null }>)[0];
  const order = asApplyOrder(orgRow?.allocation_order);
  const creditOf = (member: string, rows: any[]) => (unappliedCredit(creditRowsFor(lead, rows)).get(member) ?? 0) / 100;
  // How much of each of one member's open charges their held credit will pay.
  const coversOf = (held: number, rows: any[]) =>
    held > 0 && !lead ? creditCoverage(Math.round(held * 100), rows.filter((c) => OPEN.has(String(c.status))).map(toAllocCharge), order) : new Map<string, number>();
  const view = (c: any, covers: Map<string, number>, onTheirWay: Set<string>, owner?: ChargeForOwner) => {
    const fund = c.fund && typeof c.fund === "object" ? c.fund : null;
    return {
      ...c,
      fund: fund?.id ?? op?.id ?? null,
      fundName: chargeFundName(c, op) ?? "Operating",
      credit_covers: (covers.get(String(c.id)) ?? 0) / 100,
      payable: payableOnline(lead, c),
      counted: countsInBalance(lead, c),
      on_its_way: onTheirWay.has(String(c.id)),
      ...(owner ? { for_owner: owner } : {}),
    };
  };

  const own = (charges ?? []) as any[];
  const credit = memberId ? creditOf(String(memberId), (allocations ?? []) as any[]) : 0;
  const covers = coversOf(credit, own);
  return {
    charges: [...own.map((c) => view(c, covers, chargesOnTheirWay((pending ?? []) as any[]))), ...(memberId && managing.length ? await managedCharges(String(memberId)) : [])],
    credit,
    quickbooks_leads: lead,
    demo: orgRow?.is_demo === true,
  };

  /** Bank payments still clearing for these members (spec-payments-exact §3). */
  function pendingSpec(member: Record<string, unknown>) {
    return {
      collection: "payment_transactions",
      filter: { organization: { _eq: orgId }, member, status: { _eq: "pending" } },
      fields: [...PENDING_TX_FIELDS],
      limit: 200,
    };
  }

  /** The charges the caller manages for an owner. All of the owner's are read, so their credit is spread as it will be applied; only the managed unit's leave. */
  async function managedCharges(caller: string) {
    const owners = await readManagedOwners(orgId, caller, managing);
    if (!owners.length) return [];
    const ids = owners.map((o) => o.memberId);
    const theirs = await readItemsBatch({
      charges: {
        collection: "payment_requests",
        filter: { _and: [{ organization: { _eq: orgId } }, { member: { _in: ids } }, { status: { _neq: "draft" } }] },
        fields: [...CHARGE_FIELDS, "unit"],
        sort: ["-date_created"],
        limit: 500,
      },
      allocations: {
        collection: "payment_allocations",
        filter: { organization: { _eq: orgId }, member: { _in: ids }, payment_request: { _null: true } },
        fields: ["member", "payment_request", "amount", "refund_ref"],
        limit: 2000,
      },
      pending: pendingSpec({ _in: ids }),
    });
    const onTheirWay = chargesOnTheirWay((theirs.pending ?? []) as any[]);
    return owners.flatMap((o) => {
      const rows = ((theirs.charges ?? []) as any[]).filter((c) => String(c.member?.id ?? c.member) === o.memberId);
      const held = creditOf(o.memberId, (theirs.allocations ?? []) as any[]);
      const spread = coversOf(held, rows);
      return rows.flatMap((c) => {
        const mine = managedChargeFor([o], c);
        return mine ? [view(c, spread, onTheirWay, forOwner(mine))] : [];
      });
    });
  }
});
