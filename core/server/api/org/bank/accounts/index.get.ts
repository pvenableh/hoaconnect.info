/**
 * GET /api/org/bank/accounts?orgId — the community's bank accounts, shaped by
 * who asks (docs/spec-bank-accounts.md §3, §4, Q2):
 *
 *   books   an admin or a board seat (`money:read`): every account with its
 *           mapping, balances and 30-day trend, the connections, and fund vs
 *           bank per fund
 *   owner   any other active member: `owner_visible` accounts that are active,
 *           with the balance and trend only (never the feed, the mapping or a
 *           connection)
 *
 * A manager with `billing` has no view here (the feed is closed to them).
 * 403 for anyone else, 404 below Track. 409 before the bank schema is applied.
 */
import { balanceTrend, fundVsBank } from "#core/shared/bank/balances";
import { fundBalances, operatingFundOf, type FundRow } from "#core/shared/funds/balances";
import { cents } from "#core/shared/money/charge-corrections";
import { readFundRows } from "#core/server/utils/funds";
import {
  accountOut, bankConnectionOut, bankGate, bankOrgId, bankNum, ownerAccountOut, readBankAccounts, readBankConnections, readBankRows, bankRefId,
} from "#core/server/utils/bank";

/** Days of balance trend. */
const TREND_DAYS = 30;

export default defineEventHandler(async (event) => {
  const orgId = await bankOrgId(event, getQuery(event).orgId);
  const viewer = await bankGate(event, orgId, "view", "The bank accounts");
  const books = viewer.access.canReadFeed;

  const all = await readBankAccounts(orgId);
  const shown = books ? all : all.filter((a) => a.owner_visible !== false && (a.status ?? "active") === "active");

  // The trend walks back from the balance through the feed: one read for every account shown.
  const since = new Date(Date.now() - (TREND_DAYS + 2) * 86_400_000).toISOString().slice(0, 10);
  const rows = shown.length
    ? await readBankRows("bank_transactions", {
        filter: { organization: { _eq: orgId }, account: { _in: shown.map((a) => a.id) }, date: { _gte: since } },
        fields: ["account", "date", "amount", "pending", "removed_at"],
        limit: -1,
      })
    : [];
  const trendOf = (a: Record<string, any>) => {
    const bal = bankNum(a.balance_current);
    if (bal == null || !a.balance_at) return [];
    return balanceTrend(
      { currentCents: cents(bal), at: String(a.balance_at) },
      rows.filter((r) => bankRefId(r.account) === a.id) as any[],
      TREND_DAYS
    );
  };

  if (!books) return { view: "owner", accounts: shown.map((a) => ownerAccountOut(a, trendOf(a))) };

  const fundRows = await readFundRows(orgId);
  const funds = fundRows.funds as FundRow[];
  const balances = fundBalances({ funds, allocations: fundRows.allocations, expenses: fundRows.expenses, transfers: fundRows.transfers });
  const operating = operatingFundOf(funds);
  const nameOf = new Map(funds.map((f) => [f.id, (f as { name?: string | null }).name ?? null]));
  const connections = await readBankConnections(orgId);
  return {
    view: "books",
    connections: connections.map(bankConnectionOut),
    accounts: shown.map((a) => ({ ...accountOut(a), fundName: nameOf.get(bankRefId(a.fund) ?? operating ?? "") ?? null, trend: trendOf(a).map((t) => ({ date: t.date, balance: t.cents / 100 })) })),
    fundVsBank: fundVsBank(balances, shown as any[], { operatingFundId: operating }).map((r) => ({
      fundId: r.fundId,
      fundName: nameOf.get(r.fundId) ?? null,
      fund: r.fundCents / 100,
      bank: r.bankCents / 100,
      difference: r.differenceCents / 100,
    })),
  };
});
