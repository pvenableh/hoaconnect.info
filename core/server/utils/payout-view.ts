/**
 * What the payout list and a payout's record answer (docs/spec-payments-desk.md
 * §7.3): the payout, the bank row it is matched to (read from the row's side:
 * a match Plaid removed is gone) or the rows it could be. A candidate is the
 * account, day and amount only, never the feed's names (as deposits are).
 * Candidates are feed rows dated on or after the books' start, on accounts not
 * kept from statements (spec-past-books §3).
 */
import { payoutCandidates } from "#core/shared/bank/payout-match";
import { weightedShares } from "#core/shared/billing/split";
import { stripeHeld } from "#core/shared/billing/stripe-held";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { ORG_GATE_KEY } from "#core/server/utils/addons";
import { FEED_ONLY, bankNum, bankRefId, booksStartFrom, booksStartSpecs, isBeforeStart, isStatementsAccount } from "#core/server/utils/bank";
import { bankAccountPhrase } from "#core/shared/ledger/entries";
import { refId, routeLinesOf, storedDebitsOf } from "#core/shared/funds/route-read";
import { distinctPayoutLabels, payoutAccountLabel } from "#core/shared/funds/payout-accounts";

export const PAYOUT_FIELDS = [
  "id", "stripe_payout_id", "stripe_account", "amount", "status", "arrival_date", "automatic", "destination_last4", "bank_account",
  "gross", "fees", "refunds", "other", "items", "items_read_at", "failure_message", "livemode",
  "payout_account", "route_key", "route_lines",
] as const;

/** A routed payout's lines in words: "Reserve savings $1,280.04" (spec-fund-routing §4.7). */
export function routedLinesOf(p: Record<string, any>, read: Record<string, any[]>): Array<{ fundId: string; name: string; amount: number }> {
  if (!p.route_key) return [];
  const names = new Map((read.funds ?? []).map((f) => [String(f.id), String(f.name ?? "Fund")]));
  return routeLinesOf(p.route_lines).map((l) => ({ fundId: l.fundId, name: names.get(l.fundId) ?? "A fund", amount: l.cents / 100 }));
}

/** The accounts and the bank rows a payout read needs: the open inflows and the rows matched to payouts. */
export function payoutBankSpecs(orgId: string): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  return {
    ...booksStartSpecs(orgId),
    accounts: { collection: "bank_accounts", fields: ["id", "name", "mask", "status", "receives_payments"], filter: org, limit: -1 },
    // Routed payouts (6.2b) name their funds, and the payout account they went to (6.5).
    funds: { collection: "finance_funds", fields: ["id", "name"], filter: org, limit: -1 },
    payoutAccounts: { collection: "payout_accounts", fields: ["id", "last4", "bank_name", "bank_account", "is_default", "date_created"], filter: org, limit: -1 },
    open: {
      collection: "bank_transactions",
      fields: ["id", "account", "date", "amount", "pending", "removed_at", "match_kind"],
      filter: { ...org, ...FEED_ONLY, match_kind: { _eq: "none" }, pending: { _eq: false }, removed_at: { _null: true }, amount: { _gt: 0 } },
      sort: ["-date", "-id"],
      limit: -1,
    },
    matched: { collection: "bank_transactions", fields: ["id", "account", "date", "payout"], filter: { ...org, match_kind: { _eq: "payout" } }, limit: -1 },
  };
}

/**
 * The reads "With Stripe now" adds to the list's batch (spec-payout-clarity §5.1):
 * the online payments Stripe took money for, their refunds and returns, and the
 * last routed run's stored Stripe debits.
 */
