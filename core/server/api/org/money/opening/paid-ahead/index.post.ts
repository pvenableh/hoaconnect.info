/**
 * POST /api/org/money/opening/paid-ahead — { orgId, clientKey, lines: [{ home,
 * unitId?, amount, note? }], documentId?, hold } (package PB.A,
 * docs/plan-past-books-worksheet.md §2.4a; docs/spec-payments-desk.md §21.5).
 *
 * Money that arrived before the start date for months on or after it: one
 * `owner` opening adjustment per home with a negative amount (4.11's credit),
 * all under ONE `money_approvals` row of kind `opening` whose `lines` mark the
 * batch and carry the notice hold. The approvers are told once. Nothing posts
 * until the board approves (opening-post.ts → paid-ahead.ts); whoever asks
 * cannot decide it.
 *
 * Guards: admin or the Treasurer (money:bill) → module → QuickBooks → demo →
 * books open (409) → every line read against the homes (422 with each line's
 * problem). The document defaults to the opening's first bank statement: the
 * cash is in that balance already. A replay of `clientKey` answers the first,
 * and finishes it when a failure came between the lines and their approval:
 * the lines' keys and the approval's (`client_key`, 4.12) are unique, so two
 * submits at once write one batch and open one approval, told once.
 */
import * as directusSdk from "@directus/sdk";
import { z } from "zod";
import { adjustmentOf } from "#core/shared/money/opening";
import { paidAheadHomes, paidAheadPhrase, paidAheadReason, readPaidAheadLines, paidAheadTotal, type PaidAheadBatch } from "#core/shared/money/paid-ahead";
import { ADJUSTMENT_FIELDS, booksOpen, householdName, openingFileIds, readOpening, refuseOpening, requireOpeningWrite } from "#core/server/utils/opening";
import { paidAheadSpecs, waitingPaidAheadUnits } from "#core/server/utils/paid-ahead";
import { APPROVAL_FIELDS, normaliseApproval, notifyApprovers, openApproval, seatsOfMembers } from "#core/server/utils/money-approvals";
import { assertDocumentInOrg } from "#core/server/utils/unit-record-writes";
import { isRecordNotUnique } from "#core/shared/funds/dedupe";

