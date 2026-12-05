/**
 * Writing `payment_allocations` (docs/spec-funds.md §2, §5, build step 5).
 *
 * The Stripe webhook and `POST /api/org/payments/record` book money here: the
 * split itself is `core/shared/funds/allocate.ts` (allocatePayment,
 * reverseAllocations, chargeUpdates); this file only reads what those need,
 * writes the lines as rows, and moves the charges.
 *
 * Every read is through the organization filter: a charge id from another
 * community is never credited.
 */
import { createItems, readItems, updateItem } from "@directus/sdk";
import { operatingFundId } from "#core/server/utils/funds";
import {
  DEFAULT_APPLY_ORDER,
  allocatePayment,
  chargeUpdates,
  reverseAllocations,
  type AllocCharge,
  type AllocKind,
  type AllocLine,
  type AllocPick,
  type ApplyOrder,
  type StoredAlloc,
} from "#core/shared/funds/allocate";
import { cents, fromCents } from "#core/shared/money/charge-corrections";
import { allocationDedupeKey, fundsDedupeKeysOn, isRecordNotUnique } from "#core/shared/funds/dedupe";
import { requestStatusAfter } from "#core/shared/billing/refund";

type Client = { request: (cmd: any) => Promise<any> };

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

/** A charge as the allocation writers read it. */
export interface AllocChargeRow {
  id: string;
  organization?: unknown;
  status?: string | null;
  amount?: unknown;
  amount_paid?: unknown;
  due_date?: string | null;
  date_created?: string | null;
  request_type?: string | null;
  fund?: unknown;
  paid_at?: string | null;
}

export const ALLOC_CHARGE_FIELDS = [
  "id", "organization", "status", "amount", "amount_paid", "due_date", "date_created", "request_type", "fund", "paid_at",
];

/** The charges among `ids` that belong to this organization. */
export async function readChargesForAllocation(directus: Client, orgId: string, ids: string[]): Promise<AllocChargeRow[]> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!orgId || !unique.length) return [];
  const rows = ((await directus.request(
    readItems("payment_requests" as never, {
      filter: { id: { _in: unique }, organization: { _eq: orgId } },
      fields: ALLOC_CHARGE_FIELDS,
      limit: -1,
    } as any),
  )) ?? []) as AllocChargeRow[];
  return rows.filter((r) => unique.includes(String(r.id)));
}

const APPLY_ORDERS: readonly ApplyOrder[] = ["due_date_then_type", "due_date_only", "fees_last"];

/**
 * The community's apply order (`hoa_organizations.allocation_order`, Q2), the
 * default when unset, unknown or unreadable: a failed read never stops money
 * being booked.
 */
export async function readAllocationOrder(directus: Client, orgId: string): Promise<ApplyOrder> {
  try {
    const rows = ((await directus.request(
      readItems("hoa_organizations" as never, { filter: { id: { _eq: orgId } }, fields: ["allocation_order"], limit: 1 } as any),
    )) ?? []) as Array<{ allocation_order?: string | null }>;
    return asApplyOrder(Array.isArray(rows) ? rows[0]?.allocation_order : null);
  } catch {
    return DEFAULT_APPLY_ORDER;
  }
}

export const asApplyOrder = (v: unknown): ApplyOrder =>
  APPLY_ORDERS.includes(v as ApplyOrder) ? (v as ApplyOrder) : DEFAULT_APPLY_ORDER;

/** What the allocator reads from a charge. A canceled charge owes nothing. */
export function toAllocCharge(c: AllocChargeRow): AllocCharge {
  const owed = c.status === "canceled" ? 0 : Math.max(0, cents(c.amount) - cents(c.amount_paid));
  return {
    id: String(c.id),
    fundId: idOf(c.fund),
    remainingCents: owed,
    dueDate: c.due_date ?? null,
    requestType: c.request_type ?? null,
    createdAt: c.date_created ?? null,
  };
}

export interface AllocContext {
  orgId: string;
  transactionId: string;
  memberId: string | null;
  /** YYYY-MM-DD. */
  date: string;
  refundRef?: string | null;
}

/**
 * Lines as `payment_allocations` rows, in dollars. With `dedupe` (FUNDS_DEDUPE_KEYS=1,
 * once the field exists) each row carries its replay key (core/shared/funds/dedupe.ts).
 */
