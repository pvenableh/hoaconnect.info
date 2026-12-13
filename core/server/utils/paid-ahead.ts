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
import { batchTotal, broughtForwardPhrase, openingBatchOf, paidAheadBatchOf, paidAheadPhrase, type PaidAheadBatch } from "#core/shared/money/paid-ahead";
import { operatingFundOf } from "#core/shared/funds/balances";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { ADJUSTMENT_FIELDS, OPENING_FUND_FIELDS } from "./opening";
import { orgName } from "./org-name";
import { notifyChargesPosted } from "./payment-notify";

const { createItems, readItems, updateItem } = directusSdk;
const rows = async (collection: string, query: Record<string, unknown>): Promise<any[]> =>
  ((await getTypedDirectus().request((readItems as any)(collection, query))) ?? []) as any[];
/** One request for many rows, each with its own values. */
const updateItemsBatch = (collection: string, items: Array<Record<string, unknown>>) =>
  getTypedDirectus().request((directusSdk as any).updateItemsBatch(collection, items));

export interface BatchPostResult {
  posted: number;
  transactionIds: string[];
  chargeIds: string[];
}

/**
 * Post every proposed line of an approved opening batch (PB.A's paid-ahead
 * credits, PB.7's brought-forward balances): each line as 4.11 posts one
 * `owner` adjustment (`broughtForwardCharges`). Safe to call again: a line
 * already posted is left, a charge is found by its dedupe key, a transaction
 * by its intent id and an allocation by its transaction.
 */
