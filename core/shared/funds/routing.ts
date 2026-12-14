/**
 * Routed payouts: each fund's money to its own bank account, daily
 * (docs/spec-fund-routing.md §4). Pure; integer cents throughout.
 *
 * `planRoutes` answers "what leaves the Stripe balance today, to which
 * account, for which funds". 6.2b's daily job feeds it one batched read and
 * the connected account's `balance.available`; books rule 25 reruns it with
 * `availableCents: Infinity`.
 *
 * The rule, in order:
 *
 * 1. **Owed per fund** (§4.3): counted allocations − refunds and returns ±
 *    credit moves − what routed payouts already sent for the fund. Operating
 *    also carries the money that is not dues: Σ (convenience fee − Stripe fee
 *    − platform fee) over counted payments, less dispute fees and
 *    adjustments (`otherDebits`).
 * 2. **Owed per account** = Σ owed of the funds mapped to it. A fund with no
 *    account (or one mapped to a removed account) goes with the **default**
 *    account and is reported in `unmapped` (Operating itself is not
 *    reported: the default is its account).
 * 3. **Negative accounts** (a refund or return after the money left) are not
 *    a payout: they are `carried` and net against the account's next
 *    collections (§4.6). When the negative comes from a **closed** fund (no
 *    next collections), it also becomes a `sweepItems` entry for the board
 *    (N-2: a board-approved correction, never automatic).
 * 4. **Restricted first** (§1.3, D-173): funds are filled from the available
 *    balance in tiers — reserve and special assessment, then other, then
 *    Operating. Within a tier, the account with the most owed first, then
 *    the fund's oldest money, then id. Inside an account, a fund with a
 *    negative owed nets against its account-mates' positives, absorbed by the
 *    lowest tier first (Operating before other before restricted), so a
 *    negative never eats a restricted fund's money while Operating has some.
 * 5. **Held accounts**: an account that is `failing` or `pending`, or the
 *    default when there is none, receives nothing (D-175: never a silent fall
 *    back). Its money still takes its place in the fill, so it stays in the
 *    balance and nothing lower is paid with it (`held`).
 * 6. **Under $1.00** (Stripe's minimum): a route under 100 cents is not sent;
 *    it is `carried` (`under_minimum`) and waits. Its money is not given to
 *    another account.
 * 7. `notOurs` = the balance beyond Σ positive owed (test top-ups, money from
 *    before `fund_routing_from`): shown, never paid.
 *
 * Invariants (tests/shared/fund-routing.test.ts):
 * - Σ routes ≤ availableCents.
 * - Σ routes + Σ held + Σ under-minimum carried = min(available, Σ positive owed(a)).
 * - Every route's lines sum to its cents; no line exceeds its fund's owed.
 * - No Operating money is routed while a restricted fund is owed more than it got.
 *
 * What the caller decides (6.2b): which payments count (online, on this
 * Connect account, `succeeded`, created at or after `fund_routing_from`), and
 * the conversion of Directus rows (dollars) to the cents rows below.
 * `today` is the community's day: `routeDay(org, now)`.
 */
import { localIsoDate, orgTimeZone } from "../org-timezone";

export type RouteFundKind = "operating" | "reserve" | "special_assessment" | "other" | string;
export type PayoutAccountStatus = "pending" | "active" | "failing" | "removed" | string;

export interface RouteFund {
  id: string;
  kind: RouteFundKind;
  status?: "active" | "closed" | string | null;
  /** `finance_funds.payout_account`; null sends the fund with the default account. */
  payoutAccountId: string | null;
}

export interface RouteAccount {
  id: string;
  /** Stripe's `default_for_currency`. */
  isDefault: boolean;
  status: PayoutAccountStatus;
}

/** A counted payment (the caller has applied §4.2's filters). Fees in cents. */
export interface RoutePayment {
  id: string;
  /** `payment_transactions.available_on` (YYYY-MM-DD); null = not yet known, so not available. */
  availableOn: string | null;
  /** Paid by the owner on top of the dues; Operating's. */
  convenienceFeeCents: number;
  /** Stripe's fee, taken from the community's balance (direct charges). */
  stripeFeeCents: number;
  /** The platform's application fee, taken from the community's balance. */
  platformFeeCents: number;
}

