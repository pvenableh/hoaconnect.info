/**
 * Where an owner is told a fund's money is kept (docs/spec-fund-routing.md §7,
 * package 6.4): one plain sentence and the day it last got there. Pure.
 *
 * Owners never see bank details (N-5): nothing here takes or returns a bank
 * name, a number or a Stripe id. Of the account only its kind is said, in
 * words.
 */

export interface KeptIn {
  text: string;
  /** What `date` is the day of; null with no date. */
  dateLabel: "last arrived" | "last moved" | null;
  /** YYYY-MM-DD. */
  date: string | null;
}

type Ref = string | { id?: unknown } | null | undefined;
const refId = (r: Ref): string | null => (r == null ? null : typeof r === "object" ? (r.id == null ? null : String(r.id)) : String(r) || null);
const day = (d: unknown): string | null => (d ? String(d).slice(0, 10) : null);
const latest = (days: Array<string | null>): string | null => days.reduce<string | null>((a, b) => (b && (!a || b > a) ? b : a), null);

/** The kinds whose money the guided sweep asks the board to move (core/shared/funds/sweep.ts). */
const SWEPT: ReadonlySet<string> = new Set(["reserve", "special_assessment"]);

const WITH_OPERATING = "Kept with the operating account";

export interface KeptInFund {
  id: string;
  kind: string;
}

/** What routed payouts need: the fund map, the accounts' state and the payouts that arrived. */
export interface KeptInRouted {
  funds: ReadonlyArray<{ id: string; payout_account?: Ref }>;
  accounts: ReadonlyArray<{
    id: string;
    status?: string | null;
    is_default?: boolean | null;
    bank_account?: { subtype?: string | null } | string | null;
  }>;
  /** `stripe_payouts` rows with `route_lines` and status `paid`. */
  payouts: ReadonlyArray<{ route_lines?: unknown; arrival_date?: string | null; status?: string | null }>;
}

export interface KeptInInput {
  operatingFundId: string | null;
  /** Done transfers. */
  transfers: ReadonlyArray<{ from_fund?: Ref; to_fund?: Ref; status?: string | null; date?: string | null }>;
  /** Set only for a community with routed payouts; absent: the guided sweep. */
  routed?: KeptInRouted | null;
}

const lastArrived = (payouts: KeptInRouted["payouts"], fundId: string): string | null =>
  latest(
    payouts
      .filter(
        (p) =>
          p.status === "paid" &&
          Array.isArray(p.route_lines) &&
          p.route_lines.some((l: any) => String(l?.fund ?? l?.fundId ?? "") === fundId && Number(l?.cents) > 0)
      )
      .map((p) => day(p.arrival_date))
  );

const dated = (text: string, dateLabel: "last arrived" | "last moved", date: string | null): KeptIn => ({
  text,
  dateLabel: date ? dateLabel : null,
  date,
});

export function keptIn(fund: KeptInFund, input: KeptInInput): KeptIn {
  const op = input.operatingFundId;
  const routed = input.routed;

  if (fund.id === op) {
    const text = "Kept in the operating account";
    return routed ? dated(text, "last arrived", lastArrived(routed.payouts, fund.id)) : { text, dateLabel: null, date: null };
  }

  if (routed) {
    const accountOf = (id: string | null) => refId(routed.funds.find((f) => f.id === id)?.payout_account);
    const mine = accountOf(fund.id);
    const account = routed.accounts.find((a) => a.id === mine);
    // Not mapped, sent with Operating, or an account that can't be paid right now.
    if (!account || account.status !== "active" || account.is_default === true || account.id === accountOf(op)) {
      return { text: WITH_OPERATING, dateLabel: null, date: null };
    }
    const subtype = typeof account.bank_account === "object" ? String(account.bank_account?.subtype ?? "").toLowerCase() : "";
    const kind = subtype === "savings" || subtype === "checking" ? subtype : "bank";
    // Another fund sharing the account: apart from operating money, but not on its own.
    const shared = routed.funds.some((f) => f.id !== fund.id && f.id !== op && refId(f.payout_account) === account.id);
    const text = shared ? `Kept in a separate ${kind} account` : `Kept in its own ${kind} account`;
    return dated(text, "last arrived", lastArrived(routed.payouts, fund.id));
  }

  const moves = input.transfers.filter((t) => t.status === "done" && refId(t.to_fund) === fund.id && refId(t.from_fund) === op);
  if (!SWEPT.has(fund.kind) && !moves.length) return { text: WITH_OPERATING, dateLabel: null, date: null };
  return dated("Kept in the operating account until the board moves it", "last moved", latest(moves.map((t) => day(t.date))));
}