export function allocationRows(lines: AllocLine[], ctx: AllocContext, dedupe: boolean = fundsDedupeKeysOn()) {
  return lines.map((l) => ({
    organization: ctx.orgId,
    transaction: ctx.transactionId,
    payment_request: l.chargeId,
    fund: l.fundId,
    member: ctx.memberId,
    kind: l.kind,
    amount: fromCents(l.amountCents),
    date: ctx.date,
    refund_ref: ctx.refundRef ?? null,
    ...(dedupe ? { dedupe_key: allocationDedupeKey(l, ctx) } : {}),
  }));
}

/**
 * Write the lines in one request (they land together or not at all). Returns
 * "replayed" when a unique key refused them: another delivery of the same
 * work already booked these rows.
 */
async function writeRows(directus: Client, lines: AllocLine[], ctx: AllocContext): Promise<"written" | "replayed" | "none"> {
  if (!lines.length) return "none";
  try {
    await directus.request(createItems("payment_allocations" as never, allocationRows(lines, ctx) as any));
    return "written";
  } catch (e) {
    if (!isRecordNotUnique(e)) throw e;
    console.log(`[allocations] transaction ${ctx.transactionId}${ctx.refundRef ? ` refund ${ctx.refundRef}` : ""}: already booked by another delivery`);
    return "replayed";
  }
}

/**
 * Move the charges the lines touch (`chargeUpdates` decides the numbers;
 * `amount_paid` never passes the charge's amount). Returns the ids now paid in
 * full, so the caller can close any waiver still open on them.
 */
export async function applyChargeUpdates(
  directus: Client,
  lines: AllocLine[],
  charges: AllocChargeRow[],
  nowIso: string = new Date().toISOString(),
): Promise<string[]> {
  const byId = new Map(charges.map((c) => [String(c.id), c]));
  // In the lines' order (apply order for a payment, newest first for a refund).
  const order = [...new Set(lines.map((l) => l.chargeId).filter((x): x is string => !!x))];
  const touched = order.map((id) => byId.get(id)).filter((c): c is AllocChargeRow => !!c);
  const updates = chargeUpdates(
    lines,
    touched.map((c) => ({ id: String(c.id), amount: c.amount, amount_paid: c.amount_paid, due_date: c.due_date ?? null })),
    nowIso,
  );
  const paid: string[] = [];
  for (const u of updates) {
    const was = byId.get(u.id);
    // A canceled charge stays canceled and owes nothing: a refund of money it
    // once took moves what it was paid, never reopens it as owed.
    if (was?.status === "canceled") {
      await directus.request(updateItem("payment_requests" as never, u.id, { amount_paid: u.amount_paid } as any));
      continue;
    }
    await directus.request(
      updateItem("payment_requests" as never, u.id, {
        amount_paid: u.amount_paid,
        amount_remaining: u.amount_remaining,
        status: u.status,
        ...(u.status === "paid" ? { paid_at: was?.paid_at || nowIso } : was?.paid_at ? { paid_at: null } : {}),
      } as any),
    );
    if (u.status === "paid") paid.push(u.id);
  }
  return paid;
}

/**
 * Book one payment: split it across `chargeIds` (this org's only), write the
 * lines (an overpayment is a `credit` line in Operating, never extra on a
 * charge), then move the charges. The caller guards replays: this runs once
 * per transaction.
 *
 * With `lines` (the record route's split, already checked by allocateExplicit
 * or allocatePayment against `charges`) nothing is split here: the lines are
 * written as given, after a check that they sum to the payment and name only
 * `charges`.
 */
