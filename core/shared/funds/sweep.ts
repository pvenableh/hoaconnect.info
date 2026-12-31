/**
 * The guided sweep (docs/spec-fund-routing.md §6, package 6.3): for a
 * community without routed payouts, what each restricted fund is owed from
 * money already in the operating bank, the payments behind each number, and
 * the bank pair that settles it. Pure; integer cents.
 *
 * What is owed is never re-derived here:
 * - sweep (the default): `dueBetweenFunds`, fed only allocations whose money
 *   has reached the bank (`moneyInBank`);
 * - routed: `planRoutes`' `sweepItems` (§4.6, a closed fund's returned
 *   payment).
 *
 * It only ever proposes Operating → a restricted fund. The one other
 * direction is §4.6's returned payment: a closed fund (no next collections)
 * that holds Operating's money because a refund or return came after the
 * money had moved.
 *
 * Only bank moves count here (`kind`, bank-move.ts): a fund move neither
 * settles what is owed nor waits for it. I Moved It sets `date` while the row
 * is still open (the day it was moved); one proposed by hand has no date, and
 * no accounts, until it is recorded done or its bank rows are found.
 */
import { methodOf } from "../receivables/record";
import type { LoanMoneyRow } from "../loans/money";
import { dueBetweenFunds, type HoldingAccount } from "../bank/holdings";
import { cents } from "../money/charge-corrections";
import { isBankMove, type TransferKind } from "./bank-move";
import { planRoutes, type PlanRoutesInput } from "./routing";
import { returnedPaymentMoves } from "./route-read";

type Ref = string | { id: string } | null | undefined;
const refId = (r: Ref): string | null => (r == null ? null : typeof r === "string" ? r : (r.id ?? null));
const day = (d: string | null | undefined) => (d ? String(d).slice(0, 10) : null);

/** How far apart I Moved It and the bank's rows may be and still be the same move. */
export const PAIR_WINDOW_DAYS = 5;

const RESTRICTED: ReadonlySet<string> = new Set(["reserve", "special_assessment"]);
const OPEN: ReadonlySet<string> = new Set(["proposed", "approved"]);

export interface SweepFund {
  id: string;
  name?: string | null;
  kind: string;
  status?: string | null;
  opening_balance_date?: string | null;
}

export interface SweepBankAccount extends HoldingAccount {
  name?: string | null;
  mask?: string | null;
  receives_payments?: boolean | null;
}

export interface SweepAllocation {
  id: string;
  fund: Ref;
  kind: string;
  /** Dollars, as Directus returns it. */
  amount: unknown;
  date?: string | null;
  /** The bank account the money landed in; null reads as Operating. */
  account?: string | null;
  member?: { first_name?: string | null; last_name?: string | null } | null;
  transaction?: {
    id?: string | null;
    method?: string | null;
    /** Tells an offline row from before the method field (`manual_`, `offline_`) from an online one. */
    stripe_payment_intent_id?: string | null;
    payout?: { status?: string | null } | string | null;
    deposit?: { status?: string | null } | string | null;
  } | null;
}

export interface SweepTransfer {
  id: string;
  from_fund: Ref;
  to_fund: Ref;
  amount: unknown;
  status: string;
  date?: string | null;
  date_created?: string | null;
  source?: string | null;
  kind?: string | null;
  from_account?: Ref;
  to_account?: Ref;
}

export interface SweepInput {
  operatingFundId: string;
  funds: readonly SweepFund[];
  accounts: readonly SweepBankAccount[];
  allocations: readonly SweepAllocation[];
  expenses?: ReadonlyArray<{ id?: string; fund: Ref; amount: unknown; status?: string | null; paid_date?: string | null; expense_date?: string | null; account?: string | null }>;
  /** Bank loan money (`loanMoneyRows`). */
  loans: readonly LoanMoneyRow[];
  /** Every transfer that is not rejected or void. */
  transfers: readonly SweepTransfer[];
  /** Transfers that already have their bank rows. */
  linkedTransferIds?: readonly string[];
  /** Deposits are tracked: a check or cash counts once its deposit is closed. */
  deposits: boolean;
  /** Set for a community with routed payouts: only §4.6's sweep items apply. */
  routed?: PlanRoutesInput | null;
}