export async function postOpeningBatch(orgId: string, approvalId: string, actor: LedgerActor, now = new Date().toISOString()): Promise<BatchPostResult> {
  const read = await readItemsBatch({
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "timezone", "books_start_date"], limit: 1 },
    lines: { collection: "opening_adjustments", filter: { organization: { _eq: orgId }, approval: { _eq: approvalId } }, fields: [...ADJUSTMENT_FIELDS], limit: -1 },
    funds: { collection: "finance_funds", filter: { organization: { _eq: orgId } }, fields: [...OPENING_FUND_FIELDS], limit: -1 },
  });
  const org = read.org?.[0] as { id: string; timezone?: string | null; books_start_date?: string | null } | undefined;
  const lines: AdjustmentRecord[] = (read.lines ?? []).map((r: any) => adjustmentOf(r)).filter((a: AdjustmentRecord) => a.status === "proposed" && a.kind === "owner");
  if (!org?.books_start_date || !lines.length) return { posted: 0, transactionIds: [], chargeIds: [] };
  const postedDay = localIsoDate(orgTimeZone(org), new Date(now));
  const operating = operatingFundOf(read.funds ?? []) ?? "";
  const plans = lines.map((a) => ({ a, plan: broughtForwardCharges(a, { orgId, postedDay, operatingFundId: operating }) }));
  const credits = plans.filter((p) => p.plan.credit);
  const intents = credits.map((p) => p.plan.credit!.transaction.stripe_payment_intent_id);
  const keys = plans.flatMap((p) => p.plan.charges.map((c) => c.dedupe_key));

  // What a retry already wrote: the charges by their keys, the credits by their intent ids.
  const [haveCharges, have] = await Promise.all([
    keys.length ? rows("payment_requests", { filter: { organization: { _eq: orgId }, dedupe_key: { _in: keys } }, fields: ["id", "dedupe_key"], limit: -1 }) : Promise.resolve([]),
    intents.length
      ? rows("payment_transactions", { filter: { organization: { _eq: orgId }, stripe_payment_intent_id: { _in: intents } }, fields: ["id", "stripe_payment_intent_id"], limit: -1 })
      : Promise.resolve([]),
  ]);
  const chargeByKey = new Map(haveCharges.map((c) => [String(c.dedupe_key), String(c.id)]));
  const chargesToMake = plans.flatMap((p) => p.plan.charges).filter((c) => !chargeByKey.has(c.dedupe_key));
  const madeCharges = chargesToMake.length ? (((await getTypedDirectus().request(createItems("payment_requests" as any, chargesToMake as any))) ?? []) as any[]) : [];
  madeCharges.forEach((c, i) => {
    if (c?.id) chargeByKey.set(String(c.dedupe_key ?? chargesToMake[i]!.dedupe_key), String(c.id));
  });

  const txByIntent = new Map(have.map((t) => [String(t.stripe_payment_intent_id), String(t.id)]));
  const toMake = credits.filter((p) => !txByIntent.has(p.plan.credit!.transaction.stripe_payment_intent_id));
  if (toMake.length) {
    const made = ((await getTypedDirectus().request(
      createItems("payment_transactions" as any, toMake.map((p) => ({ ...p.plan.credit!.transaction, recorded_by: p.a.requestedBy })) as any)
    )) ?? []) as any[];
    for (const t of made) if (t?.id && t.stripe_payment_intent_id) txByIntent.set(String(t.stripe_payment_intent_id), String(t.id));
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
  const allocations = credits
    .map((p) => ({ p, tx: txByIntent.get(p.plan.credit!.transaction.stripe_payment_intent_id) }))
    .filter((x) => x.tx && !allocated.has(x.tx))
    .map((x) => ({ ...x.p.plan.credit!.allocation, transaction: x.tx }));
  if (allocations.length) await getTypedDirectus().request(createItems("payment_allocations" as any, allocations as any));

  const outcome = plans.map((p) => {
    const transactionId = p.plan.credit ? (txByIntent.get(p.plan.credit.transaction.stripe_payment_intent_id) ?? null) : null;
    const chargeIds = p.plan.charges.map((c) => chargeByKey.get(c.dedupe_key)).filter((x): x is string => !!x);
    const done = p.plan.credit ? !!transactionId : chargeIds.length === p.plan.charges.length && chargeIds.length > 0;
    return { ...p, transactionId, chargeIds, done };
  });
  const done = outcome.filter((o) => o.done);
  if (done.length) {
    await updateItemsBatch(
      "opening_adjustments",
      done.map((o) => ({
        id: o.a.id,
        status: "posted",
        posted_at: now,
        posted_rows: { ...(o.chargeIds.length ? { chargeIds: o.chargeIds } : {}), ...(o.transactionId ? { transactionId: o.transactionId } : {}) },
      }))
    );
    const credit = done.filter((o) => o.a.amountCents < 0);
    const owed = done.filter((o) => o.a.amountCents >= 0);
    const name = await orgName(orgId);
    const ledger = (list: typeof done, summary: string, amount: number) =>
      writeAuditEntry(
        buildOpeningAdjustedEntry({ organizationId: orgId, organizationName: name, adjustmentId: list[0]!.a.id, kind: "owner", summary, amount, actor, occurredAt: now })
      ).catch((e) => console.error("[opening-batch] ledger write failed:", e));
    if (credit.length) {
      const cents = credit.reduce((s, o) => s - o.a.amountCents, 0);
      await ledger(credit, `${paidAheadPhrase(credit.length, cents, org.books_start_date)}: posted as credits. The billing worker applies them to each home's first bills.`, -cents / 100);
    }
    if (owed.length) {
      const cents = owed.reduce((s, o) => s + o.a.amountCents + o.a.feesCents, 0);
      await ledger(owed, `${broughtForwardPhrase(owed.length, cents, org.books_start_date)}: posted as balances brought forward, due ${postedDay}.`, cents / 100);
    }
  }
  // Owners hear of a balance brought forward as of any new charge (4.11's notice).
  if (madeCharges.length) await notifyChargesPosted(getTypedDirectus() as never, { organizationId: orgId, charges: madeCharges as never });
  return {
    posted: done.length,
    transactionIds: done.map((o) => o.transactionId).filter((x): x is string => !!x),
    chargeIds: done.flatMap((o) => o.chargeIds),
  };
}

/** PB.A's name for it. */
export const postPaidAheadBatch = postOpeningBatch;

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

export { openingBatchOf, paidAheadBatchOf };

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
