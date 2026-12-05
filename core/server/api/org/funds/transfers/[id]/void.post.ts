/**
 * POST /api/org/funds/transfers/[id]/void — { orgId } (docs/spec-funds.md §4):
 * withdraw a proposal nobody has decided. money:enter. Only a `proposed`
 * transfer with no decisions voids, at once, and its approval closes as
 * superseded; once anyone has decided, or it is approved, rejected or done,
 * it is 409. A bank-pair transfer's feed rows go back to unmatched.
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { releaseBankPair } from "#core/server/utils/money-approvals";

const body = z.object({ orgId: z.string().min(1, "orgId is required") }).strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId } = parsed.data;
  await requireMoneyEnter(event, orgId);
  await requireModule(event, orgId, "funds");
  const transfer = await loadTransfer(orgId, String(getRouterParam(event, "id") || ""));
  if (transfer.status !== "proposed") throw createError({ statusCode: 409, message: "Only a proposed transfer can be voided." });
  const approvalId = transfer.approval ? String(transfer.approval?.id ?? transfer.approval) : null;
  const approval = approvalId ? (await loadApprovals(orgId, { id: { _eq: approvalId } }))[0] ?? null : null;
  if (approval && ((await loadDecisions([approval.id])).get(approval.id)?.length ?? 0) > 0) {
    throw createError({ statusCode: 409, message: "Someone has already decided this transfer." });
  }
  const now = new Date().toISOString();
  await getTypedDirectus().request(updateItem("fund_transfers" as never, transfer.id as never, { status: "void" } as never));
  await supersede(approval, now);
  // A voided bank-pair transfer gives its feed rows back (docs/spec-bank-accounts.md §4); a manual one has none.
  await releaseBankPair(orgId, String(transfer.id));
  return { voided: true };
});
