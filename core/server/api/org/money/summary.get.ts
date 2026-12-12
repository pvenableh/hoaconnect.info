/**
 * GET /api/org/money/summary?orgId= — the Money hub's numbers for this month
 * in the community's time zone (docs/spec-payments-exact.md §6): collected
 * this month, billed, collection rate, outstanding by fund. Each figure comes
 * with the ids of the rows it is made of, and `lines` describes the allocation
 * rows behind Collected so the screen can open them. Admins and every board
 * seat (money:read), and the payments module.
 *
 * One Directus request (readItemsBatch): the memberships (who may read), the
 * community (time zone, Stripe mode), its funds, the allocation rows and the
 * charges near this month. The window is a day wider than the month on each
 * side, because the zone is only known once the community has been read;
 * summariseMoney (core/shared/money/summary.ts) cuts the exact month.
 */
import { activityOf, summariseMoney } from "#core/shared/money/summary";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { modeOfOrg } from "#core/shared/billing/stripe-mode";
import { calendarDayOf } from "#core/shared/calendar-day";
import { openingLineFrom, openingLineSpecs } from "#core/server/utils/opening";
import { readBatchWithLead } from "#core/server/utils/quickbooks";

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) await requireMoneyRead(event); // 401, then 400
  await requireUserSession(event);

  // A day either side of this month in any zone: the zone itself is read in this same batch.
  const nowUtc = new Date();
  const first = new Date(Date.UTC(nowUtc.getUTCFullYear(), nowUtc.getUTCMonth(), 1 - 2));
  const last = new Date(Date.UTC(nowUtc.getUTCFullYear(), nowUtc.getUTCMonth() + 1, 2));
  const window = { _between: [first.toISOString().slice(0, 10), last.toISOString().slice(0, 10)] };

  const { read, lead } = await readBatchWithLead(readItemsBatch, {
    members: orgMembersSpec(orgId),
    // The opening under review (docs/spec-payments-desk.md §21.6).
    ...openingLineSpecs(orgId),
    org: {
      collection: "hoa_organizations",
      filter: { id: { _eq: orgId } },
      fields: ["id", "timezone", "payments_test_mode"],
      limit: 1,
    },
    funds: { collection: "finance_funds", filter: { organization: { _eq: orgId } }, fields: ["id", "name", "kind"], limit: -1 },
    allocations: {
      collection: "payment_allocations",
      filter: {
        organization: { _eq: orgId },
        kind: { _in: ["payment", "credit_applied", "refund"] },
        _or: [{ date: window }, { payment_request: { due_date: window } }],
      },
      fields: ["id", "kind", "amount", "date", "payment_request", "transaction.status", "transaction.livemode", "transaction.method"],
      limit: -1,
    },
    // The feed: payment transactions, not paid charges. Filtered by mode below, once the community's mode is known.
    transactions: {
      collection: "payment_transactions",
      filter: { organization: { _eq: orgId }, status: { _in: ["succeeded", "refunded", "pending", "failed"] } },
      fields: ["id", "status", "amount", "date_created", "received_on", "member.first_name", "member.last_name", "payment_request.title", "livemode"],
      sort: ["-date_created"],
      limit: 40,
    },
    charges: {
      collection: "payment_requests",
      filter: {
        organization: { _eq: orgId },
        _or: [{ due_date: window }, { status: { _nin: ["paid", "canceled"] } }],
      },
      fields: ["id", "title", "status", "due_date", "amount", "amount_remaining", "fund", "member.id", "member.first_name", "member.last_name", "unit.unit_number"],
      limit: -1,
    },
  }, orgId);
  await requireMoneyReadFrom(event, read.members, seatsOfMembers(read.members, orgId));
  await requireModule(event, orgId, "payments");

  const org = (read.org?.[0] ?? null) as { timezone?: string | null; payments_test_mode?: boolean | null } | null;
  const today = localIsoDate(orgTimeZone(org), new Date());
  const allocations = numericMoney(read.allocations, ["amount"]).map((a: any) => ({ ...a, payment_request: idOf(a.payment_request) }));
  const mode = modeOfOrg(org, isStripeLiveMode());
  const charges = numericMoney(read.charges, ["amount", "amount_remaining"]).map((c: any) => ({ ...c, fund: idOf(c.fund) }));
  const summary = summariseMoney({
    today,
    allocations,
    charges,
    funds: read.funds,
    mode,
  });

  const behind = new Set(summary.collected.ids);
  const lines = allocations
    .filter((a: any) => behind.has(String(a.id)))
    .map((a: any) => ({ id: String(a.id), kind: a.kind, amount: a.amount, date: calendarDayOf(a.date), charge: a.payment_request }));

  // What each figure's charge rows say, so the screen opens them without the Charges tab's page limit.
  const wanted = new Set([...summary.billed.ids, ...summary.outstanding.ids, ...lines.map((l: any) => l.charge).filter(Boolean)]);
  const chargeRows = charges
    .filter((c: any) => wanted.has(String(c.id)))
    .map((c: any) => ({
      id: String(c.id),
      title: c.title ?? "Charge",
      who: [c.member?.first_name, c.member?.last_name].filter(Boolean).join(" ") || "—",
      unit: c.unit?.unit_number ? `Unit ${c.unit.unit_number}` : "",
      // Who the charge bills, so the phone's who-has-paid list can remind them (W10.1).
      memberId: idOf(c.member),
      due: calendarDayOf(c.due_date),
      amount: c.amount,
      remaining: c.amount_remaining,
    }));

  // While the line is not zero the hub shows it (§21.6); never while QuickBooks leads (D-79).
  const line = openingLineFrom(read as any, { lead });
  const opening = line ? { startDate: line.startDate, underReviewCents: line.underReviewCents, adjustedSince: line.adjustedSince } : null;
  return { ...summary, lines, chargeRows, opening, activity: activityOf(numericMoney(read.transactions ?? [], ["amount"]), mode) };
});
