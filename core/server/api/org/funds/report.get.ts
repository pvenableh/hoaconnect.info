/**
 * GET /api/org/funds/report?orgId= — the rows the Reports tab needs to read
 * income from allocations and balances per fund (docs/spec-funds.md §1, §6).
 * Books view only (an admin or a board seat): funds with their opening
 * balances, every allocation, done transfers, and the fund of each paid,
 * submitted or approved expense (the expense list route does not carry it).
 * One Directus request (readFundRows, with the memberships and the committed
 * expenses riding along). Once the books are open, `opening` carries the line
 * under review (docs/spec-payments-desk.md §21.6): the report shows it as the
 * last fund row and adds it to the all-funds total.
 */
import { openingLineFrom, openingLineSpecs } from "#core/server/utils/opening";
import { needsNameOf, unidentifiedSpec } from "#core/server/utils/unidentified-read";

export default defineEventHandler(async (event) => {
  const orgId = await fundsOrgId(event, getQuery(event).orgId);
  const read = await readFundRows(orgId, {
    extra: {
      members: orgMembersSpec(orgId),
      charges: {
        collection: "payment_requests",
        fields: ["id", "fund"],
        filter: { organization: { _eq: orgId } },
        limit: -1,
      },
      ...openingLineSpecs(orgId),
      unnamed: unidentifiedSpec(orgId),
      committed: {
        collection: "payment_expenses",
        fields: ["id", "fund", "status", "amount", "expense_date"],
        filter: { organization: { _eq: orgId }, status: { _in: ["submitted", "approved"] } },
        limit: -1,
      },
    },
  });
  const viewer = await fundsViewerFrom(event, read.members!, orgId);
  await requireAnyModule(event, orgId, ["payments", "expenses", "funds"]);
  if (viewer.view !== "books") throw createError({ statusCode: 403, message: "The books are for admins and board seats." });
  const funds = await ensureFunds(orgId, read.funds);
  const line = openingLineFrom(read as any);
  const fundName = new Map(funds.map((f: any) => [f.id, f.name ?? null]));
  return {
    funds: funds.map(fundOut),
    allocations: read.allocations.map((a: any) => ({
      id: a.id, fund: a.fund, payment_request: a.payment_request, kind: a.kind, amount: fundMoney(a.amount) ?? 0, date: a.date,
      // Its method only: a credit memo is not income (isCreditMemo, D-28).
      transaction: a.transaction && typeof a.transaction === "object" ? { method: a.transaction.method ?? null } : null,
    })),
    charges: (read.charges ?? []).map((c: any) => ({ id: c.id, fund: c.fund ?? null })),
    transfers: read.transfers.map((t: any) => ({ ...t, amount: fundMoney(t.amount) ?? 0 })),
    expenses: [...read.expenses, ...(read.committed ?? [])].map((e: any) => ({
      id: e.id, fund: e.fund, status: e.status, amount: fundMoney(e.amount) ?? 0, paid_date: e.paid_date ?? null, expense_date: e.expense_date ?? null,
    })),
    // Online payment fees the community covered (D-4): Operating's money out, in the balance and the report alike.
    coveredFees: read.coveredFees.map((c) => ({ date: c.date, direction: c.direction, amount: c.amount, category: c.category, label: c.label, fund: null })),
    loans: read.loans.map((l) => ({ fund: l.fund, date: l.date, amount: l.amount })),
    unidentified: needsNameOf(read.unnamed),
    opening: line ? { ...line, adjustedSince: line.adjustedSince.map((a) => ({ ...a, fund: a.fundId ? (fundName.get(a.fundId) ?? null) : null })) } : null,
  };
});
