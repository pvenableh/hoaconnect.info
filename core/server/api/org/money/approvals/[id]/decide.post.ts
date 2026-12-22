/**
 * POST /api/org/money/approvals/[id]/decide — approve or reject, with an
 * optional note (docs/spec-money-approvals.md).
 *
 * The rule decides who may, from the board seats as they stand now: never
 * the person who asked, never anyone who reshaped the round, never an admin
 * as an admin, except on a credit the only board seat asked for (Decided 13). Anything the client says about `canDecide` is ignored; a
 * caller the rule does not wait on gets 403. The decision keeps the office
 * its maker holds now, goes to the Ledger (board), and the approval is
 * settled: approved or rejected moves its expense, or for a waiver cancels
 * its charge, and tells the people concerned. A waiver whose charge was
 * paid or cancelled meanwhile, or a void of an expense already void, closes
 * as superseded (409), with no decision.
 *
 * Body: { orgId, decision: "approve" | "reject", note? }.
 */
import { createItem } from "@directus/sdk";
import { z } from "zod";
import { HOA_ADMIN_OFFICE, noLongerAsked, OFFICE_LABELS } from "#core/shared/money/approval-rule";
import { withdrawItemNotifications } from "#core/server/utils/notify";
import { buildMoneyDecisionEntry, expensePhrase, movePhrase, transferPhrase, waiverPhrase } from "#core/shared/ledger/entries";
import { ledgerActorFor } from "#core/server/utils/member-names";
import { refuseMirroredCharge, requireOurs } from "#core/server/utils/quickbooks";
import { openingSubjectOf } from "#core/server/utils/opening";
import { askedSubjectOf } from "#core/server/utils/approval-execute";
import { loadPlans, planActionOf, planAskedSubjectOf } from "#core/server/utils/payment-plans";
import { isDemoOrg } from "#core/server/utils/demo";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    decision: z.enum(["approve", "reject"], { message: "Approve or reject." }),
    note: z.string().trim().max(1000).nullable().optional(),
  })
  // Unknown keys (a `canDecide` the client sends, say) are dropped, never read.
  .strip();

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, decision } = parsed.data;
  const note = parsed.data.note?.trim() || null;

  await requireMoneyRead(event, orgId);
  const userId = String(session.user?.id ?? "");
  const approval = await loadApproval(orgId, String(getRouterParam(event, "id") || ""));
  // Each kind under its own modules (approval-modules.ts): an opening adjustment under Payments or Funds.
  await requireApprovalModule(event, orgId, approval.kind);
  // Year-end adjustments are decided on the year-close screen, by holders of their own grant (C.3).
  if ((approval.kind as string) === "adjust" || (approval.kind as string) === "reopen") throw createError({ statusCode: 409, message: "This is decided on the year-end screen." });
  if (!isOpen(approval.state)) throw createError({ statusCode: 409, message: "This approval is already settled." });
  const onCharge = approval.kind === "waive" || approval.kind === "move";
  // Settling a waiver or a move writes the charge: refused while QuickBooks leads
  // (spec-quickbooks.md §4, Q6), and on a QuickBooks copy at any time. The
  // approval stays open, nothing is written.
  if (onCharge) await requireOurs(orgId, "charge");
  const charge = onCharge && approval.charge ? await loadCharge(orgId, approval.charge, ["source"]).catch(() => null) : null;
  refuseMirroredCharge(charge);
  if (onCharge && (!charge || !isWaivableCharge(charge.status))) {
    await supersede(approval, new Date().toISOString());
    throw createError({
      statusCode: 409,
      message: `This charge was paid or canceled, so there is nothing left to ${approval.kind === "move" ? "move" : "waive"}.`,
    });
  }
  if (approval.kind === "void" && approval.expense) {
    const target = await loadExpense(orgId, approval.expense).catch(() => null);
    if (!target || target.status === "void") {
      await supersede(approval, new Date().toISOString());
      throw createError({ statusCode: 409, message: "This expense is already void, so there is nothing left to decide." });
    }
  }

  const transferRow = approval.kind === "transfer" && approval.transfer ? await loadTransfer(orgId, approval.transfer).catch(() => null) : null;
  if (approval.kind === "transfer" && (!transferRow || transferRow.status !== "proposed")) {
    await supersede(approval, new Date().toISOString());
    throw createError({ statusCode: 409, message: "This transfer was voided, so there is nothing left to decide." });
  }
  const transfer = transferRow ? await transferSubject(orgId, transferRow) : null;

  // An opening adjustment (4.11): posting writes fund openings and owner
  // charges, so it is refused while QuickBooks leads, and a withdrawn one
  // closes with nothing to decide.
  const opening = approval.kind === "opening" ? await openingSubjectOf(orgId, approval.opening_adjustment, approval.lines) : null;
  if (approval.kind === "opening") {
    await requireOurs(orgId, "charge");
    if (!opening || opening.status !== "proposed") {
      await supersede(approval, new Date().toISOString());
      throw createError({ statusCode: 409, message: "This adjustment was withdrawn, so there is nothing left to decide." });
    }
  }

  // A credit or a refund (4.4a): carrying it out books money, so it is refused
  // while QuickBooks leads; a household or payment no longer the community's
  // closes it with nothing to decide.
  let asked: { phrase: string; amount: number; memberId: string | null } | Awaited<ReturnType<typeof askedSubjectOf>> =
    approval.kind === "credit" || approval.kind === "refund" ? await askedSubjectOf(orgId, approval) : null;
  if (approval.kind === "credit" || approval.kind === "refund") {
    // A refund goes back through Stripe: an online payment's (spec-quickbooks-push.md §6).
    await requireOurs(orgId, approval.kind === "credit" ? "credit" : "online_payment");
    if (!asked) {
      await supersede(approval, new Date().toISOString());
      throw createError({ statusCode: 409, message: "What this approval was about is gone, so there is nothing left to decide." });
    }
  }

  // A payment plan (7.1b): deciding bills or closes charges, so it is refused
  // while QuickBooks leads and in the demo; a plan no longer waiting closes it.
  if (approval.kind === "plan") {
    await requireOurs(orgId, "charge");
    if (await isDemoOrg(orgId)) throw createError({ statusCode: 403, message: "Payment plans are read only in the demo." });
    const [plan] = approval.payment_plan ? await loadPlans(orgId, { id: { _eq: approval.payment_plan } }) : [];
    if (plan?.status !== (planActionOf(approval.lines) === "end" ? "active" : "asked")) {
      await supersede(approval, new Date().toISOString());
      throw createError({ statusCode: 409, message: "This plan is no longer waiting on the board, so there is nothing left to decide." });
    }
    asked = await planAskedSubjectOf(orgId, approval);
  }

  const seats = await loadCurrentSeats(orgId);
  const before = (await loadDecisions([approval.id])).get(approval.id) ?? [];
  const standIns = await loadStandIns(orgId, [approval], seats);
  const view = viewOf(approval, seats, before, standIns);
  if (!callerCanDecide(approval, view, userId)) {
    throw createError({
      statusCode: 403,
      message: approval.excluded.includes(userId)
        ? approval.kind === "plan"
          ? "You asked for this, changed it, or it is your own payment plan, so you can't decide it."
          : "You asked for this or changed it, so you can't decide it."
        : view.state === "cannot_approve"
          ? "The board is too small to approve this."
          : before.some((d) => d.decided_by === userId)
            ? "You have already decided this."
            : "Only the board members this approval is waiting on can decide it.",
    });
  }

  const { office, label } = view.adminStandIn ? { office: HOA_ADMIN_OFFICE, label: OFFICE_LABELS[HOA_ADMIN_OFFICE]! } : officeLabelOf(seats, userId);
  const now = new Date().toISOString();
  const made = await getTypedDirectus()
    .request(
      createItem("money_approval_decisions" as any, {
        approval: approval.id,
        decided_by: userId,
        office,
        decision,
        note,
        // Unique: a second decision by the same person fails here, whatever raced it.
        unique_key: `${approval.id}:${userId}`,
      } as any)
    )
    .catch(() => {
      throw createError({ statusCode: 409, message: "You have already decided this." });
    });

  const decisions = [...before, { id: String((made as any)?.id ?? ""), approval: approval.id, decided_by: userId, office, decision, note, date_created: now }];
  const actor = await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>);
  const expense = approval.expense ? await loadExpense(orgId, approval.expense).catch(() => null) : null;
  if (expense || charge || transfer || opening || asked) {
    await writeAuditEntry(
      buildMoneyDecisionEntry({
        organizationId: orgId,
        organizationName: await orgName(orgId),
        approvalId: approval.id,
        kind: approval.kind,
        round: approval.round,
        expense: expense ? expenseSubject(expense) : null,
        charge: charge ? await chargeApprovalSubject(orgId, charge, approval) : null,
        transfer,
        opening: opening ? { adjustmentId: opening.id, phrase: opening.phrase, amount: opening.amount } : null,
        asked,
        decision,
        officeLabel: label,
        note,
        actor,
        occurredAt: now,
      })
    ).catch((e) => console.error("[approvals/decide] ledger write failed:", e));
  }

  const after = viewOf(approval, seats, decisions, standIns);
  // "Needs your approval" is answered: archived for whoever decided and whoever it no longer
  // waits on, before settleApproval tells the asker the outcome (the asker is never in this list).
  await withdrawItemNotifications("money_approvals", approval.id, [], noLongerAsked(userId, view, after));
  const origin = await safeRequestOrigin(event).catch(() => null);
  const result = await settleApproval({ orgId, approval, view: after, decisions, seats, actor, now, origin });
  await postLedgerFor(orgId);

  // Each decision: whoever asked for it. The outcome notice, if any, came from settleApproval.
  if (result.state === "pending" && approval.requested_by && (expense || charge || transfer || opening || asked)) {
    const who = label ? `${actor.name} (${label})` : actor.name;
    const what = asked
      ? `"${asked.phrase}"`
      : opening
      ? `the opening adjustment "${opening.phrase}"`
      : transfer
      ? `moving ${transferPhrase(transfer)} between funds`
      : charge
      ? approval.kind === "move"
        ? `moving ${movePhrase(await moveSubject(orgId, charge, approval))}`
        : `waiving ${waiverPhrase(await waiverSubject(orgId, charge, approval))}`
      : `${approval.kind === "void" ? "voiding " : ""}${expensePhrase(expenseSubject(expense))}`;
    await notifyUsers({
      organizationId: orgId,
      recipientUserIds: [approval.requested_by],
      category: "payment",
      subject: decision === "approve" ? "An approval came in" : "A rejection came in",
      message: `${who} ${decision === "approve" ? "approved" : "rejected"} ${what}. ${after.approvals} of ${after.needed} approvals so far.`,
      collection: "money_approvals",
      item: approval.id,
      path: "/approvals",
      origin,
      excludeUserId: userId,
    }).catch((e) => console.error("[approvals/decide] requester notice failed:", e));
  }

  // A credit or a refund carried out on approval says how it went (a refund Stripe refused waits for Retry Refund).
  const executed =
    result.state === "approved" && (approval.kind === "credit" || approval.kind === "refund")
      ? await loadApproval(orgId, approval.id).then((a) => ({ executedAt: a.executed_at ?? null, error: (a.execution?.error as string | undefined) ?? null })).catch(() => null)
      : null;
  return { state: result.state, approvals: after.approvals, needed: after.needed, ...(executed ? { execution: executed } : {}) };
});
