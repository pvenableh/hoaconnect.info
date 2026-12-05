/**
 * GET /api/org/funds?orgId= — the community's funds, shaped by who asks
 * (docs/spec-funds.md §3):
 *
 *   books   an admin or a board seat (money:read): every fund with its
 *           balance breakdown, and `dueToFunds` ("Operating owes Reserve")
 *   names   a manager with money:enter: id, name, kind and status, for pickers
 *   owner   any other active member: owner-visible funds only, with name,
 *           kind, purpose, balance, target and progress (Q1)
 *
 * One Directus request (readFundRows with the memberships riding along);
 * Operating is seeded first when the community has none (ensureFunds).
 * Nothing is returned until the caller's view is known.
 */
import { dueToFunds, fundBalances, operatingFundOf, type FundRow } from "#core/shared/funds/balances";

export default defineEventHandler(async (event) => {
  const orgId = await fundsOrgId(event, getQuery(event).orgId);
  const read = await readFundRows(orgId, { extra: { members: orgMembersSpec(orgId), ...orgGateSpecs(orgId) } });
  rememberOrgGate(event, orgId, read);
  const viewer = await fundsViewerFrom(event, read.members!, orgId);
  const all = await ensureFunds(orgId, read.funds);
  // Below Track the list is Operating alone; the rows and balances stay on record (spec-finance-levels Q6).
  const operatingId = operatingFundOf(all as FundRow[]);
  const funds = (await fundsOnFor(event, orgId)) ? all : all.filter((f) => f.id === operatingId);
  const out = { viewer: { view: viewer.view, isAdmin: viewer.isAdmin, canEnter: viewer.canEnter } };

  if (viewer.view === "names") {
    return { ...out, funds: funds.map((f) => ({ id: f.id, name: f.name, kind: f.kind, status: f.status ?? "active" })) };
  }

  const balances = new Map(
    fundBalances({ funds: all as FundRow[], allocations: read.allocations, expenses: read.expenses, transfers: read.transfers }).map((b) => [b.fundId, b])
  );

  if (viewer.view === "owner") {
    return {
      ...out,
      funds: funds
        .filter((f) => f.owner_visible)
        .map((f) => {
          const b = balances.get(f.id)!;
          return { id: f.id, name: f.name, kind: f.kind, status: f.status ?? "active", purpose: f.purpose ?? null, balance: b.balance, target: b.target, progress: b.progress };
        }),
    };
  }

  const operating = operatingFundOf(funds as FundRow[]);
  const nameOf = new Map(all.map((f) => [f.id, f.name]));
  return {
    ...out,
    funds: funds.map((f) => ({ ...fundOut(f), ...balances.get(f.id)!, id: f.id, name: f.name, kind: f.kind, status: f.status ?? "active", target: balances.get(f.id)!.target })),
    dueToFunds: operating && funds.length > 1
      ? dueToFunds({ allocations: read.allocations, transfers: read.transfers, expenses: read.expenses, operatingFundId: operating, funds: all as FundRow[] }).map((d) => ({
          from: d.from, fromName: nameOf.get(d.from) ?? null, to: d.to, toName: nameOf.get(d.to) ?? null, amount: d.amountCents / 100,
        }))
      : [],
  };
});
