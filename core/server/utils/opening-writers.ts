/**
 * 4.11's writers, shared by its own routes and by Past Years (package PB.7,
 * docs/spec-past-books.md §9, §13: "into 4.11's routes' writers, not by
 * HTTP"). The callers have already passed their guards (role → module →
 * QuickBooks → demo → books open); these check the figures, write the rows,
 * open the board's approval and tell the approvers. Nothing posts until the
 * board approves (opening-post.ts).
 *
 *   askOpeningAdjustment  one adjustment, one approval (4.11)
 *   writeOpeningBatch     many `owner` lines under ONE approval whose `lines`
 *                         mark the batch (PB.A's paid-ahead credits, PB.7's
 *                         brought-forward balances); a replay of `clientKey`
 *                         answers the first, and finishes one that failed
 *                         between its lines and its approval
 */
import type { H3Event } from "h3";
import * as directusSdk from "@directus/sdk";
import { adjustmentOf, adjustmentRefusal, openingPhraseOf, type AdjustmentKind, type AdjustmentRecord } from "#core/shared/money/opening";
import { batchAmount, batchPhrase, type OpeningBatch, type OpeningBatchKind } from "#core/shared/money/paid-ahead";
import { isRecordNotUnique } from "#core/shared/funds/dedupe";
import { assertDocumentInOrg } from "./unit-record-writes";
import { notifyApprovers, openApproval, seatsOfMembers } from "./money-approvals";
import { ADJUSTMENT_FIELDS, householdName, openingFileIds, refuseOpening, type OpeningAccess, type OpeningContext } from "./opening";

const { createItem, createItems, readItems, updateItem } = directusSdk;

/** What Past Years adds to an adjustment it asks for. */
export interface WorksheetStamp {
  pastYearId: string;
  /** The worksheet's figures when it was asked for; `amountCents` is the adjustment's (books rule 23). */
  snapshot: Record<string, unknown> & { amountCents: number };
}

export interface AdjustmentAskInput {
  clientKey: string;
  kind: AdjustmentKind;
  fundId: string | null;
  amountCents: number;
  feesCents: number;
  memberId: string | null;
  unitId: string | null;
  year: number | null;
  reason: string;
  documentId: string | null;
  /** The home's owner units, for an `owner` ask (4.11 checks the home is theirs). */
  memberUnits?: readonly string[];
  worksheet?: WorksheetStamp | null;
}

/** Ask the board for one opening adjustment (4.11). Refuses with 409/422 as `adjustmentRefusal` says. */
export async function askOpeningAdjustment(event: H3Event, ctx: OpeningContext, who: OpeningAccess, ask: AdjustmentAskInput) {
  const refusal = adjustmentRefusal(ask, { opening: ctx.opening!, adjustments: ctx.adjustments, funds: ctx.funds, memberUnits: ask.kind === "owner" ? ask.memberUnits : undefined });
  if (refusal) refuseOpening(refusal.status, refusal.message, refusal.reason);
  if (!openingFileIds(ctx).has(ask.documentId!)) await assertDocumentInOrg(ctx.orgId, ask.documentId!, who.userId, "That document isn't one of this community's files.");

  const d = getTypedDirectus();
  const row = (await d.request(
    createItem("opening_adjustments" as any, {
      organization: ctx.orgId,
      kind: ask.kind,
      fund: ask.fundId,
      amount: ask.amountCents / 100,
      fees_amount: ask.kind === "owner" ? ask.feesCents / 100 : null,
      member: ask.kind === "owner" ? ask.memberId : null,
      unit: ask.kind === "owner" ? ask.unitId : null,
      year: ask.year,
      reason: ask.reason,
      document: ask.documentId,
      status: "proposed",
      requested_by: who.userId,
      client_key: ask.clientKey,
      ...(ask.worksheet ? { past_year: ask.worksheet.pastYearId, worksheet_snapshot: ask.worksheet.snapshot } : {}),
    } as any)
  )) as any;
  const adj = adjustmentOf(row);
  const seats = seatsOfMembers(ctx.members, ctx.orgId);
  const fund = ctx.funds.find((f) => String(f.id) === ask.fundId)?.name ?? null;
  const phrase = openingPhraseOf(adj, { fund, household: householdName(ctx.members, adj.memberId) });
  const { approval, view } = await openApproval({
    orgId: ctx.orgId,
    kind: "opening",
    round: 1,
    requestedBy: who.userId,
    excluded: [],
    reason: ask.reason,
    amount: (ask.amountCents + (ask.kind === "owner" ? ask.feesCents : 0)) / 100,
    openingAdjustment: adj.id,
    seats,
  });
  await d.request(updateItem("opening_adjustments" as any, adj.id, { approval: approval.id } as any));
  const origin = await safeRequestOrigin(event).catch(() => null);
  await notifyApprovers({ orgId: ctx.orgId, approval, view, opening: { phrase }, origin });
  return { adjustment: { id: adj.id, status: "proposed" as const, phrase }, approval: { id: approval.id, state: view.state, needed: view.needed } };
}

// ── A batch ─────────────────────────────────────────────────────────────────

