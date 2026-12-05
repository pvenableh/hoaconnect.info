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
import { createItem, createItems, readItems, updateItem } from "@directus/sdk";
import {
  allocatePayment,
  chargeUpdates,
  reverseAllocations,
  type AllocCharge,
  type AllocKind,
  type AllocLine,
  type StoredAlloc,
} from "#core/shared/funds/allocate";
import { cents, fromCents } from "#core/shared/money/charge-corrections";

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
    readItems("payment_requests", {
      filter: { id: { _in: unique }, organization: { _eq: orgId } },
      fields: ALLOC_CHARGE_FIELDS,
      limit: -1,
    } as any),
  )) ?? []) as AllocChargeRow[];
  return rows.filter((r) => unique.includes(String(r.id)));
}

/**
 * The organization's operating fund, created when the org has none yet (one
 * read, plus one read and one create the first time). Allocations need a fund
 * and an organization created after the funds script ran has none until
 * something asks.
 */
export async function allocationOperatingFund(directus: Client, orgId: string): Promise<string> {
  const found = ((await directus.request(
    readItems("finance_funds", {
      filter: { organization: { _eq: orgId }, kind: { _eq: "operating" } },
      fields: ["id"],
      sort: ["date_created"],
      limit: 1,
    } as any),
  )) ?? []) as Array<{ id: string }>;
  if (found[0]?.id) return String(found[0].id);

  const orgs = ((await directus.request(
    readItems("hoa_organizations", {
      filter: { id: { _eq: orgId } },
      fields: ["opening_balance", "opening_balance_date"],
      limit: 1,
    } as any),
  )) ?? []) as Array<{ opening_balance?: unknown; opening_balance_date?: string | null }>;
  const made = (await directus.request(
    createItem("finance_funds", {
      organization: orgId,
      name: "Operating",
      kind: "operating",
      status: "active",
      owner_visible: true,
      opening_balance: fromCents(cents(orgs[0]?.opening_balance)),
      opening_balance_date: orgs[0]?.opening_balance_date ?? null,
    } as any),
  )) as { id: string };
  return String(made.id);
}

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

/** Lines as `payment_allocations` rows, in dollars. */
export function allocationRows(lines: AllocLine[], ctx: AllocContext) {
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
  }));
}

async function writeRows(directus: Client, lines: AllocLine[], ctx: AllocContext) {
  if (!lines.length) return;
  // One request: the rows land together or not at all.
  await directus.request(createItems("payment_allocations", allocationRows(lines, ctx) as any));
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
    await directus.request(
      updateItem("payment_requests", u.id, {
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
 */
export async function allocateTransaction(
  directus: Client,
  input: AllocContext & {
    amountCents: number;
    chargeIds: string[];
    /** The charges, when the caller already read them (ALLOC_CHARGE_FIELDS, through the org filter). */
    charges?: AllocChargeRow[];
  },
): Promise<{ lines: AllocLine[]; creditCents: number; paidChargeIds: string[] }> {
  const [charges, fundId] = await Promise.all([
    input.charges ?? readChargesForAllocation(directus, input.orgId, input.chargeIds),
    allocationOperatingFund(directus, input.orgId),
  ]);
  const { lines, creditCents } = allocatePayment({
    amountCents: input.amountCents,
    charges: charges.map(toAllocCharge),
    operatingFundId: fundId,
  });
  await writeRows(directus, lines, input);
  const paidChargeIds = await applyChargeUpdates(directus, lines, charges);
  return { lines, creditCents, paidChargeIds };
}

interface StoredRow {
  kind: AllocKind;
  amount: unknown;
  payment_request?: unknown;
  fund: unknown;
  refund_ref?: string | null;
}

/**
 * Take a refund back off one transaction's allocations (credit first, then
 * newest due first, Q11), as `refund` rows keyed by `refundRef`. A refund
 * whose rows are already written (a run that stopped before the transaction
 * was updated) reuses them instead of writing a second set. The charges move
 * by the same lines.
 */
export async function reverseTransaction(
  directus: Client,
  input: AllocContext & { refundCents: number; refundRef: string },
): Promise<{ lines: AllocLine[]; paidChargeIds: string[] }> {
  const rows = ((await directus.request(
    readItems("payment_allocations", {
      filter: { transaction: { _eq: input.transactionId }, organization: { _eq: input.orgId } },
      fields: ["kind", "amount", "payment_request", "fund", "refund_ref"],
      limit: -1,
    } as any),
  )) ?? []) as StoredRow[];
  if (!rows.length) {
    console.warn(`[allocations] transaction ${input.transactionId} has no allocations; refund reverses no charge`);
    return { lines: [], paidChargeIds: [] };
  }

  const asLine = (r: StoredRow): AllocLine => ({
    kind: r.kind,
    chargeId: idOf(r.payment_request),
    fundId: String(idOf(r.fund)),
    amountCents: cents(r.amount),
  });
  const chargeIds = [...new Set(rows.map((r) => idOf(r.payment_request)).filter((x): x is string => !!x))];
  const charges = await readChargesForAllocation(directus, input.orgId, chargeIds);

  const already = rows.filter((r) => r.kind === "refund" && r.refund_ref === input.refundRef);
  let lines: AllocLine[];
  if (already.length) {
    lines = already.map(asLine);
  } else {
    const meta = new Map(charges.map((c) => [String(c.id), c]));
    const stored: StoredAlloc[] = rows.map((r) => {
      const line = asLine(r);
      const c = line.chargeId ? meta.get(line.chargeId) : undefined;
      return { ...line, dueDate: c?.due_date ?? null, requestType: c?.request_type ?? null, createdAt: c?.date_created ?? null };
    });
    lines = reverseAllocations(input.refundCents, stored);
    const back = -lines.reduce((s, l) => s + l.amountCents, 0);
    if (back < input.refundCents) {
      console.warn(`[allocations] refund ${input.refundRef}: ${input.refundCents - back} cents more than the allocations held`);
    }
    await writeRows(directus, lines, input);
  }
  const paidChargeIds = await applyChargeUpdates(directus, lines, charges);
  return { lines, paidChargeIds };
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