export interface SweepPayment {
  transactionId: string | null;
  name: string | null;
  date: string | null;
  /** This fund's part of it that the number counts. */
  cents: number;
}

export interface SweepWaiting {
  transferId: string;
  amountCents: number;
  movedOn: string | null;
  /** `bank`: the bank has not shown it yet; `approval`: only the board's decision is left. */
  stage: "bank" | "approval";
}

export interface SweepSuggestion {
  /** The restricted fund this is about. */
  fundId: string;
  fromFundId: string;
  toFundId: string;
  reason: "share_of_payments" | "returned_payment";
  /** Still owed, by done transfers only. */
  owedCents: number;
  /** A move already recorded and not yet done: nothing more is asked while it is open. */
  waiting: SweepWaiting | null;
  /** What the card asks to move now: 0 while one is waiting. */
  moveCents: number;
  /** The payments behind `owedCents`, oldest first. */
  payments: SweepPayment[];
  /** The part of `owedCents` no listed payment explains (an expense paid from the fund's account). */
  otherCents: number;
  since: string | null;
}

/**
 * Has this allocation's money reached the community's bank? An online payment:
 * only once its Stripe payout is `paid` (D-179: never ask to move money still
 * in Stripe). A check or cash: once deposited, where deposits are tracked. A
 * credit memo is not money. A row with no payment moves money already counted.
 */
export function moneyInBank(a: SweepAllocation, deposits: boolean): boolean {
  const t = a.transaction;
  if (!t) return true;
  if (t.method === "credit_memo") return false;
  // The webhook leaves an online payment's method empty (methodOf reads it as online).
  if (methodOf(t) === "online") return typeof t.payout === "object" && t.payout?.status === "paid";
  if (!deposits) return true;
  return typeof t.deposit === "object" && t.deposit?.status === "closed";
}

const nameOf = (m: SweepAllocation["member"]): string | null =>
  [m?.first_name, m?.last_name].filter(Boolean).join(" ").trim() || null;

interface Group {
  transactionId: string | null;
  name: string | null;
  date: string | null;
  cents: number;
}

/** One line per payment, this fund's net of it. */
function byPayment(rows: readonly SweepAllocation[]): Group[] {
  const out = new Map<string, Group>();
  for (const a of rows) {
    const key = a.transaction?.id ?? a.id;
    const g = out.get(key) ?? { transactionId: a.transaction?.id ?? null, name: null, date: null, cents: 0 };
    g.cents += cents(a.amount);
    g.name ??= nameOf(a.member);
    const d = day(a.date);
    if (d && (!g.date || d < g.date)) g.date = d;
    out.set(key, g);
  }
  return [...out.values()];
}

/**
 * The newest lines that add up to `owed` (earlier transfers settled the older
 * ones), returned oldest first with what they leave unexplained.
 */
function behind(groups: Group[], owed: number): { payments: SweepPayment[]; otherCents: number; since: string | null } {
  const newest = groups
    .filter((g) => g.cents > 0)
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || String(b.transactionId).localeCompare(String(a.transactionId)));
  const payments: SweepPayment[] = [];
  let left = owed;
  for (const g of newest) {
    if (left <= 0) break;
    const take = Math.min(g.cents, left);
    payments.push({ transactionId: g.transactionId, name: g.name, date: g.date, cents: take });
    left -= take;
  }
  payments.reverse();
  return { payments, otherCents: left, since: payments[0]?.date ?? null };
}

/** Open bank moves from `from` to `to`, whoever recorded them. */
function waitingFor(input: SweepInput, from: string, to: string): SweepWaiting | null {
  const linked = new Set(input.linkedTransferIds ?? []);
  const open = input.transfers
    .filter((t) => OPEN.has(t.status) && refId(t.from_fund) === from && refId(t.to_fund) === to && isBankMove(t))
    .sort((a, b) => String(a.date_created ?? "").localeCompare(String(b.date_created ?? "")) || a.id.localeCompare(b.id));
  const first = open[0];
  if (!first) return null;
  const seen = linked.has(first.id) || first.source === "bank_pair";
  const bankCanSee = !!refId(first.from_account) && !!refId(first.to_account);
  return {
    transferId: first.id,
    amountCents: open.reduce((s, t) => s + cents(t.amount), 0),
    // Proposed by hand and not seen at the bank: no day.
    movedOn: day(first.date ?? (first.source === "bank_pair" || seen ? first.date_created : null)),
    stage: !seen && bankCanSee ? "bank" : "approval",
  };
}

