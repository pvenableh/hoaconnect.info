/**
 * The owner's balance as three lines (docs/spec-payments-owner.md §5A, D-62 to
 * D-64): what is posted, payments on their way, and money received but not yet
 * applied, then what is left to pay. Pure, whole cents. The payments page, My
 * account, the statement and Ask the HOA all show this, worded by
 * `balanceLineLabels`, so no two of them can disagree.
 */
import { cents } from "./charge-corrections";
import { pendingOf, type PendingTx } from "./my-account";
import { aheadCentsOf } from "../billing/pay-ahead";
import { countsInBalance, isMirroredAllocation } from "../quickbooks/owner-view";
import { buildStatement, type AllocRow, type Statement, type StatementCharge } from "../receivables/statement";
import { formatCalendarDay } from "../calendar-day";

export type BalanceAsOf =
  | { source: "app"; day: string }
  /** `today`: the last good sync was today, so its time is said too. */
  | { source: "quickbooks"; at: string; day: string; stale: boolean; today: boolean }
  | { source: "quickbooks_loading" };

export interface OwnerBalance {
  /** Every posted open charge still owes, due or not (before credit). */
  postedCents: number;
  /** Bank payments still clearing: the part that pays charges, never the fee. */
  onItsWayCents: number;
  /** Received, not yet put toward a charge (held credit). */
  unappliedCents: number;
  leftCents: number;
  /** Credit once everything on its way has cleared. */
  creditAfterCents: number;
  /** The part of posted due after today: said, not subtracted. */
  notYetDueCents: number;
  /** The first of those due days. */
  notYetDueDay: string | null;
  /** 0 before 4.9 or when the community charges none. */
  accruedInterestCents: number;
  /** False when nothing was ever charged: the lines are not shown. */
  everCharged: boolean;
  asOf: BalanceAsOf;
}

/** The `quickbooks_links` row while QuickBooks leads; null when it does not. */
export interface LeadLink {
  cdc_since?: string | null;
  status?: string | null;
}

const STALE_AFTER_MS = 48 * 60 * 60 * 1000;
const OPEN = new Set(["active", "overdue", "partially_paid"]);
const day = (d: string | null | undefined) => (d ? String(d).slice(0, 10) : "");

/**
 * What counts while QuickBooks leads (owner-view.ts): the mirrored charges and
 * what was put on them, and only the mirror's unapplied payments as credit.
 */
export function quickbooksView<C extends Pick<StatementCharge, "id" | "source">, A extends Pick<AllocRow, "chargeId" | "refundRef">>(
  leads: boolean,
  charges: C[],
  allocations: A[],
): { charges: C[]; allocations: A[] } {
  if (!leads) return { charges, allocations };
  const counted = charges.filter((c) => countsInBalance(true, c));
  const ids = new Set(counted.map((c) => c.id));
  return {
    charges: counted,
    allocations: allocations.filter((a) => (a.chargeId ? ids.has(a.chargeId) : isMirroredAllocation({ refund_ref: a.refundRef }))),
  };
}

export function ownerBalance(input: {
  /** `buildStatement` over all time, this household, through `quickbooksView`. */
  statement: Pick<Statement, "closing" | "creditCents">;
  notYetDueCents: number;
  notYetDueDay?: string | null;
  everCharged: boolean;
  pending: ReadonlyArray<{ amountCents: number; feeCents: number }>;
  /** Null when QuickBooks does not lead. */
  quickbooks: LeadLink | null;
  today: string;
  now: string;
  accruedInterestCents?: number;
}): OwnerBalance {
  const qb = input.quickbooks;
  const loading = !!qb && !qb.cdc_since;
  const postedCents = loading ? 0 : input.statement.closing + input.statement.creditCents;
  const onItsWayCents = qb ? 0 : input.pending.reduce((s, p) => s + Math.max(0, p.amountCents - p.feeCents), 0);
  const unappliedCents = loading ? 0 : Math.max(0, input.statement.creditCents);
  const notYetDueCents = loading ? 0 : Math.max(0, Math.min(input.notYetDueCents, postedCents));
  let asOf: BalanceAsOf = { source: "app", day: input.today };
  if (qb) {
    asOf = qb.cdc_since
      ? {
          source: "quickbooks",
          at: qb.cdc_since,
          day: day(new Date(qb.cdc_since).toISOString()),
          stale: Date.parse(input.now) - Date.parse(qb.cdc_since) > STALE_AFTER_MS,
          today: day(new Date(qb.cdc_since).toISOString()) === input.today,
        }
      : { source: "quickbooks_loading" };
  }
  return {
    postedCents,
    onItsWayCents,
    unappliedCents,
    leftCents: Math.max(0, postedCents - onItsWayCents - unappliedCents),
    creditAfterCents: Math.max(0, onItsWayCents + unappliedCents - postedCents),
    notYetDueCents,
    notYetDueDay: notYetDueCents > 0 ? (input.notYetDueDay ?? null) : null,
    accruedInterestCents: input.accruedInterestCents ?? 0,
    everCharged: input.everCharged,
    asOf,
  };
}

