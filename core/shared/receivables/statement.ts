/**
 * An account statement for one unit or one household over a period
 * (docs/spec-receivables.md §5, Decided 9). Pure, in integer cents; the route
 * hands it charges and allocation rows in dollars, as Directus stores them.
 *
 * The balance is what is owed net of credit: charges add, every allocation row
 * subtracts its own amount (payments and credit reduce it; refunds, which are
 * negative rows, raise it; the two sides of `credit_applied` net to zero).
 * Credit is never netted silently: money that became credit is its own line,
 * credit applied to a charge shows both sides, and `creditCents` repeats what
 * is held at the end of the period.
 *
 * A charge is on the statement from the day it posts, not the day it is due, so
 * money paid on it early never reads as a negative balance (`chargeDay`).
 *
 * A charge's own `amountPaid` is the books' word on what it got. Where it is
 * more than the allocation rows on that charge add up to (a payment from
 * before payments were split into allocation rows, or a seed that wrote none),
 * the difference is a payment line of its own, dated the day the charge was
 * paid, so the statement closes on what aging says is owed.
 */
import { cents } from "../money/charge-corrections";
import { broughtForwardLabel } from "../money/balance-forward";
import { isCreditMemo } from "../funds/balances";
import { chargeKindOf, type AllocKind, type ChargeKind } from "../funds/allocate";
import { METHOD_LABELS, isOfflineMethod } from "./record";

/** A charge on the statement. Canceled and draft charges are left out. */
export interface StatementCharge {
  id: string;
  title?: string | null;
  /** Dollars, as stored. */
  amount: unknown;
  /** Null reads as the operating fund. */
  fundId?: string | null;
  dueDate?: string | null;
  createdAt?: string | null;
  status?: string | null;
  memberId?: string | null;
  memberName?: string | null;
  unitId?: string | null;
  /** Dollars, as stored: what the charge says it was paid. */
  amountPaid?: unknown;
  /** When it was paid in full, if it was. */
  paidAt?: string | null;
  requestType?: string | null;
  /** The reason, shown on a balance brought forward. */
  description?: string | null;
  /** `interest` lines name the charge they accrued on: `source: interest`, `sourceId` the parent (spec-payments-owner §5.7). */
  source?: string | null;
  sourceId?: string | null;
}

/** An approved waiver on one of these charges (spec-payments-owner §5.1, D-15). */
export interface StatementWaiver {
  chargeId: string;
  /** Dollars given up, as stored. */
  amount: unknown;
  /** The day it was decided. */
  date: string;
  /** It canceled the charge: the charge shows, then is taken off again. */
  full?: boolean;
  /** Not a waiver: a payment plan took it, and bills it again as installments (7.1b). */
  plan?: boolean;
}

/** A bank payment still clearing (D-D): it shows, and moves nothing. */
export interface StatementPending {
  transactionId: string;
  date: string;
  /** Dollars, without the processing fee. */
  amount: unknown;
  chargeIds: string[];
}

/** A `payment_allocations` row on the statement. */
export interface AllocRow {
  kind: AllocKind;
  /** Null on the credit side. */
  chargeId: string | null;
  fundId?: string | null;
  /** Dollars, as stored; negative for refunds and the credit side of `credit_applied`. */
  amount: unknown;
  date: string;
  transactionId?: string | null;
  /** The transaction's method and reference, for the line's label. */
  method?: string | null;
  reference?: string | null;
  /** A refund row's `refund_ref`: `fail:…` is a returned bank payment. */
  refundRef?: string | null;
  /** A credit memo's reason, for its line. */
  note?: string | null;
}

/**
 * The processing fee an owner paid on top of an online payment. It is not a
 * charge and never reaches an allocation, so the fee sits on the statement as a
 * line of its own that leaves the balance where it is (docs/spec-payments-exact.md §2).
 */
export interface StatementFee {
  transactionId: string;
  /** The day the payment was made. */
  date: string;
  /** Dollars, as stored. */
  amount: unknown;
  method?: string | null;
  reference?: string | null;
}

