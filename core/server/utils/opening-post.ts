/**
 * Posting an approved opening adjustment (package 4.11,
 * docs/spec-payments-desk.md §21.4, §21.5). Called by `settleApproval` when an
 * `opening` approval is decided, and by the daily settle, which finds approved
 * ones not yet posted.
 *
 *   fund       mark it posted, then **set** the fund's `opening_balance` to
 *              `fundOpeningNow` (a set, never an add: a retry cannot add twice,
 *              and the settle re-sets it if the second write failed)
 *   statement  mark it posted; the line is derived
 *   owner      write its `balance_forward` charges (dedupe keys) or its credit
 *              memo (`opening_<id>`, unique), then mark it posted with the ids
 *
 * Nothing dated on or after the start is read for writing, let alone changed.
 * Rejected: the adjustment becomes `rejected`. One audit line either way.
 */
import { createItems, readItems, updateItem } from "@directus/sdk";
import type { LedgerActor } from "#core/shared/ledger/entry";
import { buildOpeningAdjustedEntry } from "#core/shared/ledger/entries";
import { adjustmentOf, broughtForwardCharges, fundOpeningNow, openingOf, openingPhraseOf, underReview, usd, type AdjustmentRecord } from "#core/shared/money/opening";
import { operatingFundOf } from "#core/shared/funds/balances";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import type { Seat } from "#core/shared/money/approval-rule";
import { ADJUSTMENT_FIELDS, OPENING_FIELDS, OPENING_FUND_FIELDS, householdName } from "./opening";
import { notifyChargesPosted } from "./payment-notify";
import { orgName } from "./org-name";
import type { ApprovalRow, ApprovalView, DecisionRow, SettleResult } from "./money-approvals";
import { closePaidAheadBatch, openingBatchOf, postOpeningBatch } from "./paid-ahead";
import { batchHomes, batchTotal } from "#core/shared/money/paid-ahead";
import { retireApprovalNotices } from "./money-approvals";

const rows = async (collection: string, query: Record<string, unknown>): Promise<any[]> =>
  ((await getTypedDirectus().request((readItems as any)(collection, query))) ?? []) as any[];

interface PostContext {
  org: { id: string; timezone?: string | null; books_start_date?: string | null } | null;
  adjustment: AdjustmentRecord | null;
  adjustments: AdjustmentRecord[];
  opening: ReturnType<typeof openingOf>;
  funds: any[];
  members: any[];
}

async function readPost(orgId: string, adjustmentId: string): Promise<PostContext> {
  const org = { organization: { _eq: orgId } };
  const read = await readItemsBatch({
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "timezone", "books_start_date"], limit: 1 },
    opening: { collection: "books_openings", filter: org, fields: [...OPENING_FIELDS], limit: 1 },
    adjustments: { collection: "opening_adjustments", filter: org, fields: [...ADJUSTMENT_FIELDS], limit: -1 },
    funds: { collection: "finance_funds", filter: org, fields: [...OPENING_FUND_FIELDS], limit: -1 },
    members: { collection: "hoa_members", filter: org, fields: ["id", "first_name", "last_name", "email"], limit: -1 },
  });
  const orgRow = (read.org?.[0] ?? null) as PostContext["org"];
  const adjustments = (read.adjustments ?? []).map((r: any) => adjustmentOf(r));
  return {
    org: orgRow,
    adjustment: adjustments.find((a) => a.id === adjustmentId) ?? null,
    adjustments,
    opening: openingOf(read.opening?.[0] ?? null, orgRow?.books_start_date ?? null),
    funds: read.funds ?? [],
    members: read.members ?? [],
  };
}

export interface PostResult {
  posted: boolean;
  /** The fund's opening after posting, in cents (fund adjustments). */
  fundOpeningCents?: number;
  chargeIds?: string[];
  transactionId?: string | null;
}

/**
 * Post one approved adjustment. Safe to call again: a posted fund adjustment
 * re-sets its fund's opening, an owner one finds its rows by their keys.
 */
