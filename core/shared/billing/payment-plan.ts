/**
 * Payment plans in cents (docs/spec-payment-plans.md §2–§4, package 7.1a).
 * Pure: no Directus, no clock, no Stripe.
 *
 *   coveredCharges      what a plan for one household and one home covers today (§2.1)
 *   planInstallments    the schedule: equal installments, the extra cents on the last (§3.1)
 *   planLines           each installment's lines, filled in the community's apply order (§3.3)
 *   settleInstallments  money that arrived before approval comes off the end (§3.4)
 *   planState           on track, late or paid off, from the plan's charges (§4.1)
 *
 * A plan never changes what is owed, only when (§1 rule 1): every function
 * here keeps the cents it is given, to the cent.
 */
import type { ChargeLike } from "./engine";
import { applyOrderCompare, chargePartOf, DEFAULT_APPLY_ORDER, type ApplyOrder } from "../funds/allocate";

// ── Rules per community (§3.2, N-7, N-12) ─────────────────────────────────

export interface PlanRules {
  /** Owners may ask for themselves; staff can always ask on an owner's behalf. */
  ownersMayAsk: boolean;
  maxInstallments: number;
  minInstallmentCents: number;
  minTotalCents: number;
}

/** Peter, 2026-12-14 (N-7, N-12): 12 monthly payments, at least $25.00 each, at least $100.00 in all; owners may ask. */
export const PLAN_RULE_DEFAULTS: Readonly<PlanRules> = Object.freeze({
  ownersMayAsk: true,
  maxInstallments: 12,
  minInstallmentCents: 2500,
  minTotalCents: 10000,
});

/** The fewest installments a plan has. */
export const MIN_INSTALLMENTS = 2;
/** The first payment is due this many days after the ask, at the soonest (Reg E's 10-day notice), and at the latest. */
export const FIRST_DUE_MIN_DAYS = 10;
export const FIRST_DUE_MAX_DAYS = 45;

const parseJson = (raw: unknown): unknown => {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

const wholeAtLeast = (v: unknown, min: number, fallback: number): number => {
  const n = Number(v);
  return Number.isFinite(n) && n >= min ? Math.floor(n) : fallback;
};

/** `hoa_organizations.payment_plan_rules` as rules: null, a missing key or a nonsense value reads the default. */
export function planRulesOf(raw: unknown): PlanRules {
  const r = parseJson(raw);
  const o = r && typeof r === "object" ? (r as Record<string, unknown>) : {};
  const d = PLAN_RULE_DEFAULTS;
  return {
    ownersMayAsk: typeof o.owners_may_ask === "boolean" ? o.owners_may_ask : d.ownersMayAsk,
    maxInstallments: wholeAtLeast(o.max_installments, MIN_INSTALLMENTS, d.maxInstallments),
    minInstallmentCents: wholeAtLeast(o.min_installment_cents, 1, d.minInstallmentCents),
    minTotalCents: wholeAtLeast(o.min_total_cents, 1, d.minTotalCents),
  };
}

// ── Dates (ISO parts only, as engine.ts) ──────────────────────────────────

const day = (v: string | null | undefined): string => String(v ?? "").slice(0, 10);
const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
const parts = (iso: string) => {
  const [y, m, d] = day(iso).split("-").map(Number);
  return { y: y!, m: m!, d: d! };
};
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const dayNumber = (iso: string) => {
  const { y, m, d } = parts(iso);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
};
export function addDays(iso: string, n: number): string {
  return new Date((dayNumber(iso) + n) * 86_400_000).toISOString().slice(0, 10);
}
/** The same day of the month `k` months on, clamped to the month's last day. */
function monthOn(anchor: string, k: number): string {
  const { y, m, d } = parts(anchor);
  const idx = y * 12 + (m - 1) + k;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return `${ny}-${pad(nm)}-${pad(Math.min(d, daysIn(ny, nm)))}`;
}
const isIsoDay = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.slice(0, 10)) && !Number.isNaN(Date.parse(v.slice(0, 10)));

/** The default first payment: the 1st of the first month at least 10 days after `today` (§3.1). */
export function defaultFirstDue(today: string): string {
  const soonest = addDays(day(today), FIRST_DUE_MIN_DAYS);
  const { y, m, d } = parts(soonest);
  return d === 1 ? soonest : monthOn(`${y}-${pad(m)}-01`, 1);
}

const usd = (c: number) => `$${(c / 100).toFixed(2)}`;

// ── The schedule (§3.1) ───────────────────────────────────────────────────

export interface PlanInstallment {
  /** 1-based. */
  n: number;
  due: string;
  cents: number;
}

export type Refused = { refused: string };

