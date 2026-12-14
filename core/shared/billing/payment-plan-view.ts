/**
 * A payment plan in the screens' plain words (docs/spec-payment-plans.md §1
 * rule 7, §8): the schedule in one line, the card's line, each payment's state,
 * where "Ask for a payment plan" shows, and what an owner still sees once a
 * plan is over. Pure; the screens compute no money.
 */
import { formatCalendarDay } from "../calendar-day";
import { formatMoney } from "../ledger/entries";
import { allBills, type MyChargesResponse, type PayerBills } from "./bills";
import { addDays, type InstallmentState, type PlanInstallment } from "./payment-plan";
import type { PlanNoticeRecord, PlanView } from "./payment-plan-run";

export const planMoney = (cents: number) => formatMoney(cents / 100);
/** "Mar 1". */
export const shortDay = (day: string | null | undefined) => formatCalendarDay(day, { month: "short", day: "numeric" }, "");
const monthShort = (day: string) => formatCalendarDay(day, { month: "short" }, "");

const ordinal = (n: number) => {
  const tail = n % 100;
  const suffix = tail >= 11 && tail <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${suffix}`;
};

/**
 * "6 payments: $206.06 on the 1st, Jan–May, $206.10 on Jun 1". Months on
 * different days of the month (the 31st, clamped) read "monthly from Jan 31".
 */
export function scheduleSentence(installments: readonly PlanInstallment[]): string {
  const n = installments.length;
  const first = installments[0];
  if (!first) return "";
  const last = installments[n - 1]!;
  const sameDay = installments.every((i) => i.due.slice(8, 10) === first.due.slice(8, 10));
  const span = (to: PlanInstallment) =>
    sameDay
      ? `on the ${ordinal(Number(first.due.slice(8, 10)))}, ${first === to ? monthShort(first.due) : `${monthShort(first.due)}–${monthShort(to.due)}`}`
      : `monthly from ${shortDay(first.due)}`;
  if (installments.every((i) => i.cents === first.cents)) return `${n} payments of ${planMoney(first.cents)} ${span(last)}`;
  const even = installments.slice(0, -1);
  if (even.length && even.every((i) => i.cents === first.cents)) {
    return `${n} payments: ${planMoney(first.cents)} ${span(even[even.length - 1]!)}, ${planMoney(last.cents)} on ${shortDay(last.due)}`;
  }
  return `${n} payments from ${shortDay(first.due)}`;
}

/** "Payment 3 of 6"; the schedule's rows, the card's and the approval's. */
export const INSTALLMENT_WORDS: Record<InstallmentState["state"], { label: string; tone: "good" | "info" | "bad" | "neutral" }> = {
  paid: { label: "Paid", tone: "good" },
  on_its_way: { label: "On its way", tone: "info" },
  late: { label: "Late", tone: "bad" },
  open: { label: "Due later", tone: "neutral" },
};

export interface PlanHeadline {
  /** "2 of 6 paid · Next $206.06 on Mar 1". */
  detail: string;
  status: { label: string; tone: "good" | "info" | "warn" | "bad" | "neutral" };
  /** "Paid ahead through payment 4". */
  ahead: string | null;
}

/** The card's line for one plan on `today` (§8.1). */
export function planHeadline(plan: PlanView, today: string): PlanHeadline {
  const n = plan.installments.length;
  const none = (detail: string, label: string, tone: PlanHeadline["status"]["tone"]): PlanHeadline => ({ detail, status: { label, tone }, ahead: null });
  if (plan.status === "asked") {
    return none(`${planMoney(plan.totalCents)} in ${n} payments${plan.askedAt ? ` · asked ${shortDay(plan.askedAt)}` : ""}`, "Waiting on the board", "info");
  }
  if (plan.status === "rejected") return none(`${planMoney(plan.totalCents)} is due as before`, "Not approved", "neutral");
  if (plan.status === "withdrawn") return none("Taken back before the board answered", "Withdrawn", "neutral");
  if (plan.status === "paid_off") return none(`${planMoney(plan.totalCents)} paid`, "Paid off", "good");
  if (plan.status === "ended") {
    return none(plan.endReason === "sold" ? "The home was sold: the rest is due" : "The rest is due now", "Ended", "warn");
  }
  const s = plan.state;
  if (!s) return none(`${planMoney(plan.totalCents)} in ${n} payments`, "On track", "good");
  const detail = [`${s.paidCount} of ${s.of} paid`, s.next ? `Next ${planMoney(s.next.cents)} on ${shortDay(s.next.due)}` : ""].filter(Boolean).join(" · ");
  const late = s.late[0];
  const through = s.installments.find((i) => i.n === s.paidThrough);
  return {
    detail,
    status: late ? { label: `Payment ${late.n} is late`, tone: "bad" } : { label: "On track", tone: "good" },
    ahead: through && through.due > today ? `Paid ahead through payment ${s.paidThrough}` : null,
  };
}

/** The staff's record of what was said (§8.2). */
export function noticeWords(r: PlanNoticeRecord): string {
  const what =
    r.kind === "late" ? `payment ${r.n} was late` : r.kind === "paid_off" ? "the plan was paid off" : r.kind === "reopened" ? "the plan is running again" : "the plan ended";
  return `${shortDay(r.at)}: said ${what}`;
}

/** How long an owner still sees a plan that is over. */
const OVER_DAYS = 30;

/** The plans the owner's page shows: asked and running always; one that is over for a month. */
export function ownerPlans(plans: readonly PlanView[] | null | undefined, today: string): PlanView[] {
  return (plans ?? []).filter((p) => {
    if (p.status === "asked" || p.status === "active") return true;
    if (p.status === "withdrawn") return false;
    const over = (p.endedAt ?? p.askedAt ?? "").slice(0, 10);
    return !!over && addDays(over, OVER_DAYS) >= today;
  });
}

export interface PlanOfferPlace {
  payerKey: string;
  /** The managed owner; null for the caller's own. */
  memberId: string | null;
  unitId: string;
  unitLabel: string | null;
}

/**
 * Where "Ask for a payment plan" shows (§8.1): a home with a bill past due,
 * of at least the community's smallest plan, with no plan asked or running and
 * nothing held by one. None while the community does not let owners ask, or
 * QuickBooks leads.
 */
export function planOffers(res: MyChargesResponse | null | undefined, books: readonly PayerBills[], today: string): PlanOfferPlace[] {
  if (!res || res.quickbooks_leads || res.plan_rules?.ownersMayAsk === false) return [];
  const min = res.plan_rules?.minTotalCents ?? 0;
  const plans = res.plans ?? [];
  const managed = new Set(books.filter((b) => b.payerKey !== "self").map((b) => b.payerKey));
  const held = new Set(res.charges.filter((c) => c.held_by_plan).map((c) => String(c.id)));
  const out: PlanOfferPlace[] = [];
  for (const payer of books) {
    const units = new Map<string, { label: string | null; cents: number; blocked: boolean }>();
    for (const bill of allBills(payer.book)) {
      // Interest and fees are pinned into their own group, with no home of their own.
      if (bill.pinned || !bill.unitId) continue;
      const past = !bill.planId && !!bill.dueDate && bill.dueDate < today && bill.chargeIds.length > 0;
      const u = units.get(bill.unitId) ?? { label: bill.unitLabel, cents: 0, blocked: false };
      if (past) u.cents += bill.owesCents;
      if (bill.lines.some((l) => held.has(l.chargeId))) u.blocked = true;
      units.set(bill.unitId, u);
    }
    for (const [unitId, u] of units) {
      if (u.blocked || !u.cents || u.cents < min) continue;
      const open = plans.some(
        (p) => p.unit === unitId && (p.status === "asked" || p.status === "active") && (payer.payerKey === "self" ? !managed.has(String(p.member.id)) : p.member.id === payer.payerKey),
      );
      if (open) continue;
      out.push({ payerKey: payer.payerKey, memberId: payer.payerKey === "self" ? null : payer.payerKey, unitId, unitLabel: u.label });
    }
  }
  return out;
}

/** The bills a plan's payments are on, for "Pay off the plan" (§4.5). */
export function planBillKeys(books: readonly PayerBills[], planId: string): { payerKey: string; keys: string[] } | null {
  for (const payer of books) {
    const keys = allBills(payer.book).filter((b) => b.planId === planId && b.chargeIds.length).map((b) => b.key);
    if (keys.length) return { payerKey: payer.payerKey, keys };
  }
  return null;
}

/**
 * The line above a plan card on the owner's page: "For Jane Smith · Unit 4B"
 * on a managed owner's plan; on the caller's own, the home ("Unit 202") once
 * the page shows more than one, so two plans side by side say which is which
 * (7.3 walk).
 */
export function planCardHeading(plan: PlanView, res: MyChargesResponse | null | undefined, books: readonly PayerBills[]): string | null {
  const payer = books.find((b) => b.payerKey !== "self" && b.payerKey === plan.member.id);
  if (payer) return `For ${payer.name}`;
  const units = res?.units ?? [];
  const charges = res?.charges ?? [];
  const homes = new Set([...units.map((u) => u.id), ...charges.map((c) => c.unit?.id).filter((x): x is string => !!x)]);
  const label = plan.unit ? (units.find((u) => u.id === plan.unit)?.label ?? charges.find((c) => c.unit?.id === plan.unit)?.unit?.label ?? null) : null;
  return homes.size > 1 ? label : null;
}
