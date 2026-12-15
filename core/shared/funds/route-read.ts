/**
 * The one read of what routed payouts owe (docs/spec-fund-routing.md §4.2,
 * §4.3), from Directus rows to `planRoutes`' cents input. Pure: the daily job
 * (core/server/utils/route-payouts.ts), the map screen and books rule 25 all
 * build their input here, so they agree to the cent.
 *
 * What counts (§4.2): online payments on the community's account, created at
 * or after `fund_routing_from`, that booked money: `succeeded`, `refunded`, or
 * `failed` after they had succeeded (a bank payment returned after it landed:
 * it kept its `payment` rows and the return wrote `refund` rows under
 * `fail:<pi>`). A payment that failed while clearing booked nothing (D-D) and
 * is left out, fees and all.
 *
 * Refunds, lost disputes and returns are the ledger's `refund` rows: the
 * webhook writes them (`refund:<re>`, `dispute:<dp>`, `fail:<pi>`). Nothing
 * here adds a second "return" row for them (6.2a's read did, for a lost
 * dispute, and so counted a lost card dispute twice: 6.2b's finding).
 *
 * Operating carries what is not dues (§4.3, D-172). Per counted payment:
 * - the ledger knows the owner's fee it gave back (`fee_refunded`, else
 *   fee-last over `net_amount`, as books rule 1 reads it): a debit;
 * - Stripe knows the rest (a dispute's withdrawal and fee, an ACH return's
 *   fee, the application fee given back with a refund). The daily job reads
 *   those per payment (`stripePaymentDebits`) and stores them on its run; a
 *   later read passes the last run's `storedDebits`, which replace the
 *   ledger's figure for those payments.
 */
import { isBankMove } from "./bank-move";
import { splitRefundForFee } from "../billing/fee-booking";
import { operatingFundOf, type FundRow } from "./balances";
import { routeDay, type PlanRoutesInput, type RouteAlloc, type RouteBankMove, type RouteDebit, type RoutePayment, type RouteSent } from "./routing";

type Ref = string | { id?: unknown } | null | undefined;
export const refId = (v: unknown): string | null =>
  v == null || v === "" ? null : typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : String(v);
export const centsOf = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && v !== "" ? Number(v) : 0;
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
const day = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null);

/** A debit for Operating tied to one payment (`RouteDebit` plus the payment it came from). */
export interface PaymentDebit extends RouteDebit {
  paymentId: string;
}

export interface RoutePaymentRow {
  id: string;
  status?: string | null;
  amount?: unknown;
  net_amount?: unknown;
  convenience_fee?: unknown;
  fee_refunded?: unknown;
  stripe_fee?: unknown;
  platform_fee?: unknown;
  available_on?: string | null;
  stripe_charge_id?: string | null;
  disputed?: string | null;
  date_created?: string | null;
}

export interface RouteAllocRow {
  id?: string;
  transaction?: Ref;
  fund?: Ref;
  kind?: string | null;
  amount?: unknown;
  date?: string | null;
  refund_ref?: string | null;
}

export interface RouteSentRow {
  id?: string;
  payout_account?: Ref;
  route_key?: string | null;
  route_lines?: unknown;
  status?: string | null;
  amount?: unknown;
  date_created?: string | null;
}

export interface RouteTransferRow {
  from_fund?: Ref;
  to_fund?: Ref;
  amount?: unknown;
  status?: string | null;
  kind?: string | null;
  date?: string | null;
}

/** Payment statuses the Directus filter lets through; `failed` is kept only when it had booked money. */
export const ROUTE_PAYMENT_STATUSES = ["succeeded", "refunded", "failed"] as const;

/** `route_lines` as stored (`[{ fund, cents }]`; also `fundId`, or a JSON string). */
export function routeLinesOf(raw: unknown): Array<{ fundId: string; cents: number }> {
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(v)) return [];
  return v
    .filter((l) => l && typeof l === "object")
    .map((l: any) => ({ fundId: String(l.fund ?? l.fundId ?? ""), cents: Math.trunc(Number(l.cents) || 0) }))
    .filter((l) => l.fundId);
}

/** The routed payouts already made, as `planRoutes` reads them. */
export function routeSentOf(rows: readonly RouteSentRow[]): RouteSent[] {
  return rows
    .filter((s) => refId(s.payout_account) && s.route_key)
    .map((s) => ({ accountId: refId(s.payout_account)!, status: s.status ?? null, lines: routeLinesOf(s.route_lines) }));
}

/**
 * A done bank move the board made for a §4.6 returned payment (a closed fund's
 * bank paid Operating's): it settles the closed fund's negative and
 * Operating's carry (6.3's rule, shared so the job, the map and rule 25 agree).
 */