function suggestion(
  input: SweepInput,
  base: Pick<SweepSuggestion, "fundId" | "fromFundId" | "toFundId" | "reason" | "owedCents">,
  groups: Group[]
): SweepSuggestion {
  const waiting = waitingFor(input, base.fromFundId, base.toFundId);
  return { ...base, waiting, moveCents: waiting ? 0 : base.owedCents, ...behind(groups, base.owedCents) };
}

/** The refunds and returns of a fund, as positive lines. */
const takenBack = (rows: readonly SweepAllocation[], fundId: string, operatingFundId: string): Group[] =>
  byPayment(rows.filter((a) => (refId(a.fund) ?? operatingFundId) === fundId && (a.kind === "refund" || a.kind === "return"))).map((g) => ({
    ...g,
    cents: -g.cents,
  }));

/** Who holds whose money, counting only what has reached the bank (a community without routed payouts). */
function duesInBank(input: SweepInput, inBank: readonly SweepAllocation[]) {
  return dueBetweenFunds({
    operatingFundId: input.operatingFundId,
    accounts: input.accounts,
    allocations: inBank as never,
    expenses: (input.expenses ?? []) as never,
    loans: input.loans,
    transfers: input.transfers as never,
    funds: input.funds as never,
  });
}

/**
 * The likely kind of a bank pair nobody recorded (K-1), for the person who
 * confirms it to accept or change: a bank move when the sending fund's bank
 * holds at least that much of the receiving fund's money, else a fund move.
 * Moves the bank has already shown and the board has not decided are taken off
 * what is held: they are settling it.
 */
export function likelyPairKind(input: SweepInput, pair: { fromFundId: string; toFundId: string; amountCents: number }): TransferKind {
  const held = input.routed
    ? sweepSuggestions(input).find((s) => s.fromFundId === pair.fromFundId && s.toFundId === pair.toFundId)?.owedCents
    : duesInBank(input, input.allocations.filter((a) => moneyInBank(a, input.deposits))).find((d) => d.from === pair.fromFundId && d.to === pair.toFundId)?.amountCents;
  const linked = new Set(input.linkedTransferIds ?? []);
  const settling = input.transfers
    .filter((t) => OPEN.has(t.status) && isBankMove(t) && linked.has(t.id) && refId(t.from_fund) === pair.fromFundId && refId(t.to_fund) === pair.toFundId)
    .reduce((s, t) => s + cents(t.amount), 0);
  return (held ?? 0) - settling >= pair.amountCents ? "bank_move" : "fund_move";
}

/** Restricted funds in their own order, one suggestion each at most. */
export function sweepSuggestions(input: SweepInput): SweepSuggestion[] {
  const op = input.operatingFundId;
  const out: SweepSuggestion[] = [];

  if (input.routed) {
    // A done transfer the board made for a returned payment settles it in the routing figures
    // (the routed read already carries them since 6.2b; an input without them gets them here).
    const bankMoves = input.routed.bankMoves ?? returnedPaymentMoves({ operatingFundId: op, funds: input.routed.funds, transfers: input.transfers as never });
    const plan = planRoutes({ ...input.routed, bankMoves });
    for (const item of plan.sweepItems) {
      out.push(
        suggestion(
          input,
          { fundId: item.fromFundId, fromFundId: item.fromFundId, toFundId: item.toFundId, reason: "returned_payment", owedCents: item.cents },
          takenBack(input.allocations, item.fromFundId, op)
        )
      );
    }
    return out;
  }

  const inBank = input.allocations.filter((a) => moneyInBank(a, input.deposits));
  const dues = duesInBank(input, inBank);
  const due = (from: string, to: string) => dues.find((d) => d.from === from && d.to === to)?.amountCents ?? 0;
  const holderOf = new Map(
    input.accounts.filter((a) => a.status !== "hidden" && a.status !== "statements").map((a) => [a.id, refId(a.fund) ?? op])
  );

  for (const fund of input.funds) {
    if (fund.id === op || !RESTRICTED.has(fund.kind)) continue;
    const owed = due(op, fund.id);
    if (owed > 0) {
      const mine = inBank.filter((a) => refId(a.fund) === fund.id && holderOf.get(a.account ?? "") !== fund.id);
      out.push(suggestion(input, { fundId: fund.id, fromFundId: op, toFundId: fund.id, reason: "share_of_payments", owedCents: owed }, byPayment(mine)));
      continue;
    }
    if (fund.status !== "closed") continue;
    const back = takenBack(inBank, fund.id, op);
    const returned = Math.min(due(fund.id, op), back.reduce((s, g) => s + g.cents, 0));
    if (returned > 0) {
      out.push(suggestion(input, { fundId: fund.id, fromFundId: fund.id, toFundId: op, reason: "returned_payment", owedCents: returned }, back));
    }
  }
  return out;
}

