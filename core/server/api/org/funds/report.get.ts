/**
 * GET /api/org/funds/report?orgId= — the rows the Reports tab needs to read
 * income from allocations and balances per fund (docs/spec-funds.md §1, §6).
 * Books view only (an admin or a board seat): funds with their opening
 * balances, every allocation, done transfers, and the fund of each paid,
 * submitted or approved expense (the expense list route does not carry it).
 * One Directus request (readFundRows, with the memberships and the committed
 * expenses riding along).
 */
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
  return {
    funds: funds.map(fundOut),
    allocations: read.allocations.map((a: any) => ({
      id: a.id, fund: a.fund, payment_request: a.payment_request, kind: a.kind, amount: fundMoney(a.amount) ?? 0, date: a.date,
    })),
    charges: (read.charges ?? []).map((c: any) => ({ id: c.id, fund: c.fund ?? null })),
    transfers: read.transfers.map((t: any) => ({ ...t, amount: fundMoney(t.amount) ?? 0 })),
    expenses: [...read.expenses, ...(read.committed ?? [])].map((e: any) => ({
      id: e.id, fund: e.fund, status: e.status, amount: fundMoney(e.amount) ?? 0, paid_date: e.paid_date ?? null, expense_date: e.expense_date ?? null,
    })),
  };
});
