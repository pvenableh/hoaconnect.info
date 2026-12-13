/**
 * What held credit will do to a previewed dues run (PB.A: money paid ahead
 * before the start date is held as credit, and the billing worker's first run
 * puts it on each home's first bills). The same plan the worker applies
 * (`planCreditApplications`): every open charge of the member, in the
 * community's apply order, the new ones included. Pure, in cents.
 */
import { asApplyOrder, chargePartOf, heldCreditByTransaction, planCreditApplications } from "../funds/allocate";
import type { DuesPlan } from "./dues-plan";
import { lateFeeFundFor } from "./schedule-fund";

export interface OpenChargeRow {
  id: string;
  member?: unknown;
  status?: string | null;
  amount?: unknown;
  amount_paid?: unknown;
  due_date?: string | null;
  request_type?: string | null;
  fund?: unknown;
  date_created?: string | null;
  /** A balance brought forward's part, for the apply order. */
  metadata?: unknown;
}

export interface DuesCredit {
  /** Cents of each previewed charge paid by credit already posted, keyed `<periodKey>:<index>`. */
  applied: Record<string, number>;
  /** Paid-ahead credit still waiting on the board, in cents by member. */
  waiting: Record<string, number>;
}

const OPEN = new Set(["active", "overdue", "partially_paid"]);
const idOf = (v: unknown): string | null => (v == null ? null : typeof v === "object" ? String((v as { id?: unknown }).id ?? "") || null : String(v));
const cents = (v: unknown) => Math.round(Number(v ?? 0) * 100);

export function creditFromRows(input: {
  plan: DuesPlan;
  open: ReadonlyArray<OpenChargeRow>;
  /** `payment_allocations` with no charge. */
  creditRows: any[];
  /** Proposed `owner` opening adjustments (negative amounts are credits). */
  waitingRows: ReadonlyArray<{ member?: unknown; amount?: unknown }>;
  funds: ReadonlyArray<any>;
  order: unknown;
}): DuesCredit {
  const out: DuesCredit = { applied: {}, waiting: {} };
  for (const r of input.waitingRows) {
    const member = idOf(r.member);
    const c = cents(r.amount);
    if (member && c < 0) out.waiting[member] = (out.waiting[member] ?? 0) - c;
  }

  const operating = lateFeeFundFor(input.funds as any[]);
  const held = heldCreditByTransaction(input.creditRows);
  if (!operating || !held.length) return out;

  const existing = input.open
    .filter((c) => OPEN.has(String(c.status)) && idOf(c.member))
    .map((c) => ({
      id: String(c.id),
      memberId: idOf(c.member)!,
      fundId: idOf(c.fund),
      remainingCents: Math.max(0, cents(c.amount) - cents(c.amount_paid)),
      dueDate: c.due_date ?? null,
      requestType: c.request_type ?? null,
      part: chargePartOf(c.metadata),
      createdAt: c.date_created ?? null,
    }));
  const planned = input.plan.periods.flatMap((p) =>
    p.charges.map((c, i) => ({
      id: `${p.key}:${i}`,
      memberId: c.memberId,
      fundId: c.fundId,
      remainingCents: c.cents,
      dueDate: c.dueDate,
      requestType: "monthly_dues",
      createdAt: null,
    })),
  );
  const mine = new Set(planned.map((c) => c.id));
  for (const application of planCreditApplications(held, [...existing, ...planned] as any, asApplyOrder(input.order), operating)) {
    for (const l of application.lines) {
      if (l.chargeId && mine.has(l.chargeId)) out.applied[l.chargeId] = (out.applied[l.chargeId] ?? 0) + l.amountCents;
    }
  }
  return out;
}
