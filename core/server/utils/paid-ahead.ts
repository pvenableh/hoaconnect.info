/**
 * Paid ahead before the start (package PB.A, docs/plan-past-books-worksheet.md
 * §2.4a): posting an approved batch, and the batch's subject for the approvals
 * queue and its notices. The lines are 4.11's `owner` opening adjustments with
 * a negative amount; each posts as 4.11's credit (opening.ts
 * `broughtForwardCharges`: one `credit_memo` transaction `opening_<id>` and
 * one `credit` allocation held in Operating). The billing worker applies the
 * credit to the home's first live charges in the community's apply order.
 *
 * One batch, few requests: one read, one read of what a retry already wrote,
 * one create for the transactions, one for the allocations, one batch update
 * for the lines, one audit line. A retry (the daily settle) writes nothing
 * twice: the transactions are found by their unique intent id and the
 * allocations by their transaction.
 */
import * as directusSdk from "@directus/sdk";
import type { LedgerActor } from "#core/shared/ledger/entry";
import { buildOpeningAdjustedEntry } from "#core/shared/ledger/entries";
import { adjustmentOf, broughtForwardCharges, type AdjustmentRecord } from "#core/shared/money/opening";
import { batchTotal, paidAheadBatchOf, paidAheadPhrase, type PaidAheadBatch } from "#core/shared/money/paid-ahead";
import { operatingFundOf } from "#core/shared/funds/balances";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { ADJUSTMENT_FIELDS, OPENING_FUND_FIELDS } from "./opening";
import { orgName } from "./org-name";

const { createItems, readItems, updateItem } = directusSdk;
const rows = async (collection: string, query: Record<string, unknown>): Promise<any[]> =>
  ((await getTypedDirectus().request((readItems as any)(collection, query))) ?? []) as any[];
/** One request for many rows, each with its own values. */
const updateItemsBatch = (collection: string, items: Array<Record<string, unknown>>) =>
  getTypedDirectus().request((directusSdk as any).updateItemsBatch(collection, items));

export interface BatchPostResult {
  posted: number;
  transactionIds: string[];
}

/**
 * Post every proposed line of an approved paid-ahead batch. Safe to call
 * again: a line already posted is left, a transaction or allocation already
 * written is found, not made twice.
 */
export async function postPaidAheadBatch(orgId: string, approvalId: string, actor: LedgerActor, now = new Date().toISOString()): Promise<BatchPostResult> {
  const read = await readItemsBatch({
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "timezone", "books_start_date"], limit: 1 },
    lines: { collection: "opening_adjustments", filter: { organization: { _eq: orgId }, approval: { _eq: approvalId } }, fields: [...ADJUSTMENT_FIELDS], limit: -1 },
    funds: { collection: "finance_funds", filter: { organization: { _eq: orgId } }, fields: [...OPENING_FUND_FIELDS], limit: -1 },
  });
  const org = read.org?.[0] as { id: string; timezone?: string | null; books_start_date?: string | null } | undefined;
  const lines: AdjustmentRecord[] = (read.lines ?? []).map((r: any) => adjustmentOf(r)).filter((a: AdjustmentRecord) => a.status === "proposed");
  if (!org?.books_start_date || !lines.length) return { posted: 0, transactionIds: [] };
  const postedDay = localIsoDate(orgTimeZone(org), new Date(now));
  const operating = operatingFundOf(read.funds ?? []) ?? "";
  const plans = lines.map((a) => ({ a, plan: broughtForwardCharges(a, { orgId, postedDay, operatingFundId: operating }) })).filter((p) => p.plan.credit);
  const intents = plans.map((p) => p.plan.credit!.transaction.stripe_payment_intent_id);

  const have = intents.length
    ? await rows("payment_transactions", { filter: { organization: { _eq: orgId }, stripe_payment_intent_id: { _in: intents } }, fields: ["id", "stripe_payment_intent_id"], limit: -1 })
    : [];
  const txByIntent = new Map(have.map((t) => [String(t.stripe_payment_intent_id), String(t.id)]));
  const toMake = plans.filter((p) => !txByIntent.has(p.plan.credit!.transaction.stripe_payment_intent_id));
  if (toMake.length) {
    const made = ((await getTypedDirectus().request(
      createItems("payment_transactions" as any, toMake.map((p) => ({ ...p.plan.credit!.transaction, recorded_by: p.a.requestedBy })) as any)
    )) ?? []) as any[];
    for (const t of made) if (t?.id) txByIntent.set(String(t.stripe_payment_intent_id), String(t.id));
    // An answer without the intent id (a trimmed response) is matched by order.
    made.forEach((t, i) => {
      const intent = toMake[i]!.plan.credit!.transaction.stripe_payment_intent_id;
      if (t?.id && !txByIntent.has(intent)) txByIntent.set(intent, String(t.id));
    });
  }

  const txIds = [...txByIntent.values()];
  const allocated = txIds.length
    ? new Set((await rows("payment_allocations", { filter: { organization: { _eq: orgId }, transaction: { _in: txIds } }, fields: ["transaction"], limit: -1 })).map((r) => String(r.transaction?.id ?? r.transaction)))
    : new Set<string>();
  const allocations = plans
    .map((p) => ({ p, tx: txByIntent.get(p.plan.credit!.transaction.stripe_payment_intent_id) }))
    .filter((x) => x.tx && !allocated.has(x.tx))
    .map((x) => ({ ...x.p.plan.credit!.allocation, transaction: x.tx }));
  if (allocations.length) await getTypedDirectus().request(createItems("payment_allocations" as any, allocations as any));

  const done = plans.filter((p) => txByIntent.has(p.plan.credit!.transaction.stripe_payment_intent_id));
  if (done.length) {
    await updateItemsBatch(
      "opening_adjustments",
      done.map((p) => ({ id: p.a.id, status: "posted", posted_at: now, posted_rows: { transactionId: txByIntent.get(p.plan.credit!.transaction.stripe_payment_intent_id) } }))
    );
    const cents = done.reduce((s, p) => s - p.a.amountCents, 0);
    await writeAuditEntry(
      buildOpeningAdjustedEntry({
        organizationId: orgId,
        organizationName: await orgName(orgId),
        adjustmentId: done[0]!.a.id,
        kind: "owner",
        summary: `${paidAheadPhrase(done.length, cents, org.books_start_date)}: posted as credits. The billing worker applies them to each home's first bills.`,
        amount: -cents / 100,
        actor,
        occurredAt: now,
      })
    ).catch((e) => console.error("[paid-ahead] ledger write failed:", e));
  }
  return { posted: done.length, transactionIds: done.map((p) => txByIntent.get(p.plan.credit!.transaction.stripe_payment_intent_id)!) };
}

