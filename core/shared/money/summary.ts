/**
 * The Money hub's numbers (docs/spec-payments-exact.md §6). Pure: the route
 * reads once and hands the rows here; the screen opens each figure's rows.
 *
 * Money comes from `payment_allocations`, not from charges, so a partial
 * payment shows the day it was made and a refund takes itself back out:
 *   collected    payment + credit_applied (the charge side) less refund rows
 *                dated this month. Never a convenience fee (it is never
 *                allocated), never a `credit` line, never the credit side of a
 *                credit_applied, never a payment still pending or failed, and
 *                never a test-mode row in a live community (or the reverse).
 *   billed       charges due this month, not canceled.
 *   rate         what has been collected toward those charges, over billed.
 *   outstanding  `amount_remaining` of the open charges, by fund.
 *
 * "This month" is the community's month: `today` is its wall-clock day
 * (localIsoDate), and allocation and due dates are calendar days.
 */
import { modeOfRow } from "../billing/stripe-mode";
import { calendarDayOf } from "../calendar-day";
import { cents, fromCents } from "./charge-corrections";
import { isCreditMemo } from "../funds/balances";
import { countsInBalance } from "../quickbooks/owner-view";

export interface SummaryAllocation {
  id: string;
  kind: string;
  amount: unknown;
  date?: string | null;
  payment_request?: string | null;
  /** The transaction this row sits under: its status and mode. Absent = not asked. */
  transaction?: { status?: string | null; livemode?: boolean | null; method?: string | null } | null;
}

export interface SummaryCharge {
  id: string;
  status?: string | null;
  due_date?: string | null;
  amount?: unknown;
  amount_remaining?: unknown;
  amount_paid?: unknown;
  fund?: string | null;
  request_type?: string | null;
  /** "quickbooks" = the mirror's charge; anything else was made in the app. */
  source?: unknown;
}

export interface SummaryFund {
  id: string;
  name?: string | null;
  kind?: string | null;
}

export interface Figure {
  /** Dollars. */
  amount: number;
  /** The rows this number is made of, so the screen can open them. */
  ids: string[];
}

export interface MoneySummary {
  /** "2026-12" and its first and last day, in the community's calendar. */
  month: { key: string; start: string; end: string };
  collected: Figure & { /** Allocation rows. */ rows: "allocations" };
  /** Collected by community month, oldest first, ending with this month (B.2 C1: Home's tile and sparkline). */
  months: Array<{ key: string; label: string; amount: number }>;
  billed: Figure & { rows: "charges" };
  rate: {
    /** Whole percent, or null when nothing is billed. */
    percent: number | null;
    collected: number;
    billed: number;
    /** Allocation rows toward the charges due this month, and those charges. */
    allocationIds: string[];
    chargeIds: string[];
  };
  outstanding: Figure & {
    rows: "charges";
    byFund: Array<Figure & { fundId: string | null; name: string }>;
  };
}

/** Allocation kinds that are money in or out: a `credit` line is held, not collected. */
const MOVES_MONEY = new Set(["payment", "credit_applied", "refund"]);
/** A transaction whose money has settled. Pending and failed ones book nothing. */
const SETTLED = new Set(["succeeded", "refunded"]);
/** A draft is not owed yet; paid and canceled are not owed any more. */
const NOT_OWED = new Set(["paid", "canceled", "draft"]);

/**
 * What one charge still owes, in cents: `amount_remaining` when the row has
 * one, else amount less amount paid. The one owed amount every outstanding
 * caller reads (spec-one-set-of-books O1).
 */
export function owedCents(c: { amount?: unknown; amount_paid?: unknown; amount_remaining?: unknown }): number {
  return c.amount_remaining != null ? cents(c.amount_remaining) : cents(c.amount) - cents(c.amount_paid);
}

/**
 * The charges that are owed now: not paid, canceled or a draft, still owing
 * something, and, while QuickBooks leads (`leads`), only the ones the mirror
 * made (the app's own would count twice). A row the owner's read marked
 * `counted: false` stays out too. The one open filter outstanding, aging,
 * Home, the owner's balance and the member panels share.
 */
export function openCharges<C extends { status?: unknown; source?: unknown; amount?: unknown; amount_paid?: unknown; amount_remaining?: unknown }>(
  charges: readonly C[],
  opts: { leads?: boolean } = {},
): C[] {
  return (charges ?? []).filter(
    (c) =>
      !NOT_OWED.has(String(c.status ?? "")) &&
      (c as { counted?: unknown }).counted !== false &&
      countsInBalance(opts.leads === true, c) &&
      owedCents(c) > 0,
  );
}

/** "2026-12" → first and last calendar day. */
export function monthBounds(today: string): { key: string; start: string; end: string } {
  const [y, m] = today.split("-").map(Number) as [number, number];
  const key = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { key, start: `${key}-01`, end: `${key}-${String(last).padStart(2, "0")}` };
}

const inMonth = (day: string | null, key: string) => !!day && day.slice(0, 7) === key;

