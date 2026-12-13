/**
 * The public pay-link page's reading of `GET /api/pay/[token]`
 * (docs/spec-pay-link.md §6). Pure: the answer is turned into the `BillBook`
 * the pay sheet's `PaymentMethods` draws, and into the balance lines' shape.
 * Every figure is the server's; nothing is priced here.
 */
import type { Bill, BillBook, BillGroup } from "#core/shared/billing/bills";
import type { PayLinkBill, PayLinkBillEntry } from "#core/shared/billing/pay-link";
import type { OwnerBalance } from "#core/shared/money/owner-balance";
import type { ApplyOrder } from "#core/shared/funds/allocate";
import { formatCalendarDay } from "#core/shared/calendar-day";

/** The pinned "Interest and fees" group's key (`billsOf`): always ticked. */
const isPinnedKey = (key: string) => key.endsWith("|pinned");

const billOfEntry = (e: PayLinkBillEntry): Bill => {
  const lines = e.lines.map((l) => ({
    chargeId: l.chargeId,
    label: l.title,
    kind: "charge" as const,
    owesCents: l.cents,
    creditCents: 0,
    payable: l.payable,
  }));
  return {
    key: e.key,
    payerKey: "self",
    unitId: e.unitLabel,
    unitLabel: e.unitLabel,
    dueDate: e.dueDate,
    title: e.title,
    state: e.state,
    lines,
    owesCents: lines.reduce((s, l) => s + l.owesCents, 0),
    chargeIds: e.state === "on_its_way" ? [] : lines.filter((l) => l.payable).map((l) => l.chargeId),
    ...(isPinnedKey(e.key) ? { pinned: true } : {}),
  };
};

export function payLinkBook(answer: Pick<PayLinkBill, "bills" | "balance">): BillBook {
  const bills = answer.bills.map(billOfEntry);
  const groups: BillGroup[] = [];
  for (const bill of bills.filter((b) => !b.pinned)) {
    let g = groups.find((x) => x.unitId === bill.unitId);
    if (!g) {
      g = { unitId: bill.unitId, unitLabel: bill.unitLabel, bills: [] };
      groups.push(g);
    }
    g.bills.push(bill);
  }
  const byUnit = groups.length > 1;
  const pinned = bills.filter((b) => b.pinned);
  if (pinned.length) groups.unshift({ unitId: null, unitLabel: null, bills: pinned });
  const ticked = new Set(answer.bills.filter((e) => e.ticked).map((e) => e.key));
  return {
    groups,
    byUnit,
    dueNowCents: dueCentsOf(answer),
    upcomingCents: 0,
    creditCents: answer.balance.creditCents,
    defaultTicked: bills.filter((b) => b.chargeIds.length && ticked.has(b.key)).map((b) => b.key),
  };
}

/** What a payment is applied to first, as far as the page needs it for its words. */
export const payLinkOrder = (book: BillBook): ApplyOrder =>
  book.groups.some((g) => g.bills.some((b) => b.pinned)) ? "interest_first" : "due_date_then_type";

const payableCents = (e: PayLinkBillEntry) => e.lines.reduce((s, l) => s + (l.payable ? l.cents : 0), 0);

/** What can be paid now and is due: the dues, never a fee. */
export function dueCentsOf(answer: Pick<PayLinkBill, "bills">): number {
  return answer.bills.filter((e) => e.state === "overdue" || e.state === "due").reduce((s, e) => s + payableCents(e), 0);
}

/** The first bill coming up that can be paid early, soonest first. */
export function nextUpcoming(answer: Pick<PayLinkBill, "bills">): (PayLinkBillEntry & { cents: number }) | null {
  const e = answer.bills
    .filter((b) => b.state === "upcoming" && payableCents(b) > 0)
    .sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"))[0];
  return e ? { ...e, cents: payableCents(e) } : null;
}

export const shortDueDay = (d: string | null) => formatCalendarDay(d, { month: "short", day: "numeric" }, "");

/** The balance lines, in the shape `PaymentBalanceLines` draws. */
export function payLinkOwnerBalance(answer: Pick<PayLinkBill, "balance">, today: string): OwnerBalance {
  const b = answer.balance;
  return {
    postedCents: b.postedCents,
    onItsWayCents: b.onItsWayCents,
    unappliedCents: b.creditCents,
    leftCents: b.leftCents,
    creditAfterCents: Math.max(0, b.onItsWayCents + b.creditCents - b.postedCents),
    notYetDueCents: 0,
    notYetDueDay: null,
    accruedInterestCents: 0,
    everCharged: true,
    asOf: { source: "app", day: today },
  };
}

/** What the page's done state shows. */
export interface PayLinkPaid {
  status: "succeeded" | "processing";
  method: "us_bank_account" | "card";
  totalCents: number;
  feeCents: number;
  lines: Array<{ id: string; name: string; cents: number }>;
  /** The extra address the visitor typed, if any. */
  receiptTo: string | null;
}