export function returnedPaymentMoves(input: {
  operatingFundId: string;
  funds: ReadonlyArray<{ id: string; status?: string | null }>;
  transfers: readonly RouteTransferRow[];
}): RouteBankMove[] {
  const closed = new Set(input.funds.filter((f) => f.status === "closed").map((f) => String(f.id)));
  const op = input.operatingFundId;
  return input.transfers
    .filter((t) => t.status === "done" && isBankMove(t) && closed.has(refId(t.from_fund) ?? "") && refId(t.to_fund) === op)
    .map((t) => ({ fromFundId: refId(t.from_fund)!, toFundId: op, cents: centsOf(t.amount), date: day(t.date) }));
}

/** The owner's fee a payment gave back so far, as books rule 1 reads it. */
export function feeGivenBackCents(t: RoutePaymentRow): number {
  const gross = centsOf(t.amount);
  const hasNet = t.net_amount != null && t.net_amount !== "";
  const refunded = hasNet ? Math.max(0, gross - centsOf(t.net_amount)) : t.status === "refunded" ? gross : 0;
  const fee = Math.max(0, centsOf(t.convenience_fee));
  if (t.fee_refunded != null && t.fee_refunded !== "") return Math.min(Math.max(0, centsOf(t.fee_refunded)), fee, refunded);
  return splitRefundForFee({ grossCents: gross, feeCents: fee, refundedBeforeCents: 0, refundedAfterCents: refunded }).feeToDateCents;
}

/** Whether Stripe's fee of a payment is known (`stripe_fee` read from its balance transaction). */
export const feeKnown = (t: RoutePaymentRow): boolean => t.stripe_fee != null && t.stripe_fee !== "";

/**
 * Since routing was last switched on (6.5): a routed payout or a done bank move
 * from an earlier routed spell (routed → sweep → routed) belongs to that
 * spell's payments, which this read no longer counts. Rows with no date are kept.
 */
const sinceRouting = (from: string, d: unknown, dayOnly = false): boolean => {
  if (d == null || d === "") return true;
  if (dayOnly) return String(d).slice(0, 10) >= from.slice(0, 10);
  const t = Date.parse(String(d));
  const f = Date.parse(from);
  return !Number.isFinite(t) || !Number.isFinite(f) || t >= f;
};

/** Whether a payment booked money (and so counts): a failed one only if it had `payment` rows before it failed. */
function booked(t: RoutePaymentRow, allocs: readonly RouteAllocRow[]): boolean {
  if (t.status === "succeeded" || t.status === "refunded") return true;
  if (t.status !== "failed") return false;
  return allocs.some((a) => (a.kind === "payment" || a.kind === "credit") && centsOf(a.amount) > 0);
}

/** The ledger's debits for Operating: the owner's fee given back, per payment, on the day of its last reversal. */
export function ledgerPaymentDebits(payments: readonly RoutePaymentRow[], allocsByPayment: ReadonlyMap<string, readonly RouteAllocRow[]>): PaymentDebit[] {
  const out: PaymentDebit[] = [];
  for (const t of payments) {
    const back = feeGivenBackCents(t);
    if (back <= 0) continue;
    const dates = (allocsByPayment.get(String(t.id)) ?? []).filter((a) => a.kind === "refund" || a.kind === "return").map((a) => day(a.date)).filter((d): d is string => !!d);
    const date = dates.sort().at(-1) ?? day(t.date_created);
    out.push({ paymentId: String(t.id), kind: "fee_refund", cents: back, date });
  }
  return out;
}

/** The payments whose Stripe side the job reads for debits: anything refunded, returned or disputed. */
export function paymentsNeedingStripe(payments: readonly RoutePaymentRow[], allocsByPayment: ReadonlyMap<string, readonly RouteAllocRow[]>): RoutePaymentRow[] {
  return payments.filter((t) => {
    if (!t.stripe_charge_id) return false;
    if (t.status === "refunded" || t.status === "failed") return true;
    if (t.disputed && t.disputed !== "none") return true;
    return (allocsByPayment.get(String(t.id)) ?? []).some((a) => a.kind === "refund" || a.kind === "return");
  });
}

/** What the ledger took back from a payment's funds (cents, positive): its `refund` and `return` rows. */
export function duesTakenBackCents(allocs: readonly RouteAllocRow[]): number {
  return -allocs.filter((a) => a.kind === "refund" || a.kind === "return").reduce((s, a) => s + centsOf(a.amount), 0);
}

