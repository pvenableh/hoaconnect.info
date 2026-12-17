/**
 * GET /api/org/bank/accounts?orgId — the community's bank accounts, shaped by
 * who asks (docs/spec-bank-accounts.md §3, §4, Q2):
 *
 *   books   an admin or a board seat (`money:read`): every account with its
 *           mapping, balances and 30-day trend, the connections, and fund vs
 *           bank per fund, and `sampleBank` (Connect adds the sample bank:
 *           the demo community, or a server with no Plaid keys)
 *   owner   any other active member: `owner_visible` accounts that are active,
 *           with the balance and trend only (never the feed, the mapping or a
 *           connection)
 *
 * An account kept from uploaded statements (`statements`) is not answered,
 * and uploaded rows never bend a trend (spec-past-books §3).
 *
 * A manager with `billing` has no view here (the feed is closed to them).
 * 403 for anyone else, 404 below Track. 409 before the bank schema is applied.
 */
import { balanceTrend, fundVsBank } from "#core/shared/bank/balances";
import { fundBalances, operatingFundOf, type FundRow } from "#core/shared/funds/balances";
import { cents } from "#core/shared/money/charge-corrections";
import { readFundRows } from "#core/server/utils/funds";
import { openingLineFrom, openingLineSpecs } from "#core/server/utils/opening";
import { needsNameOf, unidentifiedSpec } from "#core/server/utils/unidentified-read";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { plaidConfigFromRuntime } from "#core/server/connections/plaid";
import {
  ACCOUNT_FIELDS, BANK_CONNECTION_FIELDS, FEED_ONLY, accountOut, isStatementsAccount, bankConnectionOut, bankGate, bankOrgId, bankNum, guardBank, ownerAccountOut, bankRefId,
} from "#core/server/utils/bank";

/** Days of balance trend. */
const TREND_DAYS = 30;

export default defineEventHandler(async (event) => {
  const orgId = await bankOrgId(event, getQuery(event).orgId);
  const viewer = await bankGate(event, orgId, "view", "The bank accounts");
  const books = viewer.access.canReadFeed;

  // One request after the gate (Directus reads queue): the accounts, the feed
  // rows the trend walks back through, and for the books view the connections
  // and the fund rows. The rows of accounts an owner may not see are read but
  // never answered.
  const org = { organization: { _eq: orgId } };
  const since = new Date(Date.now() - (TREND_DAYS + 2) * 86_400_000).toISOString().slice(0, 10);
  const bank = {
    bankAccounts: { collection: "bank_accounts", fields: [...ACCOUNT_FIELDS], filter: org, sort: ["sort", "name"], limit: -1 },
    bankRows: { collection: "bank_transactions", fields: ["account", "date", "amount", "pending", "removed_at"], filter: { ...org, ...FEED_ONLY, date: { _gte: since } }, limit: -1 },
  };
  const read = (await guardBank(async () =>
    books
      ? readFundRows(orgId, {
          extra: { ...bank, ...openingLineSpecs(orgId), unnamed: unidentifiedSpec(orgId), bankConnections: { collection: "hoa_connections", fields: [...BANK_CONNECTION_FIELDS], filter: { ...org, category: { _eq: "bank_feed" } }, sort: ["date_created"], limit: -1 } },
        })
      : readItemsBatch(bank as any)
  )) as Record<string, any[]>;

  const all = (read.bankAccounts ?? []).filter((a) => !isStatementsAccount(a));
  const shown = books ? all : all.filter((a) => a.owner_visible !== false && (a.status ?? "active") === "active");
  const rows = read.bankRows ?? [];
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

  const funds = (read.funds ?? []) as FundRow[];
  const balances = fundBalances({ funds, allocations: read.allocations ?? [], expenses: read.expenses ?? [], transfers: read.transfers ?? [], coveredFees: read.coveredFees ?? [] } as any);
  const operating = operatingFundOf(funds);
  const nameOf = new Map(funds.map((f) => [f.id, (f as { name?: string | null }).name ?? null]));
  const connections = read.bankConnections ?? [];
  return {
    view: "books",
    sampleBank: viewer.org?.is_demo === true || !plaidConfigFromRuntime(),
    connections: connections.map(bankConnectionOut),
    accounts: shown.map((a) => ({ ...accountOut(a), fundName: nameOf.get(bankRefId(a.fund) ?? operating ?? "") ?? null, trend: trendOf(a).map((t) => ({ date: t.date, balance: t.cents / 100 })) })),
    // Bank now − (Σ fund balances + the line): the line is not missing money (§21.2).
    openingUnderReview: (() => {
      const line = openingLineFrom(read as any);
      return line && line.underReviewCents !== 0 ? { startDate: line.startDate, amount: line.underReviewCents / 100 } : null;
    })(),
    // Money in the bank that is in no fund yet, because nobody has named it (§18.1).
    unidentified: needsNameOf(read.unnamed),
    fundVsBank: fundVsBank(balances, shown as any[], { operatingFundId: operating }).map((r) => ({
      fundId: r.fundId,
      fundName: nameOf.get(r.fundId) ?? null,
      fund: r.fundCents / 100,
      bank: r.bankCents / 100,
      difference: r.differenceCents / 100,
    })),
  };
});