export async function allocateTransaction(
  directus: Client,
  input: AllocContext & {
    amountCents: number;
    chargeIds: string[];
    /** The charges, when the caller already read them (ALLOC_CHARGE_FIELDS, through the org filter). */
    charges?: AllocChargeRow[];
    /** The community's apply order, when the caller already read it. */
    order?: ApplyOrder;
    /** The split, when the caller already made it: written as given. */
    lines?: AllocLine[];
  },
): Promise<{ lines: AllocLine[]; creditCents: number; paidChargeIds: string[]; replayed: boolean }> {
  let charges: AllocChargeRow[];
  let lines: AllocLine[];
  let creditCents: number;
  if (input.lines) {
    charges = input.charges ?? (await readChargesForAllocation(directus, input.orgId, input.chargeIds));
    const known = new Set(charges.map((c) => String(c.id)));
    const total = input.lines.reduce((s, l) => s + l.amountCents, 0);
    if (total !== input.amountCents || input.lines.some((l) => l.chargeId && !known.has(l.chargeId))) {
      throw new Error(`[allocations] transaction ${input.transactionId}: lines do not match the payment or its charges`);
    }
    lines = input.lines;
    creditCents = lines.filter((l) => l.kind === "credit").reduce((s, l) => s + l.amountCents, 0);
  } else {
    const [read, fundId, order] = await Promise.all([
      input.charges ?? readChargesForAllocation(directus, input.orgId, input.chargeIds),
      operatingFundId(input.orgId, directus),
      input.order ?? readAllocationOrder(directus, input.orgId),
    ]);
    charges = read;
    ({ lines, creditCents } = allocatePayment({
      amountCents: input.amountCents,
      charges: charges.map(toAllocCharge),
      order,
      operatingFundId: fundId,
    }));
  }
  if ((await writeRows(directus, lines, input)) === "replayed") {
    // Another delivery booked this transaction and moves its charges: report
    // what it booked, move nothing.
    const stored = ((await directus.request(
      readItems("payment_allocations" as never, {
        filter: { transaction: { _eq: input.transactionId }, organization: { _eq: input.orgId }, kind: { _in: ["payment", "credit"] } },
        fields: ["kind", "amount", "payment_request", "fund"],
        limit: -1,
      } as any),
    )) ?? []) as StoredRow[];
    const booked = stored.map(asLine);
    const credit = booked.filter((l) => l.kind === "credit").reduce((s, l) => s + l.amountCents, 0);
    return { lines: booked, creditCents: credit, paidChargeIds: [], replayed: true };
  }
  const paidChargeIds = await applyChargeUpdates(directus, lines, charges);
  return { lines, creditCents, paidChargeIds, replayed: false };
}

/** A `payment_allocations` row of one transaction, as the reversal reads it. */
export interface StoredRow {
  kind: AllocKind;
  amount: unknown;
  payment_request?: unknown;
  fund: unknown;
  refund_ref?: string | null;
}

export const STORED_ALLOC_FIELDS = ["kind", "amount", "payment_request", "fund", "refund_ref"];

export const asLine = (r: StoredRow): AllocLine => ({
  kind: r.kind,
  chargeId: idOf(r.payment_request),
  fundId: String(idOf(r.fund)),
  amountCents: cents(r.amount),
});

/**
 * A reversal by the charges an admin picked (docs/spec-receivables.md §4):
 * each pick takes back at most what this transaction still holds on that
 * charge, in that charge's fund; whatever the picks leave of the amount comes
 * back off the credit it still holds. The mirror of `allocateExplicit`. Pure.
 *
 * Errors (any one returns no lines): a pick on a charge this payment holds
 * nothing on, the same charge twice, a pick that is not a positive whole
 * number of cents or is over what the charge holds, picks over the amount, or
 * a rest the held credit cannot cover.
 */