export function heldSpecs(orgId: string): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  return {
    heldTransactions: {
      collection: "payment_transactions",
      fields: [
        "id", "status", "method", "amount", "net_amount", "stripe_fee", "platform_fee", "available_on",
        "stripe_payment_intent_id", "stripe_charge_id", "stripe_payment_method", "qbo_id", "date_created", "payout",
      ],
      filter: { ...org, stripe_charge_id: { _nnull: true } },
      limit: -1,
    },
    heldAllocations: {
      collection: "payment_allocations",
      fields: ["id", "transaction", "kind", "amount", "date", "refund_ref"],
      filter: { ...org, kind: { _in: ["refund", "return"] } },
      limit: -1,
    },
    heldRun: { collection: "route_runs", fields: ["id", "plan", "date_created"], filter: { ...org, status: { _neq: "dry" } }, sort: ["-date_created"], limit: 1 },
  };
}

/** What Stripe holds today, in dollars, each payout on its way named as its row is. */
export function heldOut(read: Record<string, any[]>, now = new Date()) {
  const timeZone = orgTimeZone((read[ORG_GATE_KEY]?.[0] ?? null) as { timezone?: string | null } | null);
  const stored = storedDebitsOf(read.heldRun?.[0]?.plan);
  const held = stripeHeld(
    {
      transactions: (read.heldTransactions ?? []) as never,
      allocations: (read.heldAllocations ?? []) as never,
      payouts: (read.payouts ?? []) as never,
      debits: stored.debits,
      stripeRead: stored.read,
    },
    { asOf: localIsoDate(timeZone, now), timeZone },
  );
  const rows = new Map((read.payouts ?? []).map((p) => [String(p.id), p]));
  return {
    withStripeNow: held.withStripeNowCents / 100,
    readyToSend: held.readyToSendCents / 100,
    notYetReleased: held.notYetReleasedCents / 100,
    readyBy: held.readyBy,
    onItsWay: held.onItsWay.map((w) => ({
      amount: w.cents / 100,
      accountName: rows.has(w.payoutId) ? payoutOut(rows.get(w.payoutId)!, read).accountName : null,
      arrivalDate: w.arrivalDate,
    })),
  };
}

/**
 * An itemised automatic payout as a sum: how many payments, what they came to,
 * the fees, and anything else in it. Null without the payments read, for a
 * routed payout, or before the items are listed.
 */
function payoutSum(p: Record<string, any>, read: Record<string, any[]>) {
  if (!read.heldTransactions || p.route_key || p.automatic === false || !p.items_read_at) return null;
  const payments = read.heldTransactions.filter((t) => bankRefId(t.payout) === String(p.id)).length;
  if (!payments) return null;
  return { payments, gross: bankNum(p.gross) ?? 0, fees: bankNum(p.fees) ?? 0, refunds: bankNum(p.refunds) ?? 0, other: bankNum(p.other) ?? 0 };
}

/** The payout accounts' labels, alike ones told apart as on the fund map (6.5). */
function payoutLabels(read: Record<string, any[]>): Map<string, string> {
  return distinctPayoutLabels(
    (read.payoutAccounts ?? []).map((a) => ({ id: String(a.id), label: payoutAccountLabel(a), isDefault: !!a.is_default, dateCreated: a.date_created ?? null })),
  );
}

