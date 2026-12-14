/**
 * The owner's bills (docs/spec-payments-owner.md §2.1). A bill is one
 * household's open charges for one unit due on one day; each charge is a line.
 * Pure, whole cents: the page and the pay sheet group `my-charges` with this,
 * and never split a payment themselves (that is `planPayment`, in the quote).
 */
import { applyOrderCompare, chargeKindOf, ORDER_RULES, type ApplyOrder, type ChargeKind } from "../funds/allocate";
import { formatCalendarDay } from "../calendar-day";
import type { ChargeForOwner } from "./managed";
import type { PlanRules } from "./payment-plan";
import type { PlanView } from "./payment-plan-run";

export type BillState = "overdue" | "due" | "upcoming" | "on_its_way" | "covered" | "not_online";

/** One row of my-charges, normalised to cents. */
export interface BillCharge {
  id: string;
  title: string;
  requestType: string | null;
  /** A balance brought forward: which part of the old balance it is (D-76). */
  balancePart?: "assessments" | "fees" | null;
  fundId: string | null;
  fundName: string;
  /** After the home-unit rule (§2.2). */
  unitId: string | null;
  unitLabel: string | null;
  /** Calendar day. */
  dueDate: string | null;
  remainingCents: number;
  creditCoversCents: number;
  status: string;
  payable: boolean;
  onItsWay: boolean;
  /** The charge a late fee or interest was added to: the line joins its bill. */
  parentId?: string | null;
  /** The whole charge, to say "$120.00 of $400.00 left" on a partly paid one. */
  amountCents?: number;
  /** False for an app charge while QuickBooks leads: left out of the balance. */
  counted?: boolean;
  forOwner?: (ChargeForOwner & { memberId?: string }) | null;
  /** A payment plan's installment (docs/spec-payment-plans.md §8.1): the plan, and payment `n` of `of`. */
  plan?: { id: string; n: number; of: number } | null;
}

export interface BillLine {
  chargeId: string;
  label: string;
  kind: ChargeKind;
  owesCents: number;
  creditCents: number;
  payable: boolean;
  /** A balance brought forward: its fees part is not "the late fee". */
  broughtForward?: boolean;
  /** Set on a partly paid charge: what it was for in full. */
  ofCents?: number;
}

export interface Bill {
  /** `${payerKey}|${unitId ?? "-"}|${dueDate}`; a charge with no date is `…|-<its id>`. */
  key: string;
  /** "self" or the managed owner's member id. */
  payerKey: string;
  unitId: string | null;
  unitLabel: string | null;
  dueDate: string | null;
  title: string;
  state: BillState;
  lines: BillLine[];
  owesCents: number;
  /** Payable lines only; empty while a payment on the bill is on its way. */
  chargeIds: string[];
  /** The group of pinned lines ("Interest and fees", D-61): always ticked. */
  pinned?: boolean;
  /** A payment plan's bill: its installments and the fees on them, apart from regular dues (§4.4). */
  planId?: string;
}

export interface BillGroup {
  unitId: string | null;
  unitLabel: string | null;
  bills: Bill[];
}

export interface BillBook {
  /** One per unit; a single group when the household has one unit. */
  groups: BillGroup[];
  /** More than one unit: show unit headings. */
  byUnit: boolean;
  dueNowCents: number;
  upcomingCents: number;
  creditCents: number;
  /** Every overdue or due bill. */
  defaultTicked: string[];
}

const OPEN = new Set(["active", "overdue", "partially_paid"]);
const DUES = "monthly_dues";

const monthOf = (day: string | null): string => (day ? formatCalendarDay(day, { month: "long" }, "") : "");
const duesTitle = (day: string | null): string => `${monthOf(day)} dues`.trim().replace(/^d/, "D");

const lowerFirst = (s: string): string => (/^[A-Z][a-z]/.test(s) ? s[0]!.toLowerCase() + s.slice(1) : s);