export function reversePicked(
  refundCents: number,
  picks: AllocPick[],
  stored: Array<Pick<AllocLine, "kind" | "chargeId" | "fundId" | "amountCents">>,
): { lines: AllocLine[]; errors: string[] } {
  const errors: string[] = [];
  if (!Number.isInteger(refundCents) || refundCents <= 0) errors.push("The amount must be more than zero.");
  const onCharge = new Map<string, { held: number; fundId: string }>();
  const creditHeld = new Map<string, number>();
  for (const l of stored) {
    if (l.chargeId == null) {
      creditHeld.set(l.fundId, (creditHeld.get(l.fundId) ?? 0) + l.amountCents);
      continue;
    }
    const cur = onCharge.get(l.chargeId) ?? { held: 0, fundId: l.fundId };
    cur.held += l.amountCents;
    if (l.kind !== "refund") cur.fundId = l.fundId;
    onCharge.set(l.chargeId, cur);
  }
  const lines: AllocLine[] = [];
  const seen = new Set<string>();
  let picked = 0;
  for (const p of picks) {
    const id = String(p.chargeId ?? "");
    if (seen.has(id)) {
      errors.push(`Charge ${id} is picked more than once.`);
      continue;
    }
    seen.add(id);
    const on = onCharge.get(id);
    if (!on || on.held <= 0) {
      errors.push(`This payment holds nothing on charge ${id}.`);
      continue;
    }
    if (!Number.isInteger(p.cents) || p.cents <= 0) {
      errors.push(`The amount for charge ${id} must be more than zero.`);
      continue;
    }
    if (p.cents > on.held) {
      errors.push(`The amount for charge ${id} is more than this payment put on it.`);
      continue;
    }
    picked += p.cents;
    lines.push({ kind: "refund", chargeId: id, fundId: on.fundId, amountCents: -p.cents });
  }
  if (Number.isInteger(refundCents) && picked > refundCents) errors.push("The lines add up to more than the amount reversed.");
  if (errors.length) return { lines: [], errors };

  let left = refundCents - picked;
  const credit: AllocLine[] = [];
  for (const [fundId, held] of creditHeld) {
    if (left <= 0) break;
    const back = Math.min(Math.max(0, held), left);
    if (back <= 0) continue;
    credit.push({ kind: "refund", chargeId: null, fundId, amountCents: -back });
    left -= back;
  }
  if (left > 0) return { lines: [], errors: ["The lines and the credit this payment still holds come to less than the amount reversed."] };
  // Credit first, as reverseAllocations writes it.
  return { lines: [...credit, ...lines], errors };
}

/**
 * Take a refund back off one transaction's allocations (credit first, then
 * newest due first, Q11), as `refund` rows keyed by `refundRef`. A refund
 * whose rows are already written (a run that stopped before the transaction
 * was updated) reuses them instead of writing a second set, and moves only the
 * charges that do not show it yet. The charges move by the same lines. The
 * webhook runs this before it writes the transaction's net, so a failure here
 * is retried by Stripe.
 */
