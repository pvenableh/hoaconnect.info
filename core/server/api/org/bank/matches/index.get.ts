/**
 * GET /api/org/bank/matches?orgId — what the feed's open rows could be
 * (docs/spec-bank-accounts.md §4, §5): proposals computed on read, never
 * stored. Nothing is matched until a person confirms one.
 *
 *   transfers  `proposeTransferPairs`: an outflow and an inflow of the same
 *              size in two accounts, each pair with the funds its accounts
 *              hold (`sameFund`: confirming pairs the rows, no transfer)
 *   deposits   `proposeDepositMatches`: closed deposits not yet found, by
 *              bank total first, then payments total
 *   expenses   `expenseCandidates`: paid expenses not yet linked, per open
 *              outflow that has any
 *   payers     `suggestPayers` (docs/spec-payment-options.md §3.5, W.4): whose
 *              payment each open inflow not in a deposit or transfer proposal
 *              could be, from names on payments, notices, the unit in the
 *              text, payee memory and the amount. For those who may match
 *              deposits; without the feed's names for the ones who get none
 *              (core/server/utils/payer-suggestions.ts reads them in a second
 *              batch, which a missing names schema leaves empty)
 *
 * Who: the books view (`canReadFeed`) gets all three; a manager with
 * `billing` (`canMatchDeposits` only) gets the deposits, and each row as the
 * account, day and amount (never the feed's names). 403 for anyone else, 404
 * below Track, 409 before the bank schema. Deposits come only once the
 * receivables schema is on (RECEIVABLES_FIELDS); before it the list is empty.
 * Only feed rows dated on or after the books' start are proposed: uploaded
 * statement rows, rows before the start and accounts kept from statements
 * never are (spec-past-books §3).
 * One Directus request after the gate. Money in dollars.
 */
import { loanExpenseIds, loanExpenseSpec } from "#core/server/utils/loan-spending";
import { likelyPairKind, openTransferForPair } from "#core/shared/funds/sweep";
import { readSweepState } from "#core/server/utils/fund-sweep";
import { proposeTransferPairs } from "#core/shared/bank/pairing";
import { mayBeTransfer } from "#core/shared/bank/transfer-text";
import { proposeDepositMatches, type DepositFacts } from "#core/shared/bank/deposit-match";
import { expenseCandidates } from "#core/shared/bank/expense-match";
import { depositTotals } from "#core/shared/receivables/deposits";
import { operatingFundOf, type FundRow } from "#core/shared/funds/balances";
import { requireModule } from "#core/server/utils/addons";
import { receivablesFieldsOn } from "#core/server/utils/allocations";
import { readItemsBatch, type ReadSpec } from "#core/server/utils/directus-graphql";
import { readPayers } from "#core/server/utils/payer-suggestions";
import { FEED_ONLY, bankNum, bankOrgId, bankRefId, bankSpecs, bankViewerFrom, booksStartFrom, booksStartSpecs, guardBank, isBeforeStart, isStatementsAccount, transactionOut } from "#core/server/utils/bank";

/** Payments read to sum the deposits (as the deposits list caps them). */
const PAYMENT_CAP = 5000;

