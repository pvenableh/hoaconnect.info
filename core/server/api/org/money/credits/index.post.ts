/**
 * POST /api/org/money/credits — { orgId, memberId, amount, reason, applyNow?, clientKey }
 * (package 4.4a, docs/spec-payments-desk.md §6.3; D-28).
 *
 * Asks the board to credit a household: for goodwill, a correction, or an
 * overpayment found later. Opens a `money_approvals` row of kind `credit`
 * (`member`, `amount`, `reason`, `requested_by`; the ask in `lines`) and tells
 * the approvers. Nothing is booked until the rule approves it
 * (approval-execute.ts). Guards, in order: money:enter (admin, board seats) →
 * Payments → QuickBooks. A replay of `clientKey` answers the first.
 */
import { z } from "zod";
import { requireNoAccountingLead } from "#core/server/utils/quickbooks";
import { askedSubjectOf, creditAskOf } from "#core/server/utils/approval-execute";

const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    memberId: z.string().min(1, "Pick the household."),
    amount: z.number({ message: "Enter the amount." }).finite().positive("The amount must be more than zero.").max(1_000_000),
    reason: z.string({ message: "Say why." }).trim().min(1, "Say why.").max(1000),
    applyNow: z.boolean().optional(),
    clientKey: z.string().min(8).max(100),
  })
  .strict();

export default defineEventHandler(async (event) => {
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const b = parsed.data;
  const who = await requireChargeAsk(event, b.orgId);
  await requireModule(event, b.orgId, "payments");
  await requireNoAccountingLead(b.orgId);

  const amountCents = Math.round(b.amount * 100);
  if (amountCents <= 0) throw createError({ statusCode: 422, message: "The amount must be more than zero." });
  const read = await readItemsBatch({
    member: { collection: "hoa_members", filter: { id: { _eq: b.memberId }, organization: { _eq: b.orgId } }, fields: ["id", "status", "organization"], limit: 1 },
    mine: {
      collection: "money_approvals",
      filter: { organization: { _eq: b.orgId }, kind: { _eq: "credit" }, requested_by: { _eq: who.userId } },
      fields: ["id", "state", "lines"],
      sort: ["-date_created"],
      limit: 50,
    },
  });
  const prior = (read.mine ?? []).find((a: any) => creditAskOf(a.lines).clientKey === b.clientKey);
  if (prior) return { replayed: true, approval: { id: String(prior.id), state: prior.state } };
  const member = read.member?.[0];
  if (!member || member.status !== "active") throw createError({ statusCode: 422, message: "That household is not an active member of this community." });

  const { approval, view, replayed } = await openApproval({
    orgId: b.orgId,
    kind: "credit",
    round: 1,
    requestedBy: who.userId,
    excluded: [],
    reason: b.reason,
    amount: amountCents / 100,
    member: b.memberId,
    lines: { applyNow: b.applyNow !== false, clientKey: b.clientKey },
    clientKey: b.clientKey,
    seats: await loadCurrentSeats(b.orgId),
  });
  // Two submits at once: the database kept one approval (4.12); the other answers it.
  if (replayed) return { replayed: true, approval: { id: approval.id, state: approval.state } };
  const asked = await askedSubjectOf(b.orgId, approval);
  await notifyApprovers({ orgId: b.orgId, approval, view, asked, origin: await safeRequestOrigin(event).catch(() => null) });
  return { replayed: false, approval: { id: approval.id, state: approval.state, needed: view.needed }, phrase: asked?.phrase ?? null };
});