/**
 * Is this allocation row real money in this community? The one rule collected
 * and income share (spec-one-set-of-books I1): its transaction settled (pending
 * and failed book nothing), it is not a credit memo (D-28), and a Stripe row is
 * this community's mode. A row that never said (a check, a mirror, a read with
 * no `transaction`) follows the community. Says nothing about the row's kind.
 */
export function isCountedMoney(
  a: { transaction?: SummaryAllocation["transaction"] | unknown },
  mode: "test" | "live" | null | undefined,
): boolean {
  const tx = a.transaction as SummaryAllocation["transaction"];
  if (tx?.status && !SETTLED.has(tx.status)) return false;
  if (isCreditMemo(tx)) return false;
  if (mode && tx && modeOfRow(tx, mode) !== mode) return false;
  return true;
}

/** The allocation rows that are real money in this community (see the header). */
export function countedAllocations(allocations: readonly SummaryAllocation[], mode: "test" | "live" | null): SummaryAllocation[] {
  return allocations.filter((a) => {
    if (!MOVES_MONEY.has(a.kind)) return false;
    // credit_applied's negative line takes credit off; its positive line, on a charge, is money toward it.
    if (a.kind === "credit_applied" && !a.payment_request) return false;
    return isCountedMoney(a, mode);
  });
}

/** Cents collected between two calendar days, both counted: Reports' income for a fiscal year. */
export function collectedCents(
  allocations: readonly SummaryAllocation[],
  mode: "test" | "live" | null,
  from: string,
  to: string,
): number {
  return countedAllocations(allocations, mode).reduce((sum, a) => {
    const day = calendarDayOf(a.date);
    return day && day >= from && day <= to ? sum + cents(a.amount) : sum;
  }, 0);
}

/** "2026-12" shifted by `back` months. */
function monthKeyBack(key: string, back: number): string {
  const [y, m] = key.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 - back, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** First day of the oldest month `collectedMonths` reports; the read's lower bound. */
export const collectedWindowStart = (today: string, count = 12) => `${monthKeyBack(monthBounds(today).key, count - 1)}-01`;

/** Collected per calendar month in the community's days, zero-filled, oldest first. Same rows as `collected`. */
export function collectedMonths(
  allocations: readonly SummaryAllocation[],
  mode: "test" | "live" | null,
  today: string,
  count = 12,
): MoneySummary["months"] {
  const thisKey = monthBounds(today).key;
  const keys = Array.from({ length: count }, (_, i) => monthKeyBack(thisKey, count - 1 - i));
  const byKey = new Map(keys.map((k) => [k, 0]));
  for (const a of countedAllocations(allocations, mode)) {
    const k = calendarDayOf(a.date)?.slice(0, 7);
    if (k && byKey.has(k)) byKey.set(k, byKey.get(k)! + cents(a.amount));
  }
  return keys.map((key) => ({
    key,
    label: new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5)) - 1, 1)).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }),
    amount: fromCents(byKey.get(key)!),
  }));
}

export function summariseMoney(input: {
  /** The community's wall-clock day, YYYY-MM-DD (localIsoDate). */
  today: string;
  allocations: readonly SummaryAllocation[];
  charges: readonly SummaryCharge[];
  funds?: readonly SummaryFund[];
  /** The community's Stripe mode, or null when rows carry no mode (fields not applied yet). */
  mode?: "test" | "live" | null;
  /** QuickBooks leads this community: the app's own charges are left out of outstanding. */
  leads?: boolean;
}): MoneySummary {
  const month = monthBounds(input.today);
  const mode = input.mode ?? null;

  const counted = countedAllocations(input.allocations, mode);

  const collectedRows = counted.filter((a) => inMonth(calendarDayOf(a.date), month.key));
  const sum = (rows: readonly { amount: unknown }[]) => rows.reduce((s, r) => s + cents(r.amount), 0);

  const billedCharges = input.charges.filter((c) => c.status !== "canceled" && inMonth(calendarDayOf(c.due_date), month.key));
  const billedIds = new Set(billedCharges.map((c) => String(c.id)));
  const towardBilled = counted.filter((a) => a.payment_request && billedIds.has(String(a.payment_request)));
  const billedCents = billedCharges.reduce((s, c) => s + cents(c.amount), 0);
  const towardCents = sum(towardBilled);

  const open = openCharges(input.charges, { leads: input.leads });
  const operating = input.funds?.find((f) => f.kind === "operating")?.id ?? null;
  const fundName = new Map((input.funds ?? []).map((f) => [String(f.id), f.name || "Fund"]));
  const byFund = new Map<string | null, SummaryCharge[]>();
  for (const c of open) {
    const key = c.fund ? String(c.fund) : operating;
    byFund.set(key, [...(byFund.get(key) ?? []), c]);
  }

  return {
    month,
    months: collectedMonths(input.allocations, mode, input.today),
    collected: { amount: fromCents(sum(collectedRows)), ids: collectedRows.map((a) => String(a.id)), rows: "allocations" },
    billed: { amount: fromCents(billedCents), ids: billedCharges.map((c) => String(c.id)), rows: "charges" },
    rate: {
      percent: billedCents > 0 ? Math.round((towardCents / billedCents) * 100) : null,
      collected: fromCents(towardCents),
      billed: fromCents(billedCents),
      allocationIds: towardBilled.map((a) => String(a.id)),
      chargeIds: [...billedIds],
    },
    outstanding: {
      amount: fromCents(open.reduce((s, c) => s + owedCents(c), 0)),
      ids: open.map((c) => String(c.id)),
      rows: "charges",
      byFund: [...byFund.entries()]
        .map(([fundId, rows]) => ({
          fundId,
          name: (fundId && fundName.get(fundId)) || "Operating",
          amount: fromCents(rows.reduce((s, c) => s + owedCents(c), 0)),
          ids: rows.map((c) => String(c.id)),
        }))
        .sort((a, b) => b.amount - a.amount),
    },
  };
}