/**
 * `count` monthly installments from `firstDue`, on the same day each month
 * (clamped to the month's end): each `floor(T / count)`, the extra cents on the
 * last (PB.9a's rule). With `today`, the first date must be 10 to 45 days out.
 */
export function planInstallments(input: {
  totalCents: number;
  count: number;
  firstDue: string;
  rules?: Partial<PlanRules>;
  /** The ask day: checks the first date's window. */
  today?: string;
}): { installments: PlanInstallment[] } | Refused {
  const rules = { ...PLAN_RULE_DEFAULTS, ...input.rules };
  const total = Math.round(Number(input.totalCents));
  const count = Number(input.count);
  if (!Number.isFinite(total) || total <= 0) return { refused: "Nothing is owed to put in a plan." };
  if (total < rules.minTotalCents) return { refused: `${usd(total)} is less than ${usd(rules.minTotalCents)}: pay it now instead of in a plan.` };
  if (!Number.isInteger(count) || count < MIN_INSTALLMENTS || count > rules.maxInstallments) {
    return { refused: `Choose from ${MIN_INSTALLMENTS} to ${rules.maxInstallments} payments.` };
  }
  const each = Math.floor(total / count);
  if (each < rules.minInstallmentCents) {
    const most = Math.min(rules.maxInstallments, Math.floor(total / rules.minInstallmentCents));
    return { refused: most >= MIN_INSTALLMENTS ? `At most ${most} payments for this amount.` : `${usd(total)} is too little to split: each payment must be at least ${usd(rules.minInstallmentCents)}.` };
  }
  if (!isIsoDay(input.firstDue)) return { refused: "Choose the first payment's date." };
  const first = day(input.firstDue);
  if (input.today) {
    const from = addDays(day(input.today), FIRST_DUE_MIN_DAYS);
    const to = addDays(day(input.today), FIRST_DUE_MAX_DAYS);
    if (first < from || first > to) return { refused: `The first payment must be due from ${from} to ${to}.` };
  }
  const installments: PlanInstallment[] = [];
  for (let i = 0; i < count; i++) {
    installments.push({ n: i + 1, due: monthOn(first, i), cents: i === count - 1 ? total - each * (count - 1) : each });
  }
  return { installments };
}

// ── Money before approval (§3.4, D-186) ───────────────────────────────────

export type Superseded = { superseded: "paid" | "reopened"; message: string };

/**
 * The schedule at approval, when the covered charges now owe `nowCents`: less
 * comes off the last installments (the last first; one at $0.00 is dropped);
 * more (a refund or a return reopened a charge) or nothing supersedes the ask.
 */
export function settleInstallments(installments: readonly PlanInstallment[], nowCents: number): { installments: PlanInstallment[] } | Superseded {
  const now = Math.round(Number(nowCents));
  const asked = installments.reduce((s, i) => s + i.cents, 0);
  if (!(now > 0)) return { superseded: "paid", message: "It was paid while the board was deciding." };
  if (now > asked) return { superseded: "reopened", message: `It owes ${usd(now)} now, more than the ${usd(asked)} asked. Ask again with the new amount.` };
  let off = asked - now;
  const out = installments.map((i) => ({ ...i }));
  for (let j = out.length - 1; j >= 0 && off > 0; j--) {
    const take = Math.min(out[j]!.cents, off);
    out[j]!.cents -= take;
    off -= take;
  }
  return { installments: out.filter((i) => i.cents > 0) };
}

// ── What a plan covers (§2.1) ─────────────────────────────────────────────

const OPEN = new Set(["active", "partially_paid", "overdue"]);
const FEE_LIKE = new Set(["late_fee", "interest", "collection_cost"]);
const cents = (v: unknown) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
const refOf = (v: unknown): string | null =>
  v == null || v === "" ? null : typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : String(v);

export type PlanChargeLike = ChargeLike & { fund?: unknown; date_created?: string | null };

const isOpen = (c: Pick<ChargeLike, "status" | "amount_remaining">) => OPEN.has(String(c.status ?? "")) && cents(c.amount_remaining) > 0;

/** An open waive or move on a charge (asking is refused until the board answers). */
export interface OpenAsk {
  charge: string;
  kind: "waive" | "move";
}

/**
 * The charges a plan for `member` on `unit` covers on `today`: open and past
 * due, or a late fee, interest or collection-cost line on a covered charge;
 * never mirrored from QuickBooks, never a plan's own charge, never one a bank
 * payment is paying (`onTheirWay`). Refused while one of them has an open
 * waive or move, or when nothing is past due.
 */