export default defineEventHandler(async (event) => {
  const orgId = await bankOrgId(event, getQuery(event).orgId);
  const viewer = await bankViewerFrom(event, orgId, (await readItemsBatch(bankSpecs(orgId))) as Record<string, any[]>);
  const { canReadFeed: books, canMatchDeposits, canMatch } = viewer.access;
  if (!books && !canMatchDeposits) throw createError({ statusCode: 403, statusMessage: "Bank matches are for the board and admins." });
  await requireModule(event, orgId, "bank_feed");

  const org = { organization: { _eq: orgId } };
  const depositsOn = receivablesFieldsOn();
  const specs: Record<string, ReadSpec> = {
    ...booksStartSpecs(orgId),
    accounts: { collection: "bank_accounts", fields: ["id", "name", "mask", "fund", "status"], filter: org, limit: -1 },
    open: {
      collection: "bank_transactions",
      fields: ["id", "account", "date", "amount", "name", "merchant", "category_hint", "pending", "removed_at", "match_kind", "note", "payee_key"],
      filter: { ...org, ...FEED_ONLY, match_kind: { _eq: "none" }, pending: { _eq: false }, removed_at: { _null: true } },
      sort: ["-date", "-id"],
      limit: -1,
    },
    ...(books
      ? {
          funds: { collection: "finance_funds", fields: ["id", "name", "kind", "status", "date_created"], filter: org, limit: -1 },
          expenses: {
            collection: "payment_expenses",
            fields: ["id", "title", "vendor", "amount", "status", "paid_date", "expense_date"],
            filter: { ...org, status: { _eq: "paid" } },
            limit: -1,
          },
          linked: { collection: "bank_transactions", fields: ["id", "expense"], filter: { ...org, match_kind: { _eq: "expense" } }, limit: -1 },
          loanPaid: loanExpenseSpec(orgId),
        }
      : {}),
    ...(depositsOn
      ? {
          deposits: {
            collection: "payment_deposits",
            fields: ["id", "status", "deposit_date", "bank_total", "bank_account", "reference"],
            filter: { ...org, status: { _eq: "closed" } },
            limit: -1,
          },
          found: { collection: "bank_transactions", fields: ["id", "deposit"], filter: { ...org, match_kind: { _eq: "deposit" } }, limit: -1 },
          payments: {
            collection: "payment_transactions",
            fields: ["id", "status", "amount", "deposit"],
            filter: { ...org, deposit: { _nnull: true } },
            limit: PAYMENT_CAP,
          },
        }
      : {}),
  };
  const read = (await guardBank(() => readItemsBatch(specs as any))) as Record<string, any[]>;

  // Rows of hidden accounts are out of the feed, so out of its matches.
  const accounts = new Map((read.accounts ?? []).filter((a) => a.status !== "hidden" && !isStatementsAccount(a)).map((a) => [String(a.id), a]));
  const start = booksStartFrom(read);
  const open = (read.open ?? []).filter((r) => accounts.has(bankRefId(r.account) ?? "") && !isBeforeStart(r, start));
  const byId = new Map(open.map((r) => [String(r.id), r]));
  const accountName = (id: string | null) => {
    const a = id ? accounts.get(id) : null;
    return a ? `${a.name ?? "Account"}${a.mask ? ` ••${a.mask}` : ""}` : null;
  };
  const rowOut = (r: Record<string, any>) =>
    books
      ? { ...transactionOut(r), accountName: accountName(bankRefId(r.account)) }
      : { id: r.id, account: bankRefId(r.account), accountName: accountName(bankRefId(r.account)), date: String(r.date).slice(0, 10), amount: bankNum(r.amount) };

  // ── Deposits ──
  let deposits: unknown[] = [];
  if (depositsOn && canMatchDeposits) {
    const taken = new Set((read.found ?? []).map((r) => bankRefId(r.deposit)).filter(Boolean));
    const paymentsOf = new Map<string, any[]>();
    for (const p of read.payments ?? []) {
      const id = bankRefId(p.deposit);
      if (id) paymentsOf.set(id, [...(paymentsOf.get(id) ?? []), p]);
    }
    const facts = new Map<string, DepositFacts & { reference: string | null }>();
    for (const d of read.deposits ?? []) {
      if (taken.has(String(d.id)) || !d.deposit_date) continue;
      const t = depositTotals(d, paymentsOf.get(String(d.id)) ?? []);
      facts.set(String(d.id), {
        id: String(d.id), status: String(d.status), depositDate: String(d.deposit_date).slice(0, 10), bankCents: t.bankCents, totalCents: t.totalCents,
        bankAccount: bankRefId(d.bank_account), reference: d.reference ?? null,
      });
    }
    deposits = proposeDepositMatches(open, [...facts.values()]).map((p) => {
      const d = facts.get(p.depositId)!;
      return {
        transaction: rowOut(byId.get(p.transactionId)!),
        deposit: { id: d.id, depositDate: d.depositDate, reference: d.reference, bankTotal: d.bankCents == null ? null : d.bankCents / 100, total: d.totalCents / 100 },
        on: p.on,
        days: p.days,
      };
    });
  }
  // ── Payers (W.4): open inflows in no deposit or transfer proposal ──
  const proposed = proposeTransferPairs(open.filter(mayBeTransfer) as any);
  const taken = new Set<string>([
    ...(deposits as Array<{ transaction: { id: string } }>).map((d) => String(d.transaction.id)),
    ...proposed.flatMap((p) => [p.outId, p.inId]),
  ]);
  const payers = canMatchDeposits ? await readPayers(orgId, open, { taken, books, rowOut }) : [];

  if (!books) return { viewer: { books, canMatch, canMatchDeposits }, transfers: [], deposits, expenses: [], payers };

  // ── Transfer pairs ──
  const funds = (read.funds ?? []) as FundRow[];
  const operating = operatingFundOf(funds);
  const fundOf = (accountId: string | null) => {
    const id = bankRefId(accountId ? accounts.get(accountId)?.fund : null) ?? operating;
    const f = funds.find((x) => x.id === id);
    return { id: id ?? null, name: f?.name ?? null };
  };
  const pairs = proposed.map((p) => {
    const out = byId.get(p.outId)!;
    const inn = byId.get(p.inId)!;
    const from = fundOf(bankRefId(out.account));
    const to = fundOf(bankRefId(inn.account));
    return { out: rowOut(out), in: rowOut(inn), amount: p.amountCents / 100, days: p.days, fromFund: from, toFund: to, sameFund: from.id === to.id };
  });
  // Two funds: confirming links a transfer already recorded, or asks what the money was, the likely answer picked (K-1).
  const sweep = pairs.some((p) => !p.sameFund) ? ((await readSweepState(orgId))?.input ?? null) : null;
  const transfers = pairs.map((p) => {
    if (p.sameFund) return { ...p, recorded: null, likelyKind: null };
    const funds = { fromFundId: p.fromFund.id!, toFundId: p.toFund.id!, amountCents: Math.round(p.amount * 100) };
    const recorded = sweep
      ? openTransferForPair(sweep.transfers, {
          ...funds, outAccountId: p.out.account!, inAccountId: p.in.account!, outDate: p.out.date!, inDate: p.in.date!, linkedTransferIds: sweep.linkedTransferIds,
        })
      : null;
    return { ...p, recorded: recorded ? recorded.id : null, likelyKind: recorded ? null : sweep ? likelyPairKind(sweep, funds) : ("fund_move" as const) };
  });

  // ── Expense candidates ──
  const linked = new Set([...(read.linked ?? []).map((r) => bankRefId(r.expense)), ...loanExpenseIds(read.loanPaid)].filter(Boolean));
  const free = (read.expenses ?? []).filter((e) => !linked.has(String(e.id)));
  const expenseById = new Map(free.map((e) => [String(e.id), e]));
  const expenses = open
    .map((r) => ({ r, candidates: expenseCandidates(r as any, free) }))
    .filter((x) => x.candidates.length)
    .map(({ r, candidates }) => ({
      transaction: rowOut(r),
      candidates: candidates.map((c) => {
        const e = expenseById.get(c.expenseId)!;
        return { id: c.expenseId, title: e.title ?? null, vendor: e.vendor ?? null, amount: bankNum(e.amount), date: String(e.paid_date ?? e.expense_date ?? "").slice(0, 10) || null, days: c.days };
      }),
    }));

  return { viewer: { books, canMatch, canMatchDeposits }, transfers, deposits, expenses, payers };
});
