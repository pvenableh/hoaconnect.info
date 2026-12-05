/**
 * Deposits: a group of offline payments taken to the bank together, with the
 * bank's total beside it (docs/spec-receivables.md §2, Decided 1). Not a
 * reconciliation: the bank total is compared, never forced. A deposit's count
 * and total are always summed from its transactions here, never stored.
 */
import { cents } from "#core/shared/money/charge-corrections";

export type DepositStatus = "open" | "closed" | "void";

/** A `payment_deposits` row as these helpers read it (money in dollars, as Directus stores it). */
export interface DepositLike {
  status?: DepositStatus | string | null;
  bank_total?: unknown;
}

/** A transaction in the deposit. `refunded` is what has been reversed of it so far, in dollars. */
export interface DepositPayment {
  amount: unknown;
  status?: string | null;
  refunded?: unknown;
}

export interface DepositTotals {
  count: number;
  totalCents: number;
  bankCents: number | null;
  /** Bank less the payments: negative when the bank shows less. Null with no bank total. */
  differenceCents: number | null;
}

/** Rows that never were money in the bank. */
const NOT_MONEY = new Set(["failed", "canceled", "pending"]);

/** What a transaction still counts for: its amount less what was reversed; a `refunded` row with no figure nets to zero. */
export function paymentNetCents(p: DepositPayment): number {
  const amount = Math.max(0, cents(p.amount));
  if (p.refunded == null || p.refunded === "") return p.status === "refunded" ? 0 : amount;
  return Math.max(0, amount - Math.max(0, cents(p.refunded)));
}

/**
 * The deposit's count and total, summed from its payments. A reversed payment
 * still counts as an item on the slip but at its net (a fully returned check
 * adds nothing). The difference is the bank total less that sum.
 */
export function depositTotals(deposit: DepositLike, payments: DepositPayment[]): DepositTotals {
  let count = 0;
  let totalCents = 0;
  for (const p of payments) {
    if (NOT_MONEY.has(String(p.status ?? ""))) continue;
    count += 1;
    totalCents += paymentNetCents(p);
  }
  const hasBank = deposit.bank_total != null && deposit.bank_total !== "";
  const bankCents = hasBank ? cents(deposit.bank_total) : null;
  return { count, totalCents, bankCents, differenceCents: bankCents == null ? null : bankCents - totalCents };
}

const statusOf = (d: DepositLike): string => String(d.status ?? "open");

/** Only an open deposit takes payments (a new row with no status is open). */
export function canAddToDeposit(deposit: DepositLike | null | undefined): boolean {
  return !!deposit && statusOf(deposit) === "open";
}

/** A deposit can be voided only while it is open and holds no payments. */
export function canVoidDeposit(deposit: DepositLike | null | undefined, paymentCount: number): boolean {
  return canAddToDeposit(deposit) && paymentCount === 0;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function money(c: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(c / 100);
  } catch {
    return `${(c / 100).toFixed(2)} ${currency.toUpperCase()}`;
  }
}

function shortDay(day: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(day ?? ""));
  return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}` : null;
}

/**
 * The ledger sentence for a closed deposit. Never names a household:
 *   "Deposit of 12 payments, $4,310.00, closed Dec 4 (slip 88); the bank total is $20.00 less."
 */
export function depositClosedSummary(input: {
  totals: DepositTotals;
  depositDate?: string | null;
  reference?: string | null;
  currency?: string | null;
}): string {
  const cur = input.currency || "USD";
  const { count, totalCents, differenceCents } = input.totals;
  const day = shortDay(input.depositDate);
  const ref = input.reference?.trim();
  const head = `Deposit of ${count} ${count === 1 ? "payment" : "payments"}, ${money(totalCents, cur)}, closed${day ? ` ${day}` : ""}${ref ? ` (slip ${ref})` : ""}`;
  if (differenceCents == null) return `${head}.`;
  if (differenceCents === 0) return `${head}; the bank total matches.`;
  return `${head}; the bank total is ${money(Math.abs(differenceCents), cur)} ${differenceCents < 0 ? "less" : "more"}.`;
}