export type StatementLineKind = "charge" | "payment" | "credit" | "credit_applied" | "refund" | "fee" | "waived";

export interface StatementLine {
  date: string;
  kind: StatementLineKind;
  label: string;
  fundId: string;
  /** What the line does to the balance: charges and refunds positive, money in negative. */
  amountCents: number;
  balanceCents: number;
  chargeId: string | null;
  /** A `fee` line only: the fee, in cents. `amountCents` is 0 so the balance does not move. */
  feeCents?: number;
  /** A payment on its way only: what is coming, in cents. `amountCents` is 0. */
  pendingCents?: number;
  status?: "on_its_way" | "returned";
  /** Charge lines only. */
  chargeKind?: ChargeKind;
  transactionId?: string | null;
  /** Money lines only: a credit memo moved the balance and nobody paid it (D-28). */
  creditMemo?: true;
}

/** What a filter may look at to keep a line (spec-payments-owner §5.1). */
export interface StatementKeep {
  chargeId: string | null;
  fundId: string;
  kind: StatementLineKind;
  transactionId: string | null;
  /** A pending line: the charges it pays. */
  chargeIds?: string[];
}

export interface StatementFund {
  fundId: string;
  /** Owed in this fund before `from`. */
  openingCents: number;
  chargedCents: number;
  /** Paid against this fund's charges in the period, net of refunds. */
  paidCents: number;
  /** Owed at the end: opening + charged − paid. */
  owedCents: number;
}

export interface Statement {
  opening: number;
  lines: StatementLine[];
  byFund: StatementFund[];
  closing: number;
  /** Credit held at the end of the period (already inside `closing`). */
  creditCents: number;
}

const CLOSED = new Set(["canceled", "draft"]);
const day = (d: string | null | undefined) => (d ? String(d).slice(0, 10) : "");
const KIND_ORDER: Record<StatementLineKind, number> = { charge: 0, waived: 1, payment: 2, credit_applied: 3, credit: 4, refund: 5, fee: 6 };

/**
 * The day a charge lands on the statement: the day it posted. One entered after
 * it was due (an old or imported charge) keeps its due day, and one paid before
 * either (a copied invoice) lands on the day of that payment.
 */
export const chargeDay = (c: StatementCharge, firstPaid?: string): string => [day(c.createdAt), day(c.dueDate), day(firstPaid)].filter(Boolean).sort()[0] ?? "";

function paidBy(a: AllocRow): string {
  if (isCreditMemo(a)) return "Credit memo";
  if (!isOfflineMethod(a.method)) return "Payment";
  const ref = a.reference?.trim();
  return `${METHOD_LABELS[a.method]}${ref ? ` ${ref}` : ""}`;
}

function lineKind(a: AllocRow): StatementLineKind {
  if (a.kind === "refund") return "refund";
  if (a.kind === "credit_applied") return "credit_applied";
  if (a.kind === "credit") return "credit";
  return "payment";
}