export function coveredCharges<C extends PlanChargeLike>(input: {
  charges: readonly C[];
  member: string;
  unit: string;
  today: string;
  onTheirWay?: Iterable<string>;
  openAsks?: readonly OpenAsk[];
}): { covered: C[]; totalCents: number } | Refused {
  const today = day(input.today);
  const clearing = new Set(input.onTheirWay ?? []);
  const mine = input.charges.filter(
    (c) =>
      refOf(c.member) === input.member &&
      refOf(c.unit) === input.unit &&
      isOpen(c) &&
      c.source !== "quickbooks" &&
      c.source !== "plan" &&
      !clearing.has(String(c.id)),
  );
  const ids = new Set(mine.filter((c) => !!c.due_date && day(c.due_date) < today).map((c) => String(c.id)));
  // Fees and interest on a covered charge ride with it, past due or not (one level: a fee never carries a fee).
  for (const c of mine) if (FEE_LIKE.has(c.request_type) && c.source_id && ids.has(String(c.source_id))) ids.add(String(c.id));
  const covered = mine.filter((c) => ids.has(String(c.id)));
  if (!covered.length) return { refused: "Nothing on this home is past due." };
  const asked = (input.openAsks ?? []).find((a) => ids.has(String(a.charge)));
  if (asked) {
    const c = covered.find((x) => String(x.id) === String(asked.charge))!;
    return { refused: `The board is deciding a ${asked.kind === "move" ? "move" : "waiver"} on ${c.title || "a charge"}. Ask again when it has answered.` };
  }
  return { covered, totalCents: covered.reduce((s, c) => s + cents(c.amount_remaining), 0) };
}

// ── Lines of each installment (§3.3, D-182) ───────────────────────────────

export interface PlanLine {
  /** The installment. */
  n: number;
  /** 1-based place in the installment, in apply order: the `k` of `plan:<plan>:<n>:<k>` and of `metadata.plan_line`. */
  k: number;
  /** The covered charges this line's money came from, in apply order. */
  from: string[];
  /** Null reads Operating. */
  fund: string | null;
  requestType: ChargeLike["request_type"];
  /** A balance brought forward's part (`metadata.part`). */
  part: string | null;
  cents: number;
}

/**
 * Walk the covered charges in the community's apply order and fill
 * installment 1, then 2, …, exactly as a payment fills them (`fill()` in
 * allocate.ts). Pieces of one installment with the same fund, type and part
 * merge into one line. Σ lines = Σ installments = Σ covered remaining, or
 * throws: the caller settles first (`settleInstallments`).
 */
export function planLines(input: { covered: readonly PlanChargeLike[]; installments: readonly PlanInstallment[]; order?: ApplyOrder }): PlanLine[] {
  const order = input.order ?? DEFAULT_APPLY_ORDER;
  const sorted = input.covered
    .map((c) => ({
      c,
      id: String(c.id),
      dueDate: c.due_date ?? null,
      requestType: c.request_type,
      part: chargePartOf(c.metadata),
      createdAt: c.date_created ?? null,
      left: cents(c.amount_remaining),
    }))
    .filter((x) => x.left > 0)
    .sort(applyOrderCompare(order));
  const owed = sorted.reduce((s, x) => s + x.left, 0);
  const scheduled = input.installments.reduce((s, i) => s + i.cents, 0);
  if (owed !== scheduled) throw new Error(`planLines: the charges owe ${usd(owed)}, the installments add up to ${usd(scheduled)}`);

  const out: PlanLine[] = [];
  let at = 0;
  for (const inst of input.installments) {
    let room = inst.cents;
    const mine: PlanLine[] = [];
    while (room > 0) {
      const x = sorted[at]!;
      const take = Math.min(room, x.left);
      const fund = refOf(x.c.fund);
      const same = mine.find((l) => l.fund === fund && l.requestType === x.requestType && l.part === x.part);
      if (same) {
        same.cents += take;
        if (!same.from.includes(x.id)) same.from.push(x.id);
      } else {
        mine.push({ n: inst.n, k: mine.length + 1, from: [x.id], fund, requestType: x.requestType, part: x.part, cents: take });
      }
      x.left -= take;
      room -= take;
      if (x.left === 0) at++;
    }
    out.push(...mine);
  }
  return out;
}

/** The `dedupe_key` of a line's charge (§3.5). */
export const planChargeKey = (planId: string, n: number, k: number) => `plan:${planId}:${n}:${k}`;

/** `plan:<plan>:<n>:<k>` read back; null for any other key. */
export function parsePlanChargeKey(key: unknown): { plan: string; n: number; k: number } | null {
  const m = /^plan:(.+):(\d+):(\d+)$/.exec(String(key ?? ""));
  return m ? { plan: m[1]!, n: Number(m[2]), k: Number(m[3]) } : null;
}

