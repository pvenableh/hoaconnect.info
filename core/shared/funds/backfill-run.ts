/**
 * The reads and the write of one transaction's backfill (backfill.ts plans
 * it). Shared by the server (core/server/utils/allocations.ts
 * backfillTransaction, reached from completeBooking) and the one-time script
 * (scripts/backfill-payment-allocations.ts), so both write the same rows.
 * Relative imports only: the script runs outside Nuxt.
 *
 * Every read goes through the organization filter.
 */
import { createItems, readItems } from "@directus/sdk";
import { cents, fromCents } from "../money/charge-corrections";
import { allocationDedupeKey, fundsDedupeKeysOn, isRecordNotUnique } from "./dedupe";
import type { AllocLine, ApplyOrder } from "./allocate";
import { backfillDate, capacityOf, chargeIdsOf, planBackfill, type BackfillPlan, type BackfillTx } from "./backfill";
import { UNIDENTIFIED_MARK } from "../money/unidentified";

type Client = { request: (cmd: any) => Promise<any> };

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

export type BackfillOutcome = "written" | "replayed" | "already" | "none" | "dry";

export interface BackfillResult {
  outcome: BackfillOutcome;
  plan: BackfillPlan | null;
}

const isMarkedUnidentified = (raw: unknown): boolean => {
  if (typeof raw === "string") return raw.includes(`"${UNIDENTIFIED_MARK}"`);
  return !!raw && typeof raw === "object" && !!(raw as Record<string, unknown>)[UNIDENTIFIED_MARK];
};

/**
 * Backfill one transaction. Skips one that already has `payment`/`credit`
 * rows (`already`; pass `knownUnbooked` when the caller has just checked). In
 * a dry run nothing is written and `claimed` carries the capacity earlier
 * transactions of the run would have taken; in a real run the rows written
 * are read back for the next transaction instead.
 */
export async function backfillOne(
  directus: Client,
  tx: BackfillTx,
  opts: { operatingFundId: string; order: ApplyOrder; claimed?: Map<string, number>; dryRun?: boolean; knownUnbooked?: boolean },
): Promise<BackfillResult> {
  const orgId = String(idOf(tx.organization) ?? "");
  if (!orgId) return { outcome: "none", plan: null };
  // Money nobody has named yet (4.8) holds nothing until it is assigned.
  if (isMarkedUnidentified(tx.metadata)) return { outcome: "none", plan: null };
  if (!opts.knownUnbooked) {
    const has = ((await directus.request(
      readItems("payment_allocations" as never, {
        filter: { transaction: { _eq: String(tx.id) }, organization: { _eq: orgId }, kind: { _in: ["payment", "credit"] } },
        fields: ["id"],
        limit: 1,
      } as any),
    )) ?? []) as unknown[];
    if (has.length) return { outcome: "already", plan: null };
  }

  const ids = chargeIdsOf(tx);
  const [charges, onCharges] = ids.length
    ? await Promise.all([
        directus.request(
          readItems("payment_requests" as never, {
            filter: { id: { _in: ids }, organization: { _eq: orgId } },
            fields: ["id", "status", "amount", "amount_paid", "due_date", "date_created", "request_type", "fund"],
            limit: -1,
          } as any),
        ) as Promise<any[]>,
        directus.request(
          readItems("payment_allocations" as never, {
            filter: { payment_request: { _in: ids }, organization: { _eq: orgId } },
            fields: ["payment_request", "amount"],
            limit: -1,
          } as any),
        ) as Promise<any[]>,
      ])
    : [[], []];

  const allocated = new Map<string, number>();
  for (const r of onCharges ?? []) {
    const id = idOf(r.payment_request);
    if (id) allocated.set(id, (allocated.get(id) ?? 0) + cents(r.amount));
  }
  if (opts.dryRun) for (const [id, c] of opts.claimed ?? []) allocated.set(id, (allocated.get(id) ?? 0) + c);

  const plan = planBackfill({
    tx,
    charges: (charges ?? [])
      .filter((c) => ids.includes(String(c.id)))
      .map((c) => ({
        id: String(c.id),
        fundId: idOf(c.fund),
        remainingCents: capacityOf(c, allocated),
        dueDate: c.due_date ?? null,
        requestType: c.request_type ?? null,
        createdAt: c.date_created ?? null,
      })),
    order: opts.order,
    operatingFundId: opts.operatingFundId,
  });
  if (opts.dryRun && opts.claimed) {
    for (const l of plan.lines) if (l.chargeId) opts.claimed.set(l.chargeId, (opts.claimed.get(l.chargeId) ?? 0) + l.amountCents);
  }
  if (opts.dryRun) return { outcome: "dry", plan };
  if (!plan.lines.length) return { outcome: "none", plan };

  const ctx = { orgId, transactionId: String(tx.id), memberId: idOf(tx.member), date: backfillDate(tx) };
  const dedupe = fundsDedupeKeysOn();
  const row = (l: AllocLine, refundRef: string | null) => ({
    organization: orgId,
    transaction: ctx.transactionId,
    payment_request: l.chargeId,
    fund: l.fundId,
    member: ctx.memberId,
    kind: l.kind,
    amount: fromCents(l.amountCents),
    date: ctx.date,
    refund_ref: refundRef,
    ...(dedupe ? { dedupe_key: allocationDedupeKey(l, { transactionId: ctx.transactionId, refundRef }) } : {}),
  });
  // One request: the payment's rows and its reversal land together or not at all.
  const rows = [...plan.lines.map((l) => row(l, null)), ...plan.refundLines.map((l) => row(l, plan.refundRef))];
  try {
    await directus.request(createItems("payment_allocations" as never, rows as any));
    return { outcome: "written", plan };
  } catch (e) {
    if (!isRecordNotUnique(e)) throw e;
    return { outcome: "replayed", plan };
  }
}