/** The same balance from rows a route already read, so it makes no read of its own. */
export function ownerBalanceFromRows(
  rows: {
    charges: StatementCharge[];
    allocations: AllocRow[];
    pending: readonly PendingTx[];
    quickbooks: LeadLink | null;
    operatingFundId: string;
  },
  when: { today: string; now: string },
): OwnerBalance {
  const { charges, allocations } = quickbooksView(!!rows.quickbooks, rows.charges, rows.allocations);
  const statement = buildStatement({ charges, allocations, from: "0000-01-01", to: "9999-12-31", operatingFundId: rows.operatingFundId });
  let notYetDueCents = 0;
  let notYetDueDay: string | null = null;
  for (const c of charges) {
    const due = day(c.dueDate);
    if (!OPEN.has(String(c.status ?? "")) || due <= when.today) continue;
    const owes = cents(c.amount) - cents(c.amountPaid);
    if (owes <= 0) continue;
    notYetDueCents += owes;
    if (!notYetDueDay || due < notYetDueDay) notYetDueDay = due;
  }
  const aheadOf = new Map(rows.pending.map((t) => [String(t.id), aheadCentsOf(t.metadata)]));
  return ownerBalance({
    statement,
    notYetDueCents,
    notYetDueDay,
    everCharged: rows.charges.some((c) => !["draft", "canceled"].includes(String(c.status ?? ""))),
    // A pay-ahead payment clearing pays months not posted yet (spec-payments-owner
    // §2.9.6): that part is left out, or it would read as credit to come.
    pending: pendingOf(rows.pending).map((p) => ({ amountCents: cents(p.amount), feeCents: aheadOf.get(p.transactionId) ?? 0 })),
    quickbooks: rows.quickbooks,
    ...when,
  });
}

// ── Words ────────────────────────────────────────────────────────────────────

export const usd = (c: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(c / 100);
/** A ledger's running balance: money held beyond what is owed reads as credit, never as a minus. */
export const balanceWords = (c: number) => (c < 0 ? `${usd(-c)} credit` : usd(c));

export type BalanceLineKey = "posted" | "onItsWay" | "unapplied" | "left";

export interface BalanceLabels {
  lines: Array<{ key: BalanceLineKey; label: string; value: string }>;
  notes: Array<{ key: "creditAfter" | "notYetDue" | "interest" | "stale"; text: string; warn?: boolean }>;
}

const shortDay = (d: string) => formatCalendarDay(d, { month: "short", day: "numeric" });

export const UNAPPLIED_HELP = "Money we have from you that hasn't been put toward a bill yet. It is applied to your next bill.";
export const UNAPPLIED_HELP_QUICKBOOKS = "Payments QuickBooks hasn't applied to a bill yet.";

export function balanceLineLabels(b: OwnerBalance): BalanceLabels {
  const loading = b.asOf.source === "quickbooks_loading";
  let posted = "Posted balance";
  if (b.asOf.source === "quickbooks") {
    posted = b.asOf.today
      ? `Posted as of ${new Date(b.asOf.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })} today`
      : `Posted as of ${shortDay(b.asOf.day)}`;
  }
  const minus = (c: number) => (loading ? "—" : c > 0 ? `−${usd(c)}` : usd(0));
  const notes: BalanceLabels["notes"] = [];
  if (b.creditAfterCents > 0) {
    notes.push({ key: "creditAfter", text: b.onItsWayCents > 0 ? `${usd(b.creditAfterCents)} credit once your bank payment clears.` : `${usd(b.creditAfterCents)} credit on your account.` });
  }
  if (b.notYetDueCents > 0) {
    notes.push({ key: "notYetDue", text: `Includes ${usd(b.notYetDueCents)} not yet due${b.notYetDueDay ? ` (${shortDay(b.notYetDueDay)})` : ""}` });
  }
  if (b.accruedInterestCents > 0) {
    notes.push({ key: "interest", text: `Interest not yet posted: ${usd(b.accruedInterestCents)}. It is added when you pay or at month end.` });
  }
  if (b.asOf.source === "quickbooks" && b.asOf.stale) {
    notes.push({ key: "stale", warn: true, text: `QuickBooks hasn't updated since ${shortDay(b.asOf.day)}. Your board's bookkeeper keeps it current.` });
  }
  return {
    lines: [
      { key: "posted", label: posted, value: loading ? "Loading from QuickBooks" : usd(b.postedCents) },
      { key: "onItsWay", label: "On its way", value: minus(b.onItsWayCents) },
      { key: "unapplied", label: "Received, not yet applied", value: minus(b.unappliedCents) },
      { key: "left", label: "Left to pay", value: loading ? "—" : usd(b.leftCents) },
    ],
    notes,
  };
}

/** Ask the HOA's sentence (D-64), from the same figures. No model writes it. */
export function balanceAnswer(b: OwnerBalance, organizationName: string): string {
  if (b.asOf.source === "quickbooks_loading") return "Your account is still loading from QuickBooks. Check My account later.";
  if (!b.everCharged) return `You have no charges with ${organizationName}.`;
  const asOf = b.asOf.source === "quickbooks" ? `As of ${shortDay(b.asOf.day)} (QuickBooks' last update), ` : "";
  const stale = b.asOf.source === "quickbooks" && b.asOf.stale ? ` QuickBooks hasn't updated since ${shortDay(b.asOf.day)}.` : "";
  const credit = balanceLineLabels(b).notes.find((n) => n.key === "creditAfter")?.text;
  if (!b.leftCents && !b.onItsWayCents && !b.creditAfterCents) {
    return `${asOf}${asOf ? "you're" : "You're"} all caught up: nothing left to pay.${stale}`;
  }
  const lines = `You have ${usd(b.leftCents)} left to pay: ${usd(b.postedCents)} posted, ${usd(b.onItsWayCents)} on its way, and ${usd(b.unappliedCents)} received but not yet applied.`;
  return `${asOf}${asOf ? lines.replace(/^You/, "you") : lines}${credit ? ` ${credit}` : ""}${stale}`;
}