/**
 * One allocation, in cents, signed as the ledger stores it:
 * - `payment` / `credit`: money in (a credit with no charge sits in Operating).
 *   Counted once its payment is available (`availableOn ≤ today`).
 * - `refund` (negative): counted on its date (it leaves the balance then).
 * - `return` (negative): a bank dispute that unbooked the payment, one row per
 *   fund the payment had; counted on its date.
 * - `credit_applied`: the pair a held credit makes when applied (−Operating,
 *   +the charge's fund); counted on its date. The pair sums to zero, so it
 *   only moves owed between funds.
 */
export interface RouteAlloc {
  paymentId: string;
  /** Null reads as Operating. */
  fundId: string | null;
  kind: "payment" | "credit" | "credit_applied" | "refund" | "return" | string;
  cents: number;
  /** YYYY-MM-DD. */
  date: string | null;
}

/**
 * Money that left (or, negative, came back to) the balance without being a
 * fund's dues: Operating's. `cents` positive = taken. A return Stripe debited
 * from the default bank account instead of the balance can be passed as a
 * negative adjustment so Operating's account is made whole.
 */
export interface RouteDebit {
  kind: "dispute_fee" | "adjustment" | "fee_refund" | string;
  cents: number;
  date: string | null;
}

/** A routed payout already made (`stripe_payouts` with `route_lines`). Failed and canceled ones do not count. */
export interface RouteSent {
  accountId: string;
  lines: Array<{ fundId: string; cents: number }>;
  status: string | null;
}

/**
 * Money moved between funds' banks outside Stripe that settles routing owed
 * (a done `fund_transfers` row the board made for a §4.6 sweep item):
 * `fromFundId`'s bank paid `toFundId`'s, so from's owed rises and to's falls.
 */
export interface RouteBankMove {
  fromFundId: string;
  toFundId: string;
  cents: number;
  date: string | null;
}

export interface PlanRoutesInput {
  operatingFundId: string;
  funds: RouteFund[];
  accounts: RouteAccount[];
  payments: RoutePayment[];
  allocations: RouteAlloc[];
  otherDebits?: RouteDebit[];
  sent?: RouteSent[];
  bankMoves?: RouteBankMove[];
  /** `balance.available` in USD cents. `Infinity` for the books check's "what is owed". */
  availableCents: number;
  /** The community's day, YYYY-MM-DD (`routeDay`). */
  today: string;
}

export interface RouteLine {
  fundId: string;
  cents: number;
}

export interface PlannedRoute {
  accountId: string;
  cents: number;
  /** Per fund; Σ lines = cents. A line may be negative (a fund's refund netted inside its account). */
  lines: RouteLine[];
}

export interface CarriedAmount {
  accountId: string;
  /** Negative: owed back by the account's funds; positive: an under-$1 route waiting. */
  cents: number;
  reason: "negative" | "under_minimum";
}

export interface HeldAmount {
  /** Null when the money belongs on the default account and there is none. */
  accountId: string | null;
  cents: number;
  reason: "failing" | "pending" | "no_default_account";
}

export interface SweepItem {
  /** The closed fund the returned payment came from. */
  fromFundId: string;
  /** Operating, which carried the return. */
  toFundId: string;
  cents: number;
  reason: "returned_payment";
}

export type RouteProblem =
  | { code: "unmapped_fund"; fundId: string }
  | { code: "unknown_fund"; fundId: string }
  | { code: "account_failing"; accountId: string; cents: number }
  | { code: "account_pending"; accountId: string; cents: number }
  | { code: "no_default_account"; cents: number }
  | { code: "short_balance"; owedCents: number; availableCents: number }
  | { code: "returned_no_next_collections"; fundId: string; cents: number };

export interface RoutePlan {
  routes: PlannedRoute[];
  carried: CarriedAmount[];
  held: HeldAmount[];
  /** Fund ids sent with the default account ("Roof assessment has no account: sent with Operating"). */
  unmapped: string[];
  sweepItems: SweepItem[];
  /** The balance beyond Σ positive owed: shown, never paid. 0 when the balance is short or Infinity. */
  notOurs: number;
  /** Owed per fund (after what was sent), for the funds page and books rule 25. */
  owedByFund: Record<string, number>;
  /** Owed per account (key `"default:none"` when there is no default account). */
  owedByAccount: Record<string, number>;
  problems: RouteProblem[];
}