export async function postOpeningAdjustment(orgId: string, adjustmentId: string, actor: LedgerActor, now = new Date().toISOString()): Promise<PostResult> {
  const d = getTypedDirectus();
  const ctx = await readPost(orgId, adjustmentId);
  const adj = ctx.adjustment;
  if (!adj || !ctx.opening || !ctx.org?.books_start_date) return { posted: false };
  if (adj.status !== "proposed" && adj.status !== "posted") return { posted: false };
  const already = adj.status === "posted";
  const postedDay = localIsoDate(orgTimeZone(ctx.org), new Date(now));

  const result: PostResult = { posted: true };
  if (adj.kind === "owner" && !already) {
    const operating = operatingFundOf(ctx.funds) ?? "";
    const plan = broughtForwardCharges(adj, { orgId, postedDay, operatingFundId: operating });
    const keys = plan.charges.map((c) => c.dedupe_key);
    const intent = plan.credit?.transaction.stripe_payment_intent_id ?? null;
    const [existingCharges, existingTx] = await Promise.all([
      keys.length ? rows("payment_requests", { filter: { organization: { _eq: orgId }, dedupe_key: { _in: keys } }, fields: ["id", "dedupe_key"], limit: -1 }) : Promise.resolve([]),
      intent ? rows("payment_transactions", { filter: { organization: { _eq: orgId }, stripe_payment_intent_id: { _eq: intent } }, fields: ["id"], limit: 1 }) : Promise.resolve([]),
    ]);
    const have = new Set(existingCharges.map((c) => c.dedupe_key));
    const toMake = plan.charges.filter((c) => !have.has(c.dedupe_key));
    const made = toMake.length ? (((await d.request(createItems("payment_requests" as any, toMake as any))) ?? []) as any[]) : [];
    const chargeIds = [...existingCharges.map((c) => String(c.id)), ...made.map((c) => String(c.id))];
    let transactionId: string | null = existingTx[0]?.id ? String(existingTx[0].id) : null;
    if (plan.credit && !transactionId) {
      const [tx] = ((await d.request(createItems("payment_transactions" as any, [{ ...plan.credit.transaction, recorded_by: adj.requestedBy }] as any))) ?? []) as any[];
      transactionId = tx?.id ? String(tx.id) : null;
      if (transactionId) await d.request(createItems("payment_allocations" as any, [{ ...plan.credit.allocation, transaction: transactionId }] as any));
    }
    await d.request(
      updateItem("opening_adjustments" as any, adj.id, {
        status: "posted",
        posted_at: now,
        posted_rows: { ...(chargeIds.length ? { chargeIds } : {}), ...(transactionId ? { transactionId } : {}) },
      } as any)
    );
    result.chargeIds = chargeIds;
    result.transactionId = transactionId;
    if (made.length) await notifyChargesPosted(d as never, { organizationId: orgId, charges: made as never });
  } else if (!already) {
    await d.request(updateItem("opening_adjustments" as any, adj.id, { status: "posted", posted_at: now } as any));
  }

  if (adj.kind === "fund" && adj.fundId) {
    const after = ctx.adjustments.map((a) => (a.id === adj.id ? { ...a, status: "posted" as const, postedAt: a.postedAt ?? now } : a));
    const cents = fundOpeningNow(adj.fundId, ctx.opening, after);
    await d.request(updateItem("finance_funds" as any, adj.fundId, { opening_balance: cents / 100, opening_balance_date: ctx.org.books_start_date } as any));
    result.fundOpeningCents = cents;
  }

  if (!already) {
    const after = ctx.adjustments.map((a) => (a.id === adj.id ? { ...a, status: "posted" as const } : a));
    const fundName = ctx.funds.find((f) => String(f.id) === adj.fundId)?.name ?? null;
    const phrase = openingPhraseOf(adj, { fund: fundName, household: householdName(ctx.members, adj.memberId) });
    await writeAuditEntry(
      buildOpeningAdjustedEntry({
        organizationId: orgId,
        organizationName: await orgName(orgId),
        adjustmentId: adj.id,
        kind: adj.kind,
        summary: `${phrase}: posted, dated ${ctx.org.books_start_date}. Under review now ${usd(underReview(ctx.opening, after))}.`,
        amount: adj.amountCents / 100,
        actor,
        occurredAt: now,
      })
    ).catch((e) => console.error("[opening-post] ledger write failed:", e));
  }
  return result;
}

/**
 * An `opening` approval the rule decided: approved posts the adjustment,
 * rejected marks it rejected. An adjustment already withdrawn or posted closes
 * the approval as superseded.
 */