/** A plan charge's `metadata.plan_line` (§3.5), with `k` (its place in apply order) and `cents` (what it was billed at, for rule 26). */
export interface PlanLineMeta {
  n: number;
  of: number;
  k?: number;
  from?: string[];
  cents?: number;
}

/** A charge's `metadata.plan_line`, or null (Directus may hand metadata back as text). */
export function planLineOf(metadata: unknown): PlanLineMeta | null {
  const m = parseJson(metadata);
  const p = m && typeof m === "object" ? (m as { plan_line?: unknown }).plan_line : null;
  if (!p || typeof p !== "object") return null;
  const n = Number((p as PlanLineMeta).n);
  return Number.isInteger(n) && n > 0 ? (p as PlanLineMeta) : null;
}

// ── While it runs (§4.1–§4.3, §4.5) ───────────────────────────────────────

export type PlanStateName = "on_track" | "late" | "paid_off";

export interface InstallmentState {
  n: number;
  due: string;
  /** What it was billed (after any waiver), in cents. */
  cents: number;
  /** What is still owed on it. */
  leftCents: number;
  state: "paid" | "on_its_way" | "late" | "open";
}

export interface PlanState {
  state: PlanStateName;
  of: number;
  paidCount: number;
  /** The last payment n with 1…n all paid (0: none); "Paid ahead through payment 4" when its due date is after today. */
  paidThrough: number;
  next: { n: number; due: string; cents: number } | null;
  late: Array<{ n: number; due: string; cents: number }>;
  installments: InstallmentState[];
}

/**
 * The installments of a plan from its charges (`source: 'plan'`, `source_id` =
 * the plan), grouped by `metadata.plan_line.n`, else by due date. Canceled
 * lines (waived in full) are left out.
 */
export function installmentsOf<C extends Pick<ChargeLike, "id" | "source" | "source_id" | "status" | "due_date" | "metadata">>(planId: string, charges: readonly C[]): Array<{ n: number; due: string; lines: C[] }> {
  const mine = charges.filter((c) => c.source === "plan" && String(c.source_id ?? "") === planId && c.status !== "canceled" && c.status !== "draft");
  const dues = [...new Set(mine.map((c) => day(c.due_date)))].sort();
  const groups = new Map<number, C[]>();
  for (const c of mine) {
    const n = planLineOf(c.metadata)?.n ?? dues.indexOf(day(c.due_date)) + 1;
    groups.set(n, [...(groups.get(n) ?? []), c]);
  }
  return [...groups]
    .sort((a, b) => a[0] - b[0])
    .map(([n, lines]) => ({ n, due: lines.map((l) => day(l.due_date)).sort()[0]!, lines }));
}

/**
 * Where a plan stands on `today` (§4.1): an installment is paid when nothing is
 * left on it, on its way when every open line is in `onTheirWay`, late when
 * neither and today is past its due date plus grace. On track while none is
 * late; paid off when all are paid.
 */
export function planState(
  plan: { id: string },
  charges: readonly ChargeLike[],
  today: string,
  graceDays: number,
  onTheirWay: Iterable<string> = [],
): PlanState {
  const t = day(today);
  const clearing = new Set(onTheirWay);
  const grace = Math.max(0, Math.floor(Number(graceDays) || 0));
  const installments: InstallmentState[] = installmentsOf(plan.id, charges).map(({ n, due, lines }) => {
    const open = lines.filter(isOpen);
    const leftCents = open.reduce((s, c) => s + cents(c.amount_remaining), 0);
    const billed = lines.reduce((s, c) => s + cents(c.amount), 0);
    const state: InstallmentState["state"] =
      leftCents === 0 ? "paid" : open.every((c) => clearing.has(c.id)) ? "on_its_way" : addDays(due, grace) < t ? "late" : "open";
    return { n, due, cents: billed, leftCents, state };
  });
  const paidCount = installments.filter((i) => i.state === "paid").length;
  let paidThrough = 0;
  for (const i of installments) {
    if (i.state !== "paid") break;
    paidThrough = i.n;
  }
  const late = installments.filter((i) => i.state === "late").map((i) => ({ n: i.n, due: i.due, cents: i.leftCents }));
  const unpaid = installments.find((i) => i.state !== "paid");
  return {
    state: installments.length > 0 && !unpaid ? "paid_off" : late.length ? "late" : "on_track",
    of: installments.length,
    paidCount,
    paidThrough,
    next: unpaid ? { n: unpaid.n, due: unpaid.due, cents: unpaid.leftCents } : null,
    late,
    installments,
  };
}