/** Stripe's smallest payout. */
export const MIN_PAYOUT_CENTS = 100;
const NO_DEFAULT = "default:none";

const TIER_RESTRICTED = 0;
const TIER_OTHER = 1;
const TIER_OPERATING = 2;

function tierOf(fund: RouteFund | undefined, operatingFundId: string, fundId: string): number {
  if (fundId === operatingFundId) return TIER_OPERATING;
  const kind = fund?.kind;
  if (kind === "reserve" || kind === "special_assessment") return TIER_RESTRICTED;
  if (kind === "operating") return TIER_OPERATING;
  return TIER_OTHER;
}

const day = (d: string | null | undefined) => (d ? String(d).slice(0, 10) : null);
const onOrBefore = (d: string | null | undefined, today: string) => {
  const x = day(d);
  return x != null && x <= today;
};
/** Payouts whose lines no longer count (§4.8: the money is back in the balance). */
const NOT_SENT = new Set(["failed", "canceled"]);

/** The community's day for a run: its own clock, not the server's. */
export function routeDay(org: { timezone?: string | null } | null | undefined, now: Date): string {
  return localIsoDate(orgTimeZone(org), now);
}

/** `stripe_payouts.route_key` and the Stripe idempotency key: one routed payout per account per day. */
export function routeKey(orgId: string, runDate: string, accountId: string): string {
  return `route:${orgId}:${runDate}:${accountId}`;
}

/** The default account, if one is usable as the default (Stripe's `default_for_currency`, not removed). */
function defaultAccountOf(accounts: RouteAccount[]): RouteAccount | null {
  const cands = accounts.filter((a) => a.isDefault && a.status !== "removed");
  if (!cands.length) return null;
  return [...cands].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0] ?? null;
}