export function buildStatement(input: {
  charges: StatementCharge[];
  allocations: AllocRow[];
  /** Processing fees paid with online payments; empty or absent when there are none. */
  fees?: StatementFee[];
  waivers?: StatementWaiver[];
  pending?: StatementPending[];
  /** Lines to leave out: the opening, running and closing balances are of what stays. */
  keep?: (line: StatementKeep) => boolean;
  from: string;
  to: string;
  operatingFundId: string;
}): Statement {
  const from = day(input.from);
  const to = day(input.to);
  const op = input.operatingFundId;
  const waivedOn = new Map<string, StatementWaiver[]>();
  for (const w of input.waivers ?? []) waivedOn.set(w.chargeId, [...(waivedOn.get(w.chargeId) ?? []), w]);
  // Open charges, and canceled ones a waiver canceled.
  const charges = input.charges.filter((c) => !CLOSED.has(String(c.status ?? "")) || (c.status === "canceled" && waivedOn.get(c.id)?.some((w) => w.full)));
  const byId = new Map(charges.map((c) => [c.id, c]));
  const anyById = new Map(input.charges.map((c) => [c.id, c]));
  // A unit billed to more than one member names the member on each charge.
  const members = new Set(charges.map((c) => c.memberId ?? "").filter(Boolean));
  const titleOf = (c: StatementCharge | undefined) => {
    const t = c?.title?.trim() || "Charge";
    return members.size > 1 && c?.memberName ? `${t} (${c.memberName})` : t;
  };
  const chargeLabel = (c: StatementCharge) => {
    const kind = chargeKindOf(c.requestType);
    if (kind === "interest") {
      const parent = c.source === "interest" && c.sourceId ? anyById.get(c.sourceId) : undefined;
      return parent ? `Interest · ${titleOf(parent)}` : "Interest";
    }
    if (kind === "collection_cost" && !c.title?.trim()) return "Collection costs";
    if (c.requestType === "balance_forward") return broughtForwardLabel(titleOf(c), c.description);
    return titleOf(c);
  };

  type Raw = Omit<StatementLine, "balanceCents"> & { fundOwed: boolean; seq: number; chargeIds?: string[] };
  const raw: Raw[] = [];
  let seq = 0;
  const firstPaid = new Map<string, string>();
  for (const a of input.allocations) {
    const d = day(a.date);
    if (a.chargeId && d && cents(a.amount) > 0 && d < (firstPaid.get(a.chargeId) ?? "9999")) firstPaid.set(a.chargeId, d);
  }
  const dayOf = (c: StatementCharge) => chargeDay(c, firstPaid.get(c.id) ?? (c.paidAt || undefined));
  for (const c of charges) {
    const current = cents(c.amount);
    const cuts = waivedOn.get(c.id) ?? [];
    // A partial waiver lowered `amount`: the charge shows what it first was.
    // A full one canceled the charge and left `amount` as it was.
    const amountCents = current + cuts.filter((w) => !w.full).reduce((s, w) => s + cents(w.amount), 0);
    if (amountCents !== 0) {
      raw.push({ date: dayOf(c), kind: "charge", label: chargeLabel(c), fundId: c.fundId ?? op, amountCents, chargeId: c.id, chargeKind: chargeKindOf(c.requestType), fundOwed: true, seq: seq++ });
    }
    for (const w of cuts) {
      const cut = w.full ? current : cents(w.amount);
      if (cut === 0) continue;
      // Never before the charge it takes off.
      const date = day(w.date) > dayOf(c) ? day(w.date) : dayOf(c);
      raw.push({ date, kind: "waived", label: w.plan ? `${chargeLabel(c)}: moved to payment plan` : `${chargeLabel(c)} waived`, fundId: c.fundId ?? op, amountCents: -cut, chargeId: c.id, fundOwed: true, seq: seq++ });
    }
  }
  // What the allocation rows put on each charge, refunds taken off, whatever their date.
  const allocated = new Map<string, number>();
  for (const a of input.allocations) {
    if (a.chargeId) allocated.set(a.chargeId, (allocated.get(a.chargeId) ?? 0) + cents(a.amount));
  }
  for (const c of charges) {
    if (CLOSED.has(String(c.status ?? ""))) continue;
    const unrecorded = cents(c.amountPaid) - (allocated.get(c.id) ?? 0);
    if (unrecorded <= 0) continue;
    raw.push({ date: day(c.paidAt) || dayOf(c), kind: "payment", label: `Paid toward ${titleOf(c)}`, fundId: c.fundId ?? op, amountCents: -unrecorded, chargeId: c.id, fundOwed: true, seq: seq++ });
  }
  for (const a of input.allocations) {
    const amount = cents(a.amount);
    if (amount === 0) continue;
    const kind = lineKind(a);
    const charge = a.chargeId ? byId.get(a.chargeId) : undefined;
    const fundId = a.chargeId ? (charge?.fundId ?? a.fundId ?? op) : (a.fundId ?? op);
    const title = titleOf(charge);
    let label: string;
    if (a.chargeId) {
      if (kind === "refund") label = `Reversed: ${paidBy(a)} toward ${title}`;
      else if (kind === "credit_applied") label = `Credit applied to ${title}`;
      else label = `${paidBy(a)} toward ${title}`;
    } else if (kind === "credit") label = isCreditMemo(a) && a.note?.trim() ? `Credit · ${a.note.trim()}` : `${paidBy(a)}: held as credit`;
    else if (kind === "credit_applied") label = "Credit used";
    else label = "Credit refunded";
    const returned = kind === "refund" && String(a.refundRef ?? "").startsWith("fail:");
    raw.push({ date: day(a.date), kind, label, fundId, amountCents: -amount, chargeId: a.chargeId ?? null, transactionId: a.transactionId ?? null, ...(returned ? { status: "returned" as const } : {}), ...(isCreditMemo(a) ? { creditMemo: true as const } : {}), fundOwed: !!a.chargeId, seq: seq++ });
  }
  for (const p of input.pending ?? []) {
    const pendingCents = cents(p.amount);
    const first = p.chargeIds.map((id) => anyById.get(id)).find(Boolean);
    raw.push({ date: day(p.date), kind: "payment", label: `Payment of $${(pendingCents / 100).toFixed(2)} on its way`, fundId: first?.fundId ?? op, amountCents: 0, chargeId: null, transactionId: p.transactionId, pendingCents, status: "on_its_way", chargeIds: p.chargeIds, fundOwed: false, seq: seq++ });
  }
  for (const f of input.fees ?? []) {
    const feeCents = cents(f.amount);
    if (feeCents <= 0) continue;
    raw.push({ date: day(f.date), kind: "fee", label: `Processing fee $${(feeCents / 100).toFixed(2)}, paid with the payment (not a charge)`, fundId: op, amountCents: 0, chargeId: null, transactionId: f.transactionId, fundOwed: false, seq: seq++, feeCents });
  }
  // One payment's rows stay together on a day.
  const tx = (r: Raw) => r.transactionId ?? "";
  raw.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : KIND_ORDER[x.kind] - KIND_ORDER[y.kind] || tx(x).localeCompare(tx(y)) || x.seq - y.seq));

  const funds = new Map<string, StatementFund>();
  const fund = (id: string) => {
    let f = funds.get(id);
    if (!f) funds.set(id, (f = { fundId: id, openingCents: 0, chargedCents: 0, paidCents: 0, owedCents: 0 }));
    return f;
  };

  let opening = 0;
  let creditCents = 0;
  let balance = 0;
  const lines: StatementLine[] = [];
  for (const r of raw) {
    if (to && r.date > to) continue;
    if (input.keep && !input.keep({ chargeId: r.chargeId, fundId: r.fundId, kind: r.kind, transactionId: r.transactionId ?? null, ...(r.chargeIds ? { chargeIds: r.chargeIds } : {}) })) continue;
    if (!r.fundOwed) creditCents -= r.amountCents;
    if (r.date < from) {
      opening += r.amountCents;
      if (r.fundOwed) fund(r.fundId).openingCents += r.amountCents;
      continue;
    }
    if (!lines.length) balance = opening;
    balance += r.amountCents;
    if (r.fundOwed) {
      const f = fund(r.fundId);
      // A waiver takes off what was charged; it is not money paid.
      if (r.kind === "charge" || r.kind === "waived") f.chargedCents += r.amountCents;
      else f.paidCents -= r.amountCents;
    }
    const { fundOwed: _owed, seq: _seq, chargeIds: _ids, ...line } = r;
    lines.push({ ...line, balanceCents: balance });
  }

  const byFund = [...funds.values()]
    .map((f) => ({ ...f, owedCents: f.openingCents + f.chargedCents - f.paidCents }))
    .sort((a, b) => (a.fundId === op ? -1 : b.fundId === op ? 1 : 0));
  const closing = lines.length ? balance : opening;
  return { opening, lines, byFund, closing, creditCents };
}