/** Rejected or withdrawn: every proposed line of the batch closes the same way. */
export async function closePaidAheadBatch(orgId: string, approvalId: string, status: "rejected" | "withdrawn"): Promise<number> {
  const open = await rows("opening_adjustments", {
    filter: { organization: { _eq: orgId }, approval: { _eq: approvalId }, status: { _eq: "proposed" } },
    fields: ["id"],
    limit: -1,
  });
  if (open.length) await updateItemsBatch("opening_adjustments", open.map((r) => ({ id: String(r.id), status })));
  return open.length;
}

/** The batch's subject: the phrase, the total, and whether its lines still wait. */
export function paidAheadSubject(batch: PaidAheadBatch, startDate: string | null): { phrase: string; amount: number; count: number } {
  return { phrase: paidAheadPhrase(batch.items.length, batchTotal(batch), startDate), amount: -batchTotal(batch) / 100, count: batch.items.length };
}

/** Turn a waiting batch's notice hold on or off. */
export async function setPaidAheadHold(approvalId: string, batch: PaidAheadBatch, hold: boolean): Promise<void> {
  await getTypedDirectus().request(updateItem("money_approvals" as any, approvalId, { lines: { ...batch, hold } } as any));
}

export { paidAheadBatchOf };

/** The reads a paid-ahead route adds to `readOpening`'s batch: the homes and who owns them. */
export function paidAheadSpecs(orgId: string): Record<string, any> {
  return {
    homeLinks: {
      collection: "hoa_member_units",
      filter: { unit_id: { organization: { _eq: orgId } } },
      fields: ["member_id", "unit_id", "member_type", "start_date", "end_date", "ownership_percentage", "is_primary_unit", "status"],
      limit: -1,
    },
    homeUnits: { collection: "hoa_units", filter: { organization: { _eq: orgId } }, fields: ["id", "unit_number"], limit: -1 },
  };
}

/** The units a waiting paid-ahead line already names (a second list for the same home is refused). */
export function waitingPaidAheadUnits(adjustments: readonly AdjustmentRecord[], approvals: ReadonlyMap<string, { lines?: unknown }>): Set<string> {
  const out = new Set<string>();
  for (const a of adjustments) {
    if (a.status !== "proposed" || !a.unitId || !a.approvalId) continue;
    if (paidAheadBatchOf(approvals.get(a.approvalId)?.lines)) out.add(a.unitId);
  }
  return out;
}