/** Plan today's routed payouts (spec §4.4). See the module comment for the rule. */
export function planRoutes(input: PlanRoutesInput): RoutePlan {
  const { operatingFundId, today } = input;
  const available = Math.max(0, input.availableCents);
  const fundsById = new Map(input.funds.map((f) => [f.id, f]));
  const accountsById = new Map(input.accounts.map((a) => [a.id, a]));
  const problems: RouteProblem[] = [];

  // 1. Owed per fund.
  const owed = new Map<string, number>();
  const oldest = new Map<string, string>();
  const add = (fundId: string, cents: number, date?: string | null) => {
    owed.set(fundId, (owed.get(fundId) ?? 0) + cents);
    const d = day(date);
    if (cents > 0 && d) {
      const cur = oldest.get(fundId);
      if (!cur || d < cur) oldest.set(fundId, d);
    }
  };
  if (!owed.has(operatingFundId)) owed.set(operatingFundId, 0);

  const availablePayments = new Map<string, RoutePayment>();
  for (const p of input.payments) if (onOrBefore(p.availableOn, today)) availablePayments.set(p.id, p);

  for (const a of input.allocations) {
    const fundId = a.fundId ?? operatingFundId;
    const cents = Math.trunc(a.cents);
    if (a.kind === "payment" || a.kind === "credit") {
      const p = availablePayments.get(a.paymentId);
      if (!p) continue;
      add(fundId, cents, p.availableOn);
    } else {
      if (!onOrBefore(a.date, today)) continue;
      add(fundId, cents, a.date);
    }
  }
  for (const p of availablePayments.values()) {
    add(operatingFundId, Math.trunc(p.convenienceFeeCents) - Math.trunc(p.stripeFeeCents) - Math.trunc(p.platformFeeCents), p.availableOn);
  }
  for (const d of input.otherDebits ?? []) {
    if (!onOrBefore(d.date, today)) continue;
    add(operatingFundId, -Math.trunc(d.cents), d.date);
  }
  for (const m of input.bankMoves ?? []) {
    if (!onOrBefore(m.date, today)) continue;
    add(m.fromFundId, Math.trunc(m.cents));
    add(m.toFundId, -Math.trunc(m.cents));
  }
  for (const s of input.sent ?? []) {
    if (NOT_SENT.has(String(s.status ?? ""))) continue;
    for (const l of s.lines) add(l.fundId, -Math.trunc(l.cents));
  }

  // 2. Account per fund. Every active fund is placed (so an unmapped one is
  // reported even before it has money), and every fund with money.
  const def = defaultAccountOf(input.accounts);
  const unmapped: string[] = [];
  const accountOfFund = new Map<string, string>();
  const placed = new Set<string>([...owed.keys(), ...input.funds.filter((f) => (f.status ?? "active") !== "closed").map((f) => f.id)]);
  for (const fundId of placed) {
    if (!owed.has(fundId)) owed.set(fundId, 0);
    const fund = fundsById.get(fundId);
    if (!fund && fundId !== operatingFundId) problems.push({ code: "unknown_fund", fundId });
    const mapped = fund?.payoutAccountId ? accountsById.get(fund.payoutAccountId) : undefined;
    if (mapped && mapped.status !== "removed") {
      accountOfFund.set(fundId, mapped.id);
      continue;
    }
    accountOfFund.set(fundId, def?.id ?? NO_DEFAULT);
    // Operating's account is the default by design; a closed fund is reported only while it is owed something.
    const closed = (fund?.status ?? "active") === "closed";
    if (fundId !== operatingFundId && (!closed || (owed.get(fundId) ?? 0) !== 0)) {
      unmapped.push(fundId);
      problems.push({ code: "unmapped_fund", fundId });
    }
  }
  unmapped.sort();

  const fundsOfAccount = new Map<string, string[]>();
  for (const [fundId, acc] of accountOfFund) {
    const list = fundsOfAccount.get(acc) ?? [];
    list.push(fundId);
    fundsOfAccount.set(acc, list);
  }
  const owedByAccount = new Map<string, number>();
  for (const [acc, fs] of fundsOfAccount) owedByAccount.set(acc, fs.reduce((s, f) => s + (owed.get(f) ?? 0), 0));

  const tier = (fundId: string) => tierOf(fundsById.get(fundId), operatingFundId, fundId);

  // 3. Negative accounts: carried; a closed fund's share becomes a sweep item.
  const carried: CarriedAmount[] = [];
  const sweepItems: SweepItem[] = [];
  const operatingAccount = accountOfFund.get(operatingFundId);
  for (const [acc, total] of owedByAccount) {
    if (total >= 0) continue;
    carried.push({ accountId: acc, cents: total, reason: "negative" });
    if (acc === operatingAccount) continue;
    let short = -total;
    const closedNeg = (fundsOfAccount.get(acc) ?? [])
      .filter((f) => (fundsById.get(f)?.status ?? "active") === "closed" && (owed.get(f) ?? 0) < 0)
      .sort((a, b) => (owed.get(a) ?? 0) - (owed.get(b) ?? 0) || (a < b ? -1 : 1));
    for (const f of closedNeg) {
      if (short <= 0) break;
      const cents = Math.min(-(owed.get(f) ?? 0), short);
      sweepItems.push({ fromFundId: f, toFundId: operatingFundId, cents, reason: "returned_payment" });
      problems.push({ code: "returned_no_next_collections", fundId: f, cents });
      short -= cents;
    }
  }

  // 4. Inside each positive account, net negatives against positives (lowest tier absorbs first).
  type Slot = { fundId: string; accountId: string; effective: number; absorbed: number };
  const slots: Slot[] = [];
  const negativesOf = new Map<string, Array<{ fundId: string; cents: number }>>();
  for (const [acc, fs] of fundsOfAccount) {
    if ((owedByAccount.get(acc) ?? 0) <= 0) continue;
    const pos = fs.filter((f) => (owed.get(f) ?? 0) > 0);
    const neg = fs.filter((f) => (owed.get(f) ?? 0) < 0).map((f) => ({ fundId: f, cents: owed.get(f) ?? 0 }));
    negativesOf.set(acc, neg);
    let toAbsorb = -neg.reduce((s, n) => s + n.cents, 0);
    const absorbOrder = [...pos].sort((a, b) => tier(b) - tier(a) || (a < b ? -1 : 1));
    const absorbed = new Map<string, number>();
    for (const f of absorbOrder) {
      if (toAbsorb <= 0) break;
      const take = Math.min(owed.get(f) ?? 0, toAbsorb);
      absorbed.set(f, take);
      toAbsorb -= take;
    }
    for (const f of pos) {
      const ab = absorbed.get(f) ?? 0;
      const effective = (owed.get(f) ?? 0) - ab;
      slots.push({ fundId: f, accountId: acc, effective, absorbed: ab });
    }
  }

  // 5. Fill from the balance: restricted, then other, then Operating.
  slots.sort((a, b) => {
    const t = tier(a.fundId) - tier(b.fundId);
    if (t) return t;
    const oa = owedByAccount.get(a.accountId) ?? 0;
    const ob = owedByAccount.get(b.accountId) ?? 0;
    if (oa !== ob) return ob - oa;
    if (a.accountId !== b.accountId) return a.accountId < b.accountId ? -1 : 1;
    const da = oldest.get(a.fundId) ?? "9999-12-31";
    const db = oldest.get(b.fundId) ?? "9999-12-31";
    if (da !== db) return da < db ? -1 : 1;
    return a.fundId < b.fundId ? -1 : a.fundId > b.fundId ? 1 : 0;
  });
  let left = available;
  const paid = new Map<string, number>();
  for (const s of slots) {
    const pay = Math.min(s.effective, left);
    paid.set(s.fundId, pay);
    left -= pay;
  }

  // 6. Group by account: routes, held, under the minimum.
  const routes: PlannedRoute[] = [];
  const held: HeldAmount[] = [];
  const accountOrder: string[] = [];
  for (const s of slots) if (!accountOrder.includes(s.accountId)) accountOrder.push(s.accountId);
  for (const acc of accountOrder) {
    const accSlots = slots.filter((s) => s.accountId === acc);
    const pay = accSlots.reduce((sum, s) => sum + (paid.get(s.fundId) ?? 0), 0);
    if (pay <= 0) continue;
    const account = accountsById.get(acc);
    const holdReason: HeldAmount["reason"] | null =
      acc === NO_DEFAULT ? "no_default_account" : account?.status === "failing" ? "failing" : account?.status === "active" ? null : "pending";
    if (holdReason) {
      held.push({ accountId: acc === NO_DEFAULT ? null : acc, cents: pay, reason: holdReason });
      if (holdReason === "failing") problems.push({ code: "account_failing", accountId: acc, cents: pay });
      else if (holdReason === "pending") problems.push({ code: "account_pending", accountId: acc, cents: pay });
      continue;
    }
    if (pay < MIN_PAYOUT_CENTS) {
      carried.push({ accountId: acc, cents: pay, reason: "under_minimum" });
      continue;
    }
    // Lines: each positive fund's pay plus what it absorbed; the absorbed negatives in full.
    const lines: RouteLine[] = [];
    for (const s of accSlots) {
      const c = (paid.get(s.fundId) ?? 0) + s.absorbed;
      if (c !== 0) lines.push({ fundId: s.fundId, cents: c });
    }
    for (const n of negativesOf.get(acc) ?? []) lines.push({ fundId: n.fundId, cents: n.cents });
    routes.push({ accountId: acc, cents: pay, lines });
  }

  if (!def) problems.push({ code: "no_default_account", cents: held.filter((h) => h.reason === "no_default_account").reduce((t, h) => t + h.cents, 0) });
  const owedPositive = [...owedByAccount.values()].reduce((s, v) => s + Math.max(0, v), 0);
  if (owedPositive > available) problems.push({ code: "short_balance", owedCents: owedPositive, availableCents: available });
  const notOurs = Number.isFinite(available) ? Math.max(0, available - owedPositive) : 0;

  return {
    routes,
    carried,
    held,
    unmapped,
    sweepItems,
    notOurs,
    owedByFund: Object.fromEntries(owed),
    owedByAccount: Object.fromEntries(owedByAccount),
    problems,
  };
}
