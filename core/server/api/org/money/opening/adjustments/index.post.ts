/**
 * POST /api/org/money/opening/adjustments — { orgId, clientKey, kind, fundId?,
 * amount, feesAmount?, memberId?, unitId?, year?, reason, documentId }
 * (package 4.11, docs/spec-payments-desk.md §21.4, §21.5; D-73, D-76).
 *
 * Asks the board for an opening adjustment: writes the `opening_adjustments`
 * row and opens a `money_approvals` row of kind `opening`; the approvers are
 * told. Nothing moves until the rule approves it (opening-post.ts). Guards:
 * admin or the Treasurer (money:bill) → module → QuickBooks → books open
 * (409) → `adjustmentRefusal`. A replay of `clientKey` answers the first.
 */
import { z } from "zod";
import { booksOpen, readOpening, refuseOpening, requireOpeningWrite } from "#core/server/utils/opening";
import { askOpeningAdjustment } from "#core/server/utils/opening-writers";

const money = z.number().finite().min(-10_000_000).max(10_000_000);
const body = z
  .object({
    orgId: z.string().min(1, "orgId is required"),
    clientKey: z.string().min(8).max(100),
    kind: z.enum(["fund", "statement", "owner"], { message: "Pick what to adjust." }),
    fundId: z.string().nullable().optional(),
    amount: money,
    feesAmount: money.nullable().optional(),
    memberId: z.string().nullable().optional(),
    unitId: z.string().nullable().optional(),
    year: z.number().int().min(1950).max(2100).nullable().optional(),
    reason: z.string().trim().max(2000),
    documentId: z.string().nullable().optional(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const b = parsed.data;
  const ctx = await readOpening(b.orgId, {
    replay: { collection: "opening_adjustments", filter: { organization: { _eq: b.orgId }, client_key: { _eq: b.clientKey } }, fields: ["id", "status", "approval"], limit: 1 },
    ...(b.memberId
      ? { links: { collection: "hoa_member_units", filter: { member_id: { _eq: b.memberId } }, fields: ["unit_id", "member_type", "end_date"], limit: -1 } }
      : {}),
  });
  const who = await requireOpeningWrite(event, ctx);
  if (!booksOpen(ctx) || !ctx.opening) refuseOpening(409, "Open the books first.", "books_not_open");
  const prior = ctx.read.replay?.[0];
  if (prior) return { replayed: true, adjustment: { id: String(prior.id), status: prior.status } };

  if (b.memberId && !ctx.members.some((m: any) => String(m.id) === b.memberId)) refuseOpening(422, "That household is not one of this community's.", "member");
  const memberUnits = (ctx.read.links ?? []).filter((l: any) => !l.member_type || l.member_type === "owner").map((l: any) => String(l.unit_id?.id ?? l.unit_id));
  return {
    replayed: false,
    ...(await askOpeningAdjustment(event, ctx, who, {
      clientKey: b.clientKey,
      kind: b.kind,
      fundId: b.fundId ?? null,
      amountCents: Math.round(b.amount * 100),
      feesCents: b.feesAmount == null ? 0 : Math.round(b.feesAmount * 100),
      memberId: b.memberId ?? null,
      unitId: b.unitId ?? null,
      year: b.year ?? null,
      reason: b.reason,
      documentId: b.documentId ?? null,
      memberUnits,
    })),
  };
});