export async function reverseTransaction(
  directus: Client,
  input: AllocContext & {
    refundCents: number;
    refundRef: string;
    /**
     * Stripe's cumulative refunded amount on the charge, with `refundRef`'s
     * prefix (`<charge id>:`): the reversal is capped at this less what refund
     * rows under that prefix already took back, so a refund whose rows were
     * written by a run that then failed is never taken back again by a later one.
     */
    refundedToDateCents?: number;
    /**
     * The charges an admin picked to take the reversal back from (an offline
     * reversal, docs/spec-receivables.md §4): `reversePicked` instead of
     * credit first, newest due first. The caller has already checked them
     * against the same rows; a pick that no longer fits throws.
     */
    picks?: AllocPick[];
    /** The transaction's allocation rows, when the caller already read them (STORED_ALLOC_FIELDS). */
    rows?: StoredRow[];
  },
): Promise<{ lines: AllocLine[]; paidChargeIds: string[]; concurrent: boolean }> {
  const rows =
    input.rows ??
    (((await directus.request(
      readItems("payment_allocations" as never, {
        filter: { transaction: { _eq: input.transactionId }, organization: { _eq: input.orgId } },
        fields: STORED_ALLOC_FIELDS,
        limit: -1,
      } as any),
    )) ?? []) as StoredRow[]);
  if (!rows.length) {
    console.warn(`[allocations] transaction ${input.transactionId} has no allocations; refund reverses no charge`);
    return { lines: [], paidChargeIds: [], concurrent: false };
  }
  const chargeIds = [...new Set(rows.map((r) => idOf(r.payment_request)).filter((x): x is string => !!x))];
  const charges = await readChargesForAllocation(directus, input.orgId, chargeIds);

  const already = rows.filter((r) => r.kind === "refund" && r.refund_ref === input.refundRef);
  let lines: AllocLine[];
  if (already.length) {
    // A resend after a run that wrote the rows but stopped before every charge
    // moved (or before the transaction's net was written). Move only the
    // charges that do not show the refund yet, so a charge is never reversed
    // twice.
    lines = await linesNotYetOnCharges(directus, input.orgId, already.map(asLine), charges);
  } else {
    const meta = new Map(charges.map((c) => [String(c.id), c]));
    const stored: StoredAlloc[] = rows.map((r) => {
      const line = asLine(r);
      const c = line.chargeId ? meta.get(line.chargeId) : undefined;
      return { ...line, dueDate: c?.due_date ?? null, requestType: c?.request_type ?? null, createdAt: c?.date_created ?? null };
    });
    let refundCents = input.refundCents;
    if (input.refundedToDateCents != null) {
      const prefix = input.refundRef.slice(0, input.refundRef.lastIndexOf(":") + 1);
      const taken = -rows
        .filter((r) => r.kind === "refund" && !!prefix && String(r.refund_ref ?? "").startsWith(prefix))
        .reduce((s, r) => s + cents(r.amount), 0);
      refundCents = Math.max(0, Math.min(refundCents, input.refundedToDateCents - taken));
    }
    if (input.picks) {
      const picked = reversePicked(refundCents, input.picks, stored);
      if (picked.errors.length) throw new Error(`[allocations] refund ${input.refundRef}: ${picked.errors[0]}`);
      lines = picked.lines;
    } else {
      lines = reverseAllocations(refundCents, stored);
    }
    const back = -lines.reduce((s, l) => s + l.amountCents, 0);
    if (back < refundCents) {
      console.warn(`[allocations] refund ${input.refundRef}: ${refundCents - back} cents more than the allocations held`);
    }
    if ((await writeRows(directus, lines, input)) === "replayed") {
      // Another delivery of this refund wrote its rows a moment ago. Move only
      // the charges that do not show them yet, from a fresh read: a charge it
      // already moved is left alone, and one it has not is written to the same
      // absolute amount it will write. The caller writes no net and no ledger
      // entry; the delivery that wrote the rows does.
      const written = ((await directus.request(
        readItems("payment_allocations" as never, {
          filter: { transaction: { _eq: input.transactionId }, organization: { _eq: input.orgId }, kind: { _eq: "refund" }, refund_ref: { _eq: input.refundRef } },
          fields: ["kind", "amount", "payment_request", "fund", "refund_ref"],
          limit: -1,
        } as any),
      )) ?? []) as StoredRow[];
      const fresh = await readChargesForAllocation(directus, input.orgId, chargeIds);
      const pending = await linesNotYetOnCharges(directus, input.orgId, written.map(asLine), fresh);
      const paidChargeIds = await applyChargeUpdates(directus, pending, fresh);
      return { lines: written.map(asLine), paidChargeIds, concurrent: true };
    }
  }
  const paidChargeIds = await applyChargeUpdates(directus, lines, charges);
  return { lines, paidChargeIds, concurrent: false };
}

/**
 * Of a refund's stored lines, those whose charge has not moved yet. A charge
 * has moved when its `amount_paid` already equals the sum of every allocation
 * on it (the refund rows included); one read, only on a resend.
 */
async function linesNotYetOnCharges(
  directus: Client,
  orgId: string,
  lines: AllocLine[],
  charges: AllocChargeRow[],
): Promise<AllocLine[]> {
  const ids = [...new Set(lines.map((l) => l.chargeId).filter((x): x is string => !!x))];
  if (!ids.length) return [];
  const onCharges = ((await directus.request(
    readItems("payment_allocations" as never, {
      filter: { payment_request: { _in: ids }, organization: { _eq: orgId } },
      fields: ["payment_request", "amount"],
      limit: -1,
    } as any),
  )) ?? []) as Array<{ payment_request?: unknown; amount: unknown }>;
  const sum = new Map<string, number>();
  for (const r of onCharges) {
    const id = idOf(r.payment_request);
    if (id) sum.set(id, (sum.get(id) ?? 0) + cents(r.amount));
  }
  const paid = new Map(charges.map((c) => [String(c.id), cents(c.amount_paid)]));
  const moved = new Set(ids.filter((id) => paid.has(id) && paid.get(id) === Math.max(0, sum.get(id) ?? 0)));
  return lines.filter((l) => l.chargeId && !moved.has(l.chargeId));
}