export async function settleOpening(input: {
  orgId: string;
  approval: ApprovalRow;
  view: ApprovalView;
  decisions: readonly DecisionRow[];
  seats: readonly Seat[];
  actor: LedgerActor;
  now: string;
  origin?: string | null;
}): Promise<SettleResult> {
  const { orgId, approval, view, now } = input;
  const d = getTypedDirectus();
  const adjId = approval.opening_adjustment;
  const [row] = adjId ? await rows("opening_adjustments", { filter: { id: { _eq: adjId }, organization: { _eq: orgId } }, fields: ["id", "status", "requested_by"], limit: 1 }) : [];
  if (!row || row.status !== "proposed") {
    await d.request(updateItem("money_approvals" as any, approval.id, { state: "superseded", decided_at: now } as any));
    await retireApprovalNotices(approval.id, approval.requested_by);
    return { state: "superseded", ledger: null };
  }
  const approved = view.state === "approved";
  await d.request(updateItem("money_approvals" as any, approval.id, { state: view.state, mode: view.mode, needed: view.needed, decided_at: now } as any));
  // A batch (PB.A's paid-ahead credits, PB.7's brought-forward balances): every line posts, or every line is rejected, together.
  const batch = openingBatchOf(approval.lines);
  if (batch) {
    if (approved) await postOpeningBatch(orgId, approval.id, input.actor, now);
    else await closePaidAheadBatch(orgId, approval.id, "rejected");
  } else if (approved) await postOpeningAdjustment(orgId, String(row.id), input.actor, now);
  else await d.request(updateItem("opening_adjustments" as any, row.id, { status: "rejected" } as any));

  if (approval.requested_by && batch) {
    const homes = batchHomes(batch);
    const words = `${homes} ${homes === 1 ? "home" : "homes"}, ${usd(batchTotal(batch))}`;
    const credits = batch.batch === "paid_ahead";
    const what = credits ? "paid-ahead credits" : "balances brought forward";
    await notifyUsers({
      organizationId: orgId,
      recipientUserIds: [approval.requested_by],
      category: "payment",
      subject: `${credits ? "Paid-ahead credits" : "Balances brought forward"} ${approved ? "approved" : "rejected"}`,
      message: approved
        ? credits
          ? `The board approved the ${what} you asked for (${words}). They are posted; the next billing run applies them to each home's first bills.`
          : `The board approved the ${what} you asked for (${words}). They are posted as charges, and each owner was told.`
        : `The board rejected the ${what} you asked for (${words}). Nothing was posted.`,
      collection: "money_approvals",
      item: approval.id,
      path: "/admin/payments/opening",
      origin: input.origin ?? null,
      excludeUserId: input.actor.userId,
    }).catch((e: unknown) => console.error("[opening-post] outcome notice failed:", e));
  } else if (approval.requested_by) {
    await notifyUsers({
      organizationId: orgId,
      recipientUserIds: [approval.requested_by],
      category: "payment",
      subject: approved ? "Opening adjustment approved" : "Opening adjustment rejected",
      message: approved ? "The board approved the opening adjustment you asked for. It is posted, dated the start date." : "The board rejected the opening adjustment you asked for. Nothing was posted.",
      collection: "opening_adjustments",
      item: String(row.id),
      path: "/admin/payments/opening",
      origin: input.origin ?? null,
      excludeUserId: input.actor.userId,
    }).catch((e: unknown) => console.error("[opening-post] outcome notice failed:", e));
  }
  return { state: view.state, ledger: null };
}

/**
 * The daily settle's sweep: approved `opening` approvals whose adjustment is
 * still `proposed` (the post failed after the decision), and posted fund
 * adjustments, whose fund opening is set again.
 */
export async function postApprovedOpenings(actor: LedgerActor): Promise<{ posted: number }> {
  const approvals = await rows("money_approvals", {
    filter: { kind: { _eq: "opening" }, state: { _eq: "approved" } },
    fields: ["id", "organization", "opening_adjustment", "lines"],
    limit: -1,
  });
  let posted = 0;
  // A batch posts as one (PB.A, PB.7); its lines still proposed mean the post failed after the decision.
  const batches = approvals.filter((a) => openingBatchOf(a.lines));
  if (batches.length) {
    const waiting = await rows("opening_adjustments", { filter: { approval: { _in: batches.map((a) => a.id) }, status: { _eq: "proposed" } }, fields: ["approval"], limit: -1 });
    const open = new Set(waiting.map((w) => String(w.approval?.id ?? w.approval)));
    for (const a of batches.filter((b) => open.has(String(b.id)))) {
      const orgId = typeof a.organization === "object" ? a.organization?.id : a.organization;
      try {
        posted += (await postOpeningBatch(String(orgId), String(a.id), actor)).posted;
      } catch (e) {
        console.error(`[opening-post] batch settle failed for ${a.id}:`, e);
      }
    }
  }
  const ids = approvals
    .filter((a) => !openingBatchOf(a.lines))
    .map((a) => (typeof a.opening_adjustment === "object" ? a.opening_adjustment?.id : a.opening_adjustment))
    .filter(Boolean);
  if (!ids.length) return { posted };
  const adjustments = await rows("opening_adjustments", { filter: { id: { _in: ids }, status: { _in: ["proposed", "posted"] } }, fields: ["id", "organization", "status", "kind"], limit: -1 });
  for (const a of adjustments) {
    if (a.status === "posted" && a.kind !== "fund") continue;
    const orgId = typeof a.organization === "object" ? a.organization?.id : a.organization;
    try {
      const r = await postOpeningAdjustment(String(orgId), String(a.id), actor);
      if (r.posted && a.status === "proposed") posted++;
    } catch (e) {
      console.error(`[opening-post] settle failed for ${a.id}:`, e);
    }
  }
  return { posted };
}
