/**
 * GET /api/org/funds?orgId= — the community's funds, shaped by who asks
 * (docs/spec-funds.md §3):
 *
 *   books   an admin or a board seat (money:read): every fund with its
 *           balance breakdown, and `dueToFunds` ("Operating owes Reserve")
 *   names   a manager with money:enter: id, name, kind and status, for pickers
 *   owner   any other active member: owner-visible funds only, with name,
 *           kind, purpose, balance, target and progress (Q1), and `keptIn`:
 *           where each open fund's money is kept, in words and a day, never a
 *           bank detail (docs/spec-fund-routing.md §7). A community with
 *           routed payouts makes a second request for that (one batch).
 *
 * One Directus request (readFundRows with the memberships riding along);
 * Operating is seeded first when the community has none (ensureFunds).
 * Nothing is returned until the caller's view is known.
 *
 * "Operating owes Reserve" follows the bank accounts (docs/spec-bank-accounts.md
 * §4, §5, `dueBetweenFunds`): each payment is held by the fund of the account
 * it landed in, each paid expense by the account its feed row is on, and a
 * bank-pair transfer moves money between its two accounts' funds. The books
 * view at Track with the bank feed on makes a second request for that (one
 * batch); with no account mapped to a fund, below Track, with the feed off, or
 * before the bank schema is applied, the answer is Phase 1's (`dueToFunds`:
 * everything through the operating account).
 */
import { dueToFunds, fundBalances, operatingFundOf, type FundRow } from "#core/shared/funds/balances";
import { dueBetweenFunds, type HoldingAccount } from "#core/shared/bank/holdings";
import { FEED_ONLY } from "#core/shared/bank/past-rows";
import { gateOn } from "#core/server/utils/addons";
import { receivablesFieldsOn } from "#core/server/utils/allocations";
import { openingLineFrom, openingLineSpecs } from "#core/server/utils/opening";
import { ownerLineSentence } from "#core/shared/money/opening";
import { keptIn, type KeptInRouted } from "#core/shared/funds/kept-in";
import { ORG_GATE_FIELDS, ORG_GATE_KEY } from "#core/server/utils/addons";

const refOf = (v: unknown): string | null =>
  v == null ? null : typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : String(v) || null;

/**
 * Where each row went through, for `dueBetweenFunds`. Null when there is no
 * bank to follow (no accounts, or the bank schema is not applied): the caller
 * then gives Phase 1's answer.
 *
 * `landingAccountOf` an allocation: its payment's deposit's `bank_account`,
 * then the account of the feed row that deposit was matched to, then the
 * `receives_payments` account (online money and anything not deposited), then
 * none (reads as Operating). An expense: the account of its linked feed row,
 * else none. A done bank-pair transfer: its two accounts.
 */
async function bankHoldings(orgId: string): Promise<{
  accounts: HoldingAccount[];
  allocationAccount: (id: string) => string | null;
  expenseAccount: Map<string, string>;
  transferAccounts: Map<string, { from: string | null; to: string | null }>;
} | null> {
  const org = { organization: { _eq: orgId } };
  const deposits = receivablesFieldsOn();
  let read: Record<string, any[]>;
  try {
    read = (await readItemsBatch({
      accounts: { collection: "bank_accounts", fields: ["id", "fund", "status", "receives_payments"], filter: org, limit: -1 },
      matched: {
        collection: "bank_transactions",
        fields: ["id", "account", "match_kind", "deposit", "expense"],
        // Uploaded statement rows are never matched (spec-past-books §3): left out as a belt.
        filter: { ...org, ...FEED_ONLY, match_kind: { _in: ["deposit", "expense"] }, removed_at: { _null: true } },
        limit: -1,
      },
      pairs: { collection: "fund_transfers", fields: ["id", "from_account", "to_account"], filter: { ...org, source: { _eq: "bank_pair" }, status: { _eq: "done" } }, limit: -1 },
      ...(deposits
        ? {
            deposits: { collection: "payment_deposits", fields: ["id", "bank_account"], filter: org, limit: -1 },
            landed: {
              collection: "payment_allocations",
              fields: ["id", "transaction.deposit"],
              filter: { ...org, transaction: { deposit: { _nnull: true } } },
              limit: -1,
            },
          }
        : {}),
    } as any)) as Record<string, any[]>;
  } catch (e) {
    // Before `pnpm create:bank` the collections are refused: Phase 1's answer, not an error.
    console.warn("[funds] bank holdings unavailable; Operating holds everything:", (e as Error)?.message ?? e);
    return null;
  }
  const accounts = (read.accounts ?? []).map((a) => ({ id: String(a.id), fund: refOf(a.fund), status: a.status ?? "active", receives: a.receives_payments === true }));
  if (!accounts.length) return null;

  const receiving = accounts.find((a) => a.receives && a.status !== "hidden" && a.status !== "statements")?.id ?? null;
  const depositAccount = new Map((read.deposits ?? []).map((d) => [String(d.id), refOf(d.bank_account)]));
  const seenOn = new Map<string, string>();
  const expenseAccount = new Map<string, string>();
  for (const r of read.matched ?? []) {
    const account = refOf(r.account);
    if (!account) continue;
    if (r.match_kind === "deposit" && refOf(r.deposit)) seenOn.set(refOf(r.deposit)!, account);
    if (r.match_kind === "expense" && refOf(r.expense)) expenseAccount.set(refOf(r.expense)!, account);
  }
  const depositOf = new Map((read.landed ?? []).map((a) => [String(a.id), refOf(a.transaction?.deposit)]));
  const allocationAccount = (id: string): string | null => {
    const deposit = depositOf.get(id);
    return (deposit ? (depositAccount.get(deposit) ?? seenOn.get(deposit)) : null) ?? receiving;
  };
  const transferAccounts = new Map((read.pairs ?? []).map((t) => [String(t.id), { from: refOf(t.from_account), to: refOf(t.to_account) }]));
  return { accounts: accounts.map(({ id, fund, status }) => ({ id, fund, status })), allocationAccount, expenseAccount, transferAccounts };
}