export interface RouteReadRows {
  org: { timezone?: string | null; fund_routing_from?: string | null };
  funds: ReadonlyArray<Record<string, any>>;
  accounts: ReadonlyArray<Record<string, any>>;
  payments: readonly RoutePaymentRow[];
  allocations: readonly RouteAllocRow[];
  sent: readonly RouteSentRow[];
  transfers?: readonly RouteTransferRow[];
  /**
   * Operating's debits read from Stripe for some payments (the job's, or the
   * last run's stored ones): they replace the ledger's fee-given-back for
   * those payments. Debits with no payment (`paymentId: ""`) are added as is.
   */
  stripeDebits?: readonly PaymentDebit[];
  /** Payments whose Stripe read is in `stripeDebits` (even when it found no debit). */
  stripeRead?: ReadonlySet<string>;
  now?: Date;
}

export interface RouteRead {
  input: PlanRoutesInput;
  /** The debits used, per payment (what a run stores). */
  debits: PaymentDebit[];
  /** The counted payments, by id. */
  payments: Map<string, RoutePaymentRow>;
  allocsByPayment: Map<string, RouteAllocRow[]>;
}

/**
 * `planRoutes`' input for "what is owed" (`availableCents: Infinity`; the job
 * sets the balance). Null before routing was ever on, or with no Operating fund.
 */
export function routeRead(rows: RouteReadRows): RouteRead | null {
  if (!rows.org.fund_routing_from) return null;
  const from = String(rows.org.fund_routing_from);
  const operatingFundId = operatingFundOf(rows.funds as FundRow[]);
  if (!operatingFundId) return null;

  const allocsByPayment = new Map<string, RouteAllocRow[]>();
  for (const a of rows.allocations) {
    const t = refId(a.transaction);
    if (t) allocsByPayment.set(t, [...(allocsByPayment.get(t) ?? []), a]);
  }
  const counted = rows.payments.filter((t) => booked(t, allocsByPayment.get(String(t.id)) ?? []));
  const payments = new Map(counted.map((t) => [String(t.id), t]));

  const routePayments: RoutePayment[] = counted.map((p) => ({
    id: String(p.id),
    // Stripe's fee unread (the webhook could not read it): the payment waits, or Operating would be
    // paid the fee it never got (6.5). The job fills it from the balance transaction.
    availableOn: feeKnown(p) ? day(p.available_on) : null,
    convenienceFeeCents: centsOf(p.convenience_fee),
    stripeFeeCents: centsOf(p.stripe_fee),
    platformFeeCents: centsOf(p.platform_fee),
  }));
  const allocations: RouteAlloc[] = [];
  for (const [paymentId, list] of allocsByPayment) {
    if (!payments.has(paymentId)) continue;
    for (const a of list) {
      allocations.push({ paymentId, fundId: refId(a.fund), kind: String(a.kind ?? ""), cents: centsOf(a.amount), date: day(a.date) });
    }
  }

  const fromStripe = new Set([...(rows.stripeRead ?? []), ...(rows.stripeDebits ?? []).map((d) => d.paymentId).filter(Boolean)]);
  const debits: PaymentDebit[] = [
    ...ledgerPaymentDebits(counted, allocsByPayment).filter((d) => !fromStripe.has(d.paymentId)),
    ...(rows.stripeDebits ?? []).filter((d) => !d.paymentId || payments.has(d.paymentId)),
  ];

  const funds = rows.funds.map((f) => ({ id: String(f.id), kind: f.kind, status: f.status, payoutAccountId: refId(f.payout_account) }));
  return {
    input: {
      operatingFundId,
      funds,
      accounts: rows.accounts.map((a) => ({ id: String(a.id), isDefault: a.is_default === true, status: a.status ?? "pending" })),
      payments: routePayments,
      allocations,
      otherDebits: debits.map(({ kind, cents, date }) => ({ kind, cents, date })),
      sent: routeSentOf(rows.sent.filter((s) => sinceRouting(from, s.date_created))),
      bankMoves: returnedPaymentMoves({ operatingFundId, funds, transfers: (rows.transfers ?? []).filter((t) => sinceRouting(from, t.date, true)) }),
      availableCents: Number.POSITIVE_INFINITY,
      today: routeDay(rows.org, rows.now ?? new Date()),
    },
    debits,
    payments,
    allocsByPayment,
  };
}

/** The debits a run stored (`route_runs.plan.debits`), read back. */
export function storedDebitsOf(plan: unknown): { debits: PaymentDebit[]; read: Set<string> } {
  let v = plan;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      v = null;
    }
  }
  const p = (v && typeof v === "object" ? v : {}) as { debits?: unknown; stripeRead?: unknown };
  const debits = (Array.isArray(p.debits) ? p.debits : [])
    .filter((d) => d && typeof d === "object")
    .map((d: any) => ({ paymentId: String(d.paymentId ?? ""), kind: String(d.kind ?? "adjustment"), cents: Math.trunc(Number(d.cents) || 0), date: day(d.date) }));
  const read = new Set((Array.isArray(p.stripeRead) ? p.stripeRead : []).map(String));
  return { debits, read };
}