export interface BatchLineInput {
  memberId: string;
  unitId: string;
  /** The fund a brought-forward line is owed to (PB.7b); null is Operating. A credit is held in Operating whatever it says. */
  fundId?: string | null;
  /** Positive: what the home owes (brought forward) or its credit (paid ahead). */
  cents: number;
  /** A brought-forward line's fees part (old late fees, interest, costs: 5.2, spec-payments-onboarding §3.5), written to `fees_amount`. Default 0. */
  feesCents?: number;
  reason: string;
  /** Past Years' year and the home's figures. */
  worksheet?: WorksheetStamp | null;
  /** The figures a line was asked from when it is not a worksheet's (5.2's list or import: books rule 24). */
  snapshot?: (Record<string, unknown> & { amountCents: number }) | null;
}

export interface BatchWriteResult {
  replayed: boolean;
  approval: { id: string; state?: string; needed?: number };
  made: AdjustmentRecord[];
  batch: OpeningBatch | null;
  phrase: string | null;
}

/**
 * Write a batch: one `owner` adjustment per line (a credit is negative), then
 * ONE `opening` approval whose `lines` is the batch, the lines linked to it,
 * and the approvers told once. `clientKey` makes it safe to send twice.
 */
export async function writeOpeningBatch(
  event: H3Event,
  ctx: OpeningContext,
  who: OpeningAccess,
  input: { kind: OpeningBatchKind; clientKey: string; hold: boolean; documentId: string; year: number | null; lines: readonly BatchLineInput[] },
): Promise<BatchWriteResult> {
  const { orgId } = ctx;
  const prior = ctx.adjustments.filter((a) => a.clientKey?.startsWith(`${input.clientKey}:`));
  const priorApproval = prior.find((a) => a.approvalId)?.approvalId ?? null;
  if (prior.length && priorApproval) return { replayed: true, approval: { id: priorApproval }, made: prior, batch: null, phrase: null };

  let made = prior;
  if (!prior.length) {
    if (!input.lines.length) refuseOpening(422, "There is nothing to send to the board.", "nothing");
    if (!openingFileIds(ctx).has(input.documentId)) await assertDocumentInOrg(orgId, input.documentId, who.userId, "That document isn't one of this community's files.");
    const sign = input.kind === "paid_ahead" ? -1 : 1;
    // Two submits at once: the lines' keys are unique, so one batch is written; the other reads it.
    const rows = ((await getTypedDirectus()
      .request(
        createItems(
          "opening_adjustments" as any,
          input.lines.map((l, i) => ({
            organization: orgId,
            kind: "owner",
            fund: input.kind === "brought_forward" ? (l.fundId ?? null) : null,
            amount: (sign * l.cents) / 100,
            fees_amount: input.kind === "brought_forward" ? Math.max(0, l.feesCents ?? 0) / 100 : 0,
            member: l.memberId,
            unit: l.unitId,
            year: input.year,
            reason: l.reason,
            document: input.documentId,
            status: "proposed",
            requested_by: who.userId,
            client_key: `${input.clientKey}:${i + 1}`,
            ...(l.worksheet ? { past_year: l.worksheet.pastYearId, worksheet_snapshot: l.worksheet.snapshot } : l.snapshot ? { worksheet_snapshot: l.snapshot } : {}),
          })) as any
        )
      )
      .catch(async (e) => {
        if (!isRecordNotUnique(e)) throw e;
        return getTypedDirectus().request(
          readItems("opening_adjustments" as any, {
            filter: { organization: { _eq: orgId }, client_key: { _starts_with: `${input.clientKey}:` } },
            fields: [...ADJUSTMENT_FIELDS],
            limit: -1,
          } as any)
        );
      })) ?? []) as any[];
    made = rows.map((r) => adjustmentOf(r));
  }
  made = [...made].sort((x, y) => Number(x.clientKey?.split(":").pop()) - Number(y.clientKey?.split(":").pop()));

  const batch: OpeningBatch = {
    batch: input.kind,
    hold: input.kind === "paid_ahead" && input.hold,
    items: made.map((a) => ({ adjustmentId: a.id, memberId: a.memberId, unitId: a.unitId, cents: Math.abs(a.amountCents + a.feesCents), ...(a.fundId ? { fundId: a.fundId } : {}) })),
  };
  const start = ctx.org?.books_start_date ? String(ctx.org.books_start_date).slice(0, 10) : null;
  const phrase = batchPhrase(batch, start);
  // PB.A's lists keep their first shape, which every reader knows; PB.7's say which batch they are.
  const lines = input.kind === "paid_ahead" ? { paidAhead: true, batch: "paid_ahead", hold: batch.hold, items: batch.items } : { batch: input.kind, items: batch.items };
  const { approval, view, replayed } = await openApproval({
    orgId,
    kind: "opening",
    round: 1,
    requestedBy: who.userId,
    excluded: [],
    reason: phrase,
    amount: batchAmount(batch) / 100,
    openingAdjustment: made[0]!.id,
    lines,
    clientKey: input.clientKey,
    seats: seatsOfMembers(ctx.members, orgId),
  });
  await getTypedDirectus().request((directusSdk as any).updateItemsBatch("opening_adjustments", made.map((a) => ({ id: a.id, approval: approval.id }))));
  if (!replayed) {
    const origin = await safeRequestOrigin(event).catch(() => null);
    await notifyApprovers({ orgId, approval, view, opening: { phrase }, origin });
  }
  return { replayed: prior.length > 0 || !!replayed, approval: { id: approval.id, state: view.state, needed: view.needed }, made, batch, phrase };
}