/**
 * The owner line's reads for a community with routed payouts. Only what the
 * sentence needs: no bank name, last 4 or Stripe id is ever read here.
 */
async function routedKept(orgId: string): Promise<KeptInRouted> {
  const org = { organization: { _eq: orgId } };
  const read = (await readItemsBatch({
    map: { collection: "finance_funds", fields: ["id", "payout_account"], filter: org, limit: -1 },
    accounts: { collection: "payout_accounts", fields: ["id", "status", "is_default", "bank_account.subtype"], filter: org, limit: -1 },
    payouts: {
      collection: "stripe_payouts",
      fields: ["route_lines", "arrival_date", "status"],
      filter: { ...org, route_key: { _nnull: true }, status: { _eq: "paid" } },
      limit: -1,
    },
  } as any)) as Record<string, any[]>;
  return { funds: read.map ?? [], accounts: read.accounts ?? [], payouts: read.payouts ?? [] };
}

export default defineEventHandler(async (event) => {
  const orgId = await fundsOrgId(event, getQuery(event).orgId);
  // `fund_routing` rides on the gate's row: it decides the owner line's wording.
  const orgSpec = { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: [...ORG_GATE_FIELDS, "fund_routing"], limit: 1 };
  const read = await readFundRows(orgId, { extra: { members: orgMembersSpec(orgId), [ORG_GATE_KEY]: orgSpec, ...openingLineSpecs(orgId) } });
  const gate = rememberOrgGate(event, orgId, read);
  const viewer = await fundsViewerFrom(event, read.members!, orgId);
  await requireAnyModule(event, orgId, ["payments", "expenses", "funds"]);
  const all = await ensureFunds(orgId, read.funds);
  // Below Track the list is Operating alone; the rows and balances stay on record (spec-finance-levels Q6).
  const operatingId = operatingFundOf(all as FundRow[]);
  const funds = (await fundsOnFor(event, orgId)) ? all : all.filter((f) => f.id === operatingId);
  const out = { viewer: { view: viewer.view, isAdmin: viewer.isAdmin, canEnter: viewer.canEnter } };

  if (viewer.view === "names") {
    return { ...out, funds: funds.map((f) => ({ id: f.id, name: f.name, kind: f.kind, status: f.status ?? "active" })) };
  }

  const balances = new Map(
    fundBalances({ funds: all as FundRow[], allocations: read.allocations, expenses: read.expenses, transfers: read.transfers, coveredFees: read.coveredFees, loans: read.loans }).map((b) => [b.fundId, b])
  );

  if (viewer.view === "owner") {
    // While the opening under review is not zero, one sentence says so (D-78); never an owner's figure.
    const line = openingLineFrom(read as any);
    const kept = {
      operatingFundId: operatingId,
      transfers: read.transfers,
      routed: read[ORG_GATE_KEY]?.[0]?.fund_routing === "routed" ? await routedKept(orgId) : null,
    };
    return {
      ...out,
      underReviewSentence: line ? ownerLineSentence(line.underReviewCents) : null,
      funds: funds
        .filter((f) => f.owner_visible)
        .map((f) => {
          const b = balances.get(f.id)!;
          const status = f.status ?? "active";
          return {
            id: f.id, name: f.name, kind: f.kind, status, purpose: f.purpose ?? null, balance: b.balance, target: b.target, progress: b.progress,
            keptIn: status === "closed" ? null : keptIn(f, kept),
          };
        }),
    };
  }

  const operating = operatingFundOf(funds as FundRow[]);
  const nameOf = new Map(all.map((f) => [f.id, f.name]));
  const due = (operatingFundId: string) => {
    const phase1 = { allocations: read.allocations, transfers: read.transfers, expenses: read.expenses, loans: read.loans, operatingFundId, funds: all as FundRow[] };
    return holdings
      ? dueBetweenFunds({
          ...phase1,
          accounts: holdings.accounts,
          allocations: read.allocations.map((a: any) => ({ ...a, account: holdings.allocationAccount(String(a.id)) })),
          expenses: read.expenses.map((e: any) => ({ ...e, account: holdings.expenseAccount.get(String(e.id)) ?? null })),
          transfers: read.transfers.map((t: any) => ({ ...t, from_account: holdings.transferAccounts.get(String(t.id))?.from ?? null, to_account: holdings.transferAccounts.get(String(t.id))?.to ?? null })),
        })
      : dueToFunds(phase1);
  };
  const holdings = operating && funds.length > 1 && gateOn(gate, "bank_feed") ? await bankHoldings(orgId) : null;
  return {
    ...out,
    funds: funds.map((f) => ({ ...fundOut(f), ...balances.get(f.id)!, id: f.id, name: f.name, kind: f.kind, status: f.status ?? "active", target: balances.get(f.id)!.target })),
    dueToFunds: operating && funds.length > 1
      ? due(operating).map((d) => ({
          from: d.from, fromName: nameOf.get(d.from) ?? null, to: d.to, toName: nameOf.get(d.to) ?? null, amount: d.amountCents / 100,
        }))
      : [],
  };
});