const { createItems } = directusSdk;

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    clientKey: z.string().min(8).max(90),
    lines: z
      .array(
        z
          .object({
            home: z.string().trim().max(40).default(""),
            unitId: z.string().max(64).nullable().optional(),
            amount: z.union([z.string().max(30), z.number().finite()]),
            note: z.string().trim().max(500).nullable().optional(),
          })
          .strict()
      )
      .min(1, "Add at least one home.")
      .max(500, "Send at most 500 homes at once."),
    documentId: z.string().nullable().optional(),
    hold: z.boolean().default(true),
  })
  .strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the list." });
  const b = parsed.data;
  const org = { organization: { _eq: b.orgId } };
  const ctx = await readOpening(b.orgId, {
    ...paidAheadSpecs(b.orgId),
    approvals: { collection: "money_approvals", filter: { ...org, kind: { _eq: "opening" } }, fields: [...APPROVAL_FIELDS], limit: -1 },
  });
  const who = await requireOpeningWrite(event, ctx);
  if (!booksOpen(ctx) || !ctx.opening || !ctx.org?.books_start_date) refuseOpening(409, "Open the books first.", "books_not_open");
  const start = String(ctx.org.books_start_date).slice(0, 10);
  const approvals = new Map((ctx.read.approvals ?? []).map((r: any) => [String(r.id), normaliseApproval(r)]));

  // A replay: the lines exist. With their approval, answer it; without, finish it below.
  const prior = ctx.adjustments.filter((a) => a.clientKey?.startsWith(`${b.clientKey}:`));
  const priorApproval = prior.find((a) => a.approvalId)?.approvalId ?? null;
  if (prior.length && priorApproval) return { replayed: true, approval: { id: priorApproval }, count: prior.length };

  const households = new Map(ctx.members.map((m: any) => [String(m.id), householdName(ctx.members, String(m.id))]));
  const homes = paidAheadHomes(ctx.read.homeLinks ?? [], ctx.read.homeUnits ?? [], households, start);
  let made = prior;
  let lines = readPaidAheadLines(
    b.lines.map((l) => ({ home: l.home, unitId: l.unitId ?? null, amount: l.amount, note: l.note ?? "" })),
    homes,
    waitingPaidAheadUnits(ctx.adjustments, approvals)
  );
  if (!prior.length) {
    const bad = lines.filter((l) => l.problem);
    if (bad.length) {
      refuseOpening(422, bad.length === 1 ? `Line ${bad[0]!.row}: ${bad[0]!.problem}` : `${bad.length} lines need a look before this goes to the board.`, "lines", {
        lines: lines.map((l) => ({ row: l.row, problem: l.problem })),
      });
    }
    const documentId = b.documentId ?? ctx.opening.fileIds[0] ?? null;
    if (!documentId) refuseOpening(422, "Attach the bank statement or deposit record that shows the money.", "no_document");
    if (!openingFileIds(ctx).has(documentId)) await assertDocumentInOrg(b.orgId, documentId, who.userId, "That document isn't one of this community's files.");
    // Two submits at once: the lines' keys are unique, so one batch is written; the other reads it.
    const rows = ((await getTypedDirectus().request(
      createItems(
        "opening_adjustments" as any,
        lines.map((l, i) => ({
          organization: b.orgId,
          kind: "owner",
          fund: null,
          amount: -(l.cents ?? 0) / 100,
          fees_amount: 0,
          member: l.memberId,
          unit: l.unitId,
          year: Number(start.slice(0, 4)),
          reason: paidAheadReason(start, l.note),
          document: documentId,
          status: "proposed",
          requested_by: who.userId,
          client_key: `${b.clientKey}:${i + 1}`,
        })) as any
      )
    ).catch(async (e) => {
      if (!isRecordNotUnique(e)) throw e;
      return getTypedDirectus().request(
        directusSdk.readItems("opening_adjustments" as any, {
          filter: { organization: { _eq: b.orgId }, client_key: { _starts_with: `${b.clientKey}:` } },
          fields: [...ADJUSTMENT_FIELDS],
          limit: -1,
        } as any)
      );
    })) ?? []) as any[];
    made = rows.map((r) => adjustmentOf(r));
  } else {
    lines = [];
  }
  made = [...made].sort((x, y) => Number(x.clientKey?.split(":").pop()) - Number(y.clientKey?.split(":").pop()));

  const batch: PaidAheadBatch = {
    paidAhead: true,
    hold: b.hold,
    items: made.map((a) => ({ adjustmentId: a.id, memberId: a.memberId, unitId: a.unitId, cents: -a.amountCents })),
  };
  const totalCents = paidAheadTotal(batch.items);
  const phrase = paidAheadPhrase(batch.items.length, totalCents, start);
  const seats = seatsOfMembers(ctx.members, b.orgId);
  // The batch's key: a retry after a failure between the approval and its lines finds that approval (4.12).
  const { approval, view, replayed } = await openApproval({
    orgId: b.orgId,
    kind: "opening",
    round: 1,
    requestedBy: who.userId,
    excluded: [],
    reason: phrase,
    amount: -totalCents / 100,
    openingAdjustment: made[0]!.id,
    lines: batch,
    clientKey: b.clientKey,
    seats,
  });
  await getTypedDirectus().request((directusSdk as any).updateItemsBatch("opening_adjustments", made.map((a) => ({ id: a.id, approval: approval.id }))));
  if (!replayed) {
    const origin = await safeRequestOrigin(event).catch(() => null);
    await notifyApprovers({ orgId: b.orgId, approval, view, opening: { phrase }, origin });
  }
  return {
    replayed: prior.length > 0 || !!replayed,
    approval: { id: approval.id, state: view.state, needed: view.needed },
    count: batch.items.length,
    totalCents,
    phrase,
    lines: lines.map((l) => ({ row: l.row, label: l.label, cents: l.cents })),
  };
});