/**
 * The feed account a fund's money is moved from or to: for Operating the one
 * that receives payments, else the first shown account holding the fund. Null
 * when the fund has none (then the bank cannot confirm the move).
 */
export function sweepAccountFor(accounts: readonly SweepBankAccount[], fundId: string, operatingFundId: string): SweepBankAccount | null {
  const mine = accounts
    .filter((a) => (a.status ?? "active") === "active" && (refId(a.fund) ?? operatingFundId) === fundId)
    .sort((a, b) => Number(b.receives_payments === true) - Number(a.receives_payments === true) || String(a.name ?? "").localeCompare(String(b.name ?? "")) || a.id.localeCompare(b.id));
  return mine[0] ?? null;
}

const daysApart = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;

/**
 * The recorded transfer a confirmed pair of bank rows is: a manual one, of
 * either kind, between the same two funds, of the same amount, that has no
 * rows yet. Its day is within five days of the pair's, and its accounts are
 * the pair's. One proposed by hand has no accounts; while it has no day
 * either, any pair from the day it was proposed on is it. An open one first,
 * then one that names the accounts, then the nearest day; else one already
 * recorded done (linking it keeps the same money from being recorded twice).
 * Null: the pair is its own transfer.
 */
export function openTransferForPair<T extends SweepTransfer>(
  transfers: readonly T[],
  pair: { outAccountId: string; inAccountId: string; fromFundId: string; toFundId: string; amountCents: number; outDate: string; inDate: string; linkedTransferIds?: readonly string[] }
): T | null {
  const linked = new Set(pair.linkedTransferIds ?? []);
  const byHand = (t: T) => !refId(t.from_account) && !refId(t.to_account);
  const gap = (t: T) => {
    const d = day(t.date ?? t.date_created);
    return d ? Math.min(daysApart(d, day(pair.outDate)!), daysApart(d, day(pair.inDate)!)) : Infinity;
  };
  const lastDay = [day(pair.outDate)!, day(pair.inDate)!].sort()[1]!;
  const inTime = (t: T) =>
    byHand(t) && !t.date && OPEN.has(t.status) ? !!t.date_created && day(t.date_created)! <= lastDay : gap(t) <= PAIR_WINDOW_DAYS;
  const found = transfers
    .filter(
      (t) =>
        t.source !== "bank_pair" &&
        (OPEN.has(t.status) || t.status === "done") &&
        !linked.has(t.id) &&
        (byHand(t) || (refId(t.from_account) === pair.outAccountId && refId(t.to_account) === pair.inAccountId)) &&
        refId(t.from_fund) === pair.fromFundId &&
        refId(t.to_fund) === pair.toFundId &&
        cents(t.amount) === pair.amountCents &&
        inTime(t)
    )
    .sort((a, b) => Number(a.status === "done") - Number(b.status === "done") || Number(byHand(a)) - Number(byHand(b)) || gap(a) - gap(b) || String(a.date_created ?? "").localeCompare(String(b.date_created ?? "")) || a.id.localeCompare(b.id));
  return found[0] ?? null;
}