/**
 * `[{ fund, amount }]` per fund of what went onto charges, for the ledger
 * payload (payment_recorded); the credit is the payload's own `credit`.
 */
export function allocationsByFund(lines: AllocLine[]): Array<{ fund: string; amount: number }> {
  const sum = new Map<string, number>();
  for (const l of lines) if (l.chargeId) sum.set(l.fundId, (sum.get(l.fundId) ?? 0) + l.amountCents);
  return [...sum].map(([fund, c]) => ({ fund, amount: fromCents(c) }));
}

/** Today, or a timestamp's day, as YYYY-MM-DD. */
export const allocationDate = (at?: string | number | Date | null) => {
  const d = at == null ? new Date() : new Date(at);
  return (Number.isFinite(d.getTime()) ? d : new Date()).toISOString().slice(0, 10);
};

/**
 * Whether `payment_transactions` carries the Phase 3 fields (`method`,
 * `reference`, `received_on`, `deposit`, `recorded_by`) and `payment_deposits`
 * exists (env RECEIVABLES_FIELDS=1; off by default, docs/spec-receivables.md
 * §2). Until the operator has run `pnpm create:receivables` the fields do not
 * exist and a write naming them would fail, so the record route keeps the
 * method, reference and day received in `notes` instead and takes no deposit.
 */
export const receivablesFieldsOn = (env: Record<string, string | undefined> = process.env): boolean =>
  String(env.RECEIVABLES_FIELDS ?? "").trim() === "1";

// ── The QuickBooks mirror (docs/spec-quickbooks.md §2, core/server/quickbooks/sync.ts) ──

/** A mirror line, its charge resolved to an id, with its replay key (core/shared/funds/dedupe.ts qboAllocationDedupeKey). */
export interface MirrorAllocLine extends AllocLine {
  dedupeKey: string;
}

/**
 * A mirror booking or reversal as `payment_allocations` rows, in dollars.
 * Every row carries its booking unit and number as `refund_ref`
 * (`<unit>:v<seq>`, qboBookingRef): the sync reads a transaction's units back
 * from its rows, so what is stored is the truth after a crash. With `dedupe`
 * (FUNDS_DEDUPE_KEYS=1) each row also carries its unique replay key.
 */
export function mirrorAllocationRows(
  lines: MirrorAllocLine[],
  ctx: { orgId: string; transactionId: string; memberId: string | null; date: string; unitRef: string },
  dedupe: boolean = fundsDedupeKeysOn(),
) {
  return lines.map((l) => ({
    organization: ctx.orgId,
    transaction: ctx.transactionId,
    payment_request: l.chargeId,
    fund: l.fundId,
    member: ctx.memberId,
    kind: l.kind,
    amount: fromCents(l.amountCents),
    date: ctx.date,
    refund_ref: ctx.unitRef,
    ...(dedupe ? { dedupe_key: l.dedupeKey } : {}),
  }));
}

/**
 * A mirrored charge settled from every allocation on it (`allocatedCents`,
 * bookings less reversals), not moved by a delta: a pass that stopped after
 * writing rows is set right by the next. Null when the row already says so.
 * A canceled charge stays canceled; only what it was paid moves.
 */
export function chargeSettlement(
  c: AllocChargeRow & { amount_remaining?: unknown },
  allocatedCents: number,
  nowIso: string = new Date().toISOString(),
): Record<string, unknown> | null {
  const amountCents = Math.max(0, cents(c.amount));
  const paidCents = Math.min(amountCents, Math.max(0, Math.round(allocatedCents)));
  if (c.status === "canceled") return cents(c.amount_paid) === paidCents ? null : { amount_paid: fromCents(paidCents) };
  const status = requestStatusAfter({ amount: fromCents(amountCents), due_date: c.due_date ?? null }, fromCents(paidCents), nowIso);
  const same =
    cents(c.amount_paid) === paidCents &&
    c.amount_remaining != null &&
    cents(c.amount_remaining) === amountCents - paidCents &&
    c.status === status &&
    (status === "paid") === !!c.paid_at;
  if (same) return null;
  return {
    amount_paid: fromCents(paidCents),
    amount_remaining: fromCents(amountCents - paidCents),
    status,
    paid_at: status === "paid" ? c.paid_at || nowIso : null,
  };
}