export function payoutOut(p: Record<string, any>, read: Record<string, any[]>) {
  const accounts = new Map((read.accounts ?? []).filter((a) => a.status !== "hidden" && !isStatementsAccount(a)).map((a) => [String(a.id), a]));
  const start = booksStartFrom(read);
  const nameOf = (id: string | null) => {
    const a = id ? accounts.get(id) : null;
    return a ? bankAccountPhrase(a) : null;
  };
  const row = (read.matched ?? []).find((r) => bankRefId(r.payout) === String(p.id));
  const receiving = [...accounts.values()].filter((a) => a.receives_payments).map((a) => String(a.id));
  const open = (read.open ?? []).filter((r) => accounts.has(bankRefId(r.account) ?? "") && !isBeforeStart(r, start));
  const accountId = bankRefId(row?.account) ?? bankRefId(p.bank_account);
  // A routed payout knows its account; the last-4 guess behind `bank_account` cannot tell two banks
  // ending alike apart (two Stripe test banks both end 6789: 6.5's walk named Reserve's payout "Walk checking").
  const routedTo = p.route_key ? (read.payoutAccounts ?? []).find((a) => String(a.id) === refId(p.payout_account)) : null;
  // Unlinked, it reads as the map reads it: two banks alike told apart ("· added Dec 14").
  const routedName = routedTo ? (nameOf(refId(routedTo.bank_account)) ?? payoutLabels(read).get(String(routedTo.id)) ?? payoutAccountLabel(routedTo)) : null;
  return {
    id: String(p.id),
    stripePayoutId: p.stripe_payout_id ?? null,
    amount: bankNum(p.amount) ?? 0,
    status: p.status ?? "pending",
    arrivalDate: p.arrival_date ? String(p.arrival_date).slice(0, 10) : null,
    automatic: p.automatic !== false,
    accountName: routedName ?? nameOf(accountId) ?? (p.destination_last4 ? `Account ••${p.destination_last4}` : null),
    failureMessage: p.failure_message ?? null,
    itemsRead: !!p.items_read_at,
    /** Made by the routed-payouts job: what it carried per fund (6.2b). */
    routed: !!p.route_key,
    sum: payoutSum(p, read),
    lines: routedLinesOf(p, read),
    matched: row ? { transactionId: String(row.id), date: String(row.date).slice(0, 10) } : null,
    candidates: row
      ? []
      : payoutCandidates(p as any, open as any[], receiving).map((r: any) => ({
          transactionId: String(r.id),
          date: String(r.date).slice(0, 10),
          amount: bankNum(r.amount) ?? 0,
          accountName: nameOf(bankRefId(r.account)),
        })),
  };
}

const c = (v: unknown) => Math.round((Number(v) || 0) * 100);

/**
 * The payments inside a payout, each with what it paid and the fee taken from
 * it, and what each fund received after fees (each payment's net split across
 * its funds in proportion to what it put in each).
 */
export function payoutPayments(txs: ReadonlyArray<Record<string, any>>, allocations: ReadonlyArray<Record<string, any>>) {
  const byTx = new Map<string, Array<Record<string, any>>>();
  for (const a of allocations) {
    const id = bankRefId(a.transaction);
    if (id) byTx.set(id, [...(byTx.get(id) ?? []), a]);
  }
  const funds = new Map<string, { name: string; cents: number }>();
  const payments = txs.map((t) => {
    const lines = byTx.get(String(t.id)) ?? [];
    const grossCents = c(t.amount);
    const feeCents = c(t.stripe_fee) + c(t.platform_fee);
    const perFund = new Map<string, { name: string; cents: number }>();
    for (const l of lines) {
      const fundId = bankRefId(l.fund) ?? "";
      const held = perFund.get(fundId) ?? { name: l.fund?.name ?? "Fund", cents: 0 };
      held.cents += c(l.amount);
      perFund.set(fundId, held);
    }
    const parts = [...perFund.entries()].filter(([, f]) => f.cents > 0);
    const shares = parts.length ? weightedShares(grossCents - feeCents, parts.map(([, f]) => f.cents)) : [];
    parts.forEach(([id, f], i) => {
      const sum = funds.get(id) ?? { name: f.name, cents: 0 };
      sum.cents += shares[i]!;
      funds.set(id, sum);
    });
    const titles = [...new Set(lines.map((l) => (l.payment_request ? String(l.payment_request.title ?? "Charge") : "Held as credit")))];
    return {
      id: String(t.id),
      household: [t.member?.first_name, t.member?.last_name].filter(Boolean).join(" ") || "Household",
      unit: t.unit?.unit_number ? `Unit ${t.unit.unit_number}` : null,
      what: titles.join(", ") || "Payment",
      funds: parts.map(([, f]) => f.name),
      gross: grossCents / 100,
      fee: feeCents / 100,
    };
  });
  return { payments, funds: [...funds.values()].map((f) => ({ name: f.name, amount: f.cents / 100 })) };
}