export interface ActivityTransaction {
  /** Money nobody has named yet (spec-payments-desk §18.1). */
  unidentified?: boolean | null;
  id: string;
  status?: string | null;
  amount?: unknown;
  date_created?: string | null;
  received_on?: string | null;
  livemode?: boolean | null;
  member?: { first_name?: string | null; last_name?: string | null } | string | null;
  payment_request?: { title?: string | null } | string | null;
}

export interface ActivityRow {
  id: string;
  /** `pending` reads "On its way" on the screen. */
  status: "succeeded" | "pending" | "failed";
  amount: number;
  date: string;
  who: string;
  what: string;
}

/**
 * The feed's money-in rows: payment transactions, newest first. Succeeded
 * (a refunded one stays in: it did succeed), pending ("On its way") and
 * failed; canceled ones are not events anyone needs. A test row never shows in
 * a live community, nor the reverse.
 */
export function activityOf(txs: readonly ActivityTransaction[], mode: "test" | "live" | null, limit = 8): ActivityRow[] {
  const out: ActivityRow[] = [];
  for (const t of txs) {
    const status = t.status === "refunded" ? "succeeded" : t.status;
    if (status !== "succeeded" && status !== "pending" && status !== "failed") continue;
    if (mode && modeOfRow(t, mode) !== mode) continue;
    const date = t.received_on || t.date_created;
    if (!date) continue;
    const m = t.member && typeof t.member === "object" ? t.member : null;
    const title = t.payment_request && typeof t.payment_request === "object" ? t.payment_request.title : null;
    out.push({
      id: String(t.id),
      status,
      amount: fromCents(cents(t.amount)),
      date,
      who: [m?.first_name, m?.last_name].filter(Boolean).join(" ") || (t.unidentified ? (t.status === "refunded" ? "Never named" : "Needs a name") : "—"),
      what: title || "Payment",
    });
  }
  return out.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()).slice(0, limit);
}

/** A charge as a figure's rows name it (`chargeRows`). */
export interface ChargeRowOut {
  id: string;
  title: string;
  who: string;
  unit: string;
  memberId: string | null;
  due: string | null;
  amount: number;
  remaining: number | null;
  /** The charge's fund by name ("Operating" when it has none), for rows that share a title. */
  fund: string;
}

/** An allocation row behind Collected. */
export interface CollectedLine {
  id: string;
  kind: string;
  amount: unknown;
  date: string | null;
  charge: string | null | undefined;
}

const idOfRef = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

/**
 * What a summary's figures open: the allocation lines behind Collected, and
 * every charge any figure names. `charges` carry `member {id, first_name,
 * last_name}` and `unit {unit_number}`.
 */
export function figureRows(
  summary: MoneySummary,
  allocations: readonly SummaryAllocation[],
  charges: readonly any[],
  funds: readonly SummaryFund[] = [],
): { lines: CollectedLine[]; chargeRows: ChargeRowOut[] } {
  const fundName = new Map(funds.map((f) => [String(f.id), f.name || "Fund"]));
  const behind = new Set(summary.collected.ids);
  const lines = allocations
    .filter((a) => behind.has(String(a.id)))
    .map((a) => ({ id: String(a.id), kind: a.kind, amount: a.amount, date: calendarDayOf(a.date), charge: a.payment_request }));
  const wanted = new Set([...summary.billed.ids, ...summary.outstanding.ids, ...lines.map((l) => l.charge).filter(Boolean)]);
  const chargeRows = charges
    .filter((c) => wanted.has(String(c.id)))
    .map((c) => ({
      id: String(c.id),
      title: c.title ?? "Charge",
      who: [c.member?.first_name, c.member?.last_name].filter(Boolean).join(" ") || "—",
      unit: c.unit?.unit_number ? `Unit ${c.unit.unit_number}` : "",
      // Who the charge bills, so the who-has-paid list can act on them (W10.1).
      memberId: idOfRef(c.member),
      due: calendarDayOf(c.due_date),
      amount: c.amount as number,
      remaining: c.amount_remaining as number | null,
      fund: (c.fund && fundName.get(String(idOfRef(c.fund)))) || "Operating",
    }));
  return { lines, chargeRows };
}