/** "December dues", "Roof assessment", "December dues and roof assessment", "3 charges". */
export function billTitle(lines: BillCharge[], dueDate: string | null): string {
  // A fee added to another of these lines does not rename the bill.
  const ids = new Set(lines.map((l) => l.id));
  const primary = lines.filter((l) => !(l.parentId && ids.has(l.parentId) && chargeKindOf(l.requestType) !== "charge"));
  const main = primary.length ? primary : lines;
  // "Payment plan 3 of 6" when every line is the plan's own (§8.1).
  if (main.every((l) => l.plan)) {
    const [first] = main;
    return main.every((l) => l.plan!.n === first!.plan!.n) ? `Payment plan ${first!.plan!.n} of ${first!.plan!.of}` : "Payment plan";
  }
  const dues = main.filter((l) => l.requestType === DUES);
  const others = main.filter((l) => l.requestType !== DUES);
  const all = [...(dues.length ? [duesTitle(dueDate)] : []), ...others.map((l) => l.title)];
  // A name another one already starts with says nothing new: "Balance brought
  // forward" beside "Balance brought forward, fees and interest" reads once.
  const names = all.filter(
    (n, i) => all.indexOf(n) === i && !all.some((m) => m !== n && m.toLowerCase().startsWith(n.toLowerCase())),
  );
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} and ${lowerFirst(names[1]!)}`;
  return `${main.length} charges`;
}

/** Dues lines by their fund, a late fee by what it is late on, the rest by title. */
function lineLabel(c: BillCharge, parent: BillCharge | undefined): string {
  // The bill's title already says which payment; a line says what it is for.
  if (c.plan) {
    if (c.requestType === DUES) return c.fundName;
    const kind = chargeKindOf(c.requestType);
    if (kind === "late_fee") return "Late fees";
    if (kind === "interest") return "Interest";
    return c.requestType === "assessment" ? "Assessment" : c.requestType === "balance_forward" ? "Balance brought forward" : c.fundName;
  }
  if (parent?.plan) {
    const kind = chargeKindOf(c.requestType);
    if (kind === "late_fee" || kind === "interest") return `${kind === "late_fee" ? "Late fee" : "Interest"} on payment ${parent.plan.n}`;
  }
  if (c.requestType === DUES) return c.fundName;
  // The bill's title already says it was brought forward; the reason is on the charge's page.
  if (c.requestType === "balance_forward") return c.balancePart === "fees" ? "Fees and interest brought forward" : "Assessments brought forward";
  const kind = chargeKindOf(c.requestType);
  if (parent && (kind === "late_fee" || kind === "interest")) {
    const on = parent.requestType === DUES ? duesTitle(parent.dueDate) : parent.title;
    return `${kind === "late_fee" ? "Late fee" : "Interest"} on ${on}`;
  }
  return c.title;
}

const RANK: Record<BillState, number> = { overdue: 0, due: 1, upcoming: 2, on_its_way: 3, covered: 4, not_online: 5 };

function stateOf(charges: BillCharge[], lines: BillLine[], today: string): BillState {
  if (charges.some((c) => c.onItsWay)) return "on_its_way";
  if (!lines.some((l) => l.payable)) return "not_online";
  if (lines.every((l) => l.owesCents <= 0)) return "covered";
  if (charges.some((c) => c.status === "overdue" || (c.dueDate != null && c.dueDate < today))) return "overdue";
  // No due date reads as due now, as `dueSplit` counts it.
  return charges.some((c) => c.dueDate == null || c.dueDate <= today) ? "due" : "upcoming";
}

export function billsOf(
  charges: BillCharge[],
  opts: { today: string; payerKey: string; order: ApplyOrder; creditCents: number; home?: { id: string; label: string } | null },
): BillBook {
  const open = charges
    .filter((c) => OPEN.has(c.status) && c.remainingCents > 0)
    .map((c) => ({
      ...c,
      dueDate: c.dueDate ? c.dueDate.slice(0, 10) : null,
      unitId: c.unitId ?? opts.home?.id ?? null,
      unitLabel: c.unitId ? c.unitLabel : (opts.home?.label ?? c.unitLabel),
    }));
  const byId = new Map(open.map((c) => [c.id, c]));
  const pinnedKinds = new Set<ChargeKind>(ORDER_RULES[opts.order].pinned);
  const isPinned = (c: BillCharge) => pinnedKinds.has(chargeKindOf(c.requestType, c.balancePart));
  const PINNED = "pinned";

  // A late fee or interest sits with the charge it is on, whatever day it was posted.
  const placeOf = (c: BillCharge): { unitId: string | null; unitLabel: string | null; dueDate: string | null; planId: string | null } => {
    const parent = c.parentId && chargeKindOf(c.requestType) !== "charge" ? byId.get(c.parentId) : undefined;
    const at = parent ?? c;
    return { unitId: at.unitId, unitLabel: at.unitLabel, dueDate: at.dueDate, planId: at.plan?.id ?? c.plan?.id ?? null };
  };

  const buckets = new Map<string, { unitId: string | null; unitLabel: string | null; dueDate: string | null; planId: string | null; charges: BillCharge[] }>();
  for (const c of open) {
    // A pinned line with a payment on its way stays with its bill, which says so.
    const pinned = isPinned(c) && !c.onItsWay && c.payable;
    const at = pinned ? { unitId: null, unitLabel: null, dueDate: null, planId: null } : placeOf(c);
    // A charge with no due date is its own bill (with the fees on it).
    const day = at.dueDate ?? `-${c.parentId && byId.has(c.parentId) && chargeKindOf(c.requestType) !== "charge" ? c.parentId : c.id}`;
    // A plan's payment is its own bill, beside the dues due the same day (§4.4).
    const key = pinned ? `${opts.payerKey}|${PINNED}` : `${opts.payerKey}|${at.unitId ?? "-"}|${day}${at.planId ? "|plan" : ""}`;
    const b = buckets.get(key) ?? { ...at, charges: [] };
    b.charges.push(c);
    buckets.set(key, b);
  }

  const bills: Bill[] = [...buckets.entries()].map(([key, b]) => {
    const pinned = key === `${opts.payerKey}|${PINNED}`;
    const compare = applyOrderCompare(opts.order);
    // A balance brought forward ranks by its part, as the server ranks it.
    const sorted = [...b.charges].sort((x, y) => compare({ ...x, part: x.balancePart }, { ...y, part: y.balancePart }));
    const lines: BillLine[] = sorted.map((c) => ({
      chargeId: c.id,
      label: lineLabel(c, c.parentId ? byId.get(c.parentId) : undefined),
      kind: chargeKindOf(c.requestType, c.balancePart),
      ...(c.requestType === "balance_forward" ? { broughtForward: true } : {}),
      owesCents: Math.max(0, c.remainingCents - c.creditCoversCents),
      creditCents: Math.min(c.creditCoversCents, c.remainingCents),
      payable: c.payable && !c.onItsWay,
      ...(c.amountCents && c.amountCents > c.remainingCents ? { ofCents: c.amountCents } : {}),
    }));
    const state = stateOf(sorted, lines, opts.today);
    return {
      key,
      payerKey: opts.payerKey,
      unitId: b.unitId,
      unitLabel: b.unitLabel,
      dueDate: b.dueDate,
      title: pinned ? "Interest and fees" : billTitle(sorted, b.dueDate),
      state,
      lines,
      owesCents: lines.reduce((s, l) => s + l.owesCents, 0),
      chargeIds: state === "on_its_way" ? [] : lines.filter((l) => l.payable).map((l) => l.chargeId),
      ...(pinned ? { pinned: true } : {}),
      ...(b.planId ? { planId: b.planId } : {}),
    };
  });

  // Pinned first; then overdue, due, upcoming (each oldest first), on its way,
  // covered, not online; a bill with no date last in its unit.
  bills.sort((a, b) => {
    if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
    if ((a.dueDate == null) !== (b.dueDate == null)) return a.dueDate == null ? 1 : -1;
    return RANK[a.state] - RANK[b.state] || (a.dueDate ?? "").localeCompare(b.dueDate ?? "");
  });

  const groups: BillGroup[] = [];
  for (const bill of bills.filter((x) => !x.pinned)) {
    let g = groups.find((x) => x.unitId === bill.unitId);
    if (!g) {
      g = { unitId: bill.unitId, unitLabel: bill.unitLabel, bills: [] };
      groups.push(g);
    }
    g.bills.push(bill);
  }
  const homeId = opts.home?.id ?? null;
  groups.sort((a, b) => {
    if ((a.unitId === homeId) !== (b.unitId === homeId)) return a.unitId === homeId ? -1 : 1;
    return (a.unitLabel ?? "").localeCompare(b.unitLabel ?? "", "en-US", { numeric: true });
  });
  const byUnit = groups.length > 1;
  const pinnedBills = bills.filter((x) => x.pinned);
  if (pinnedBills.length) groups.unshift({ unitId: null, unitLabel: null, bills: pinnedBills });

  // The balance counts what the balance counts (QuickBooks leads: the mirror only).
  let dueNowCents = 0;
  let upcomingCents = 0;
  for (const c of open) {
    if (c.counted === false) continue;
    const owes = Math.max(0, c.remainingCents - c.creditCoversCents);
    if (c.status !== "overdue" && c.dueDate != null && c.dueDate > opts.today) upcomingCents += owes;
    else dueNowCents += owes;
  }

  return {
    groups,
    byUnit,
    dueNowCents,
    upcomingCents,
    creditCents: opts.creditCents,
    defaultTicked: bills.filter((b) => b.chargeIds.length && (b.pinned || b.state === "overdue" || b.state === "due")).map((b) => b.key),
  };
}

export const allBills = (book: BillBook): Bill[] => book.groups.flatMap((g) => g.bills);

/** The charge ids of the ticked bills; the pinned group is always in (D-61). */
export function tickedChargeIds(book: BillBook, ticked: Iterable<string>): string[] {
  const keys = new Set(ticked);
  return allBills(book).filter((b) => b.pinned || keys.has(b.key)).flatMap((b) => b.chargeIds);
}

/** What the ticked, payable lines owe after credit: what "Pay $X" covers before the fee. */
export function tickedOwesCents(book: BillBook, ticked: Iterable<string>): number {
  const ids = new Set(tickedChargeIds(book, ticked));
  return allBills(book)
    .flatMap((b) => b.lines)
    .reduce((s, l) => s + (ids.has(l.chargeId) ? l.owesCents : 0), 0);
}

// --- From GET /api/org/money/my-charges ------------------------------------

/** The fields of a my-charges row the bills read. Money is dollars, as Directus sends it. */
export interface MyChargeRow {
  id: string | number;
  title?: string | null;
  status?: string | null;
  request_type?: string | null;
  balance_part?: "assessments" | "fees" | null;
  source?: string | null;
  source_id?: string | null;
  amount?: unknown;
  amount_paid?: unknown;
  amount_remaining?: unknown;
  due_date?: string | null;
  fund?: unknown;
  fundName?: string | null;
  unit?: { id: string; label: string } | null;
  credit_covers?: number | null;
  payable?: boolean;
  counted?: boolean;
  on_its_way?: boolean;
  for_owner?: (ChargeForOwner & { memberId?: string }) | null;
  /** An installment of a payment plan (`source: 'plan'`): payment n of of. */
  plan_line?: { n: number; of: number } | null;
  /** Covered by a plan that is asked and not yet decided: no late fee or interest, still payable. */
  held_by_plan?: boolean;
}

export interface MyChargesResponse {
  charges: MyChargeRow[];
  credit?: number;
  quickbooks_leads?: boolean;
  demo?: boolean;
  units?: Array<{ id: string; label: string; home: boolean }>;
  apply_order?: ApplyOrder;
  /** The caller's payment plans, and a managed owner's (docs/spec-payment-plans.md §8.1). */
  plans?: PlanView[];
  plan_rules?: PlanRules;
}

const toCents = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

export function billChargeOf(r: MyChargeRow): BillCharge {
  const amount = toCents(r.amount);
  return {
    id: String(r.id),
    title: String(r.title ?? ""),
    requestType: r.request_type ?? null,
    balancePart: r.balance_part ?? null,
    fundId: typeof r.fund === "string" ? r.fund : null,
    fundName: r.fundName || "Operating",
    unitId: r.unit?.id ?? null,
    unitLabel: r.unit?.label ?? null,
    dueDate: r.due_date ?? null,
    remainingCents: r.amount_remaining != null ? toCents(r.amount_remaining) : amount - toCents(r.amount_paid),
    creditCoversCents: toCents(r.credit_covers),
    status: String(r.status ?? ""),
    payable: r.payable !== false && r.source !== "quickbooks",
    onItsWay: r.on_its_way === true,
    parentId: r.source_id ?? null,
    amountCents: amount,
    counted: r.counted !== false,
    forOwner: r.for_owner ?? null,
    plan: r.source === "plan" && r.source_id && r.plan_line ? { id: r.source_id, n: r.plan_line.n, of: r.plan_line.of } : null,
  };
}

/** One payer's bills. A payment books to one member, so the sheet pays one at a time (D-4). */
export interface PayerBills {
  payerKey: string;
  /** "Jane Smith · Unit 4B"; null for the caller's own. */
  name: string | null;
  book: BillBook;
}

/** The caller first, then each owner whose billing they manage. */
export function payerBooks(res: MyChargesResponse, today: string): PayerBills[] {
  const order = res.apply_order ?? "due_date_then_type";
  const home = res.units?.find((u) => u.home) ?? null;
  const own = res.charges.filter((c) => !c.for_owner).map(billChargeOf);
  const out: PayerBills[] = [
    { payerKey: "self", name: null, book: billsOf(own, { today, payerKey: "self", order, creditCents: toCents(res.credit), home }) },
  ];
  const owners = new Map<string, BillCharge[]>();
  for (const r of res.charges) {
    if (!r.for_owner) continue;
    const key = r.for_owner.memberId ?? r.for_owner.name;
    owners.set(key, [...(owners.get(key) ?? []), billChargeOf(r)]);
  }
  for (const [payerKey, charges] of owners) {
    const book = billsOf(charges, { today, payerKey, order, creditCents: 0 });
    if (!book.groups.length) continue;
    const units = book.groups.map((g) => g.unitLabel).filter(Boolean);
    out.push({ payerKey, name: [charges[0]!.forOwner!.name, ...units].join(" · "), book });
  }
  return out;
}

/** Today on the viewer's own calendar, as a due date is written. */
export function localDay(now: Date = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}
