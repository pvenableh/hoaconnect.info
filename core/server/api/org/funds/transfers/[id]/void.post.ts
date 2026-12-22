/**
 * POST /api/org/funds/transfers/[id]/void — { orgId } (docs/spec-funds.md §4):
 * withdraw a proposal nobody has decided. canMoveFunds. Only a `proposed`
 * transfer with no decisions voids, at once, and its approval closes as
 * superseded; once anyone has decided, or it is rejected or done, it is 409.
 * An approved one is 409 too, unless it can never be recorded done: Florida's
 * reserve rules or a repayment's cap refuse it (fund-rules.ts, only with
 * PAYMENT_OPTIONS=1). Its approval keeps its decision. A bank-pair transfer's
 * feed rows go back to unmatched.
 */
import { updateItems } from "@directus/sdk";
import { z } from "zod";
import { releaseBankPair } from "#core/server/utils/money-approvals";
import { transferDoneRefusal } from "#core/server/utils/fund-rules";

const body = z.object({ orgId: z.string().min(1, "orgId is required") }).strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId } = parsed.data;
  await requireFundMove(event, orgId);
  await requireModule(event, orgId, "funds");
  const transfer = await loadTransfer(orgId, String(getRouterParam(event, "id") || ""));
  const refused = transfer.status === "approved" && !!(await transferDoneRefusal(orgId, transfer));
  if (transfer.status !== "proposed" && !refused) throw createError({ statusCode: 409, message: "Only a proposed transfer can be voided." });
  const approvalId = transfer.approval ? String(transfer.approval?.id ?? transfer.approval) : null;
  const approval = approvalId ? (await loadApprovals(orgId, { id: { _eq: approvalId } }))[0] ?? null : null;
  if (!refused && approval && ((await loadDecisions([approval.id])).get(approval.id)?.length ?? 0) > 0) {
    throw createError({ statusCode: 409, message: "Someone has already decided this transfer." });
  }
  const now = new Date().toISOString();
  // Only while it is still as read: one recorded done or decided meanwhile stays so.
  const voided = (await getTypedDirectus().request(
    updateItems("fund_transfers" as never, { filter: { organization: { _eq: orgId }, id: { _eq: transfer.id }, status: { _eq: transfer.status } }, limit: 1 } as never, { status: "void" } as never, { fields: ["id"] } as never)
  )) as unknown[] | null;
  if (Array.isArray(voided) && !voided.length) throw createError({ statusCode: 409, message: "This transfer has changed. Load the page again." });
  await postLedgerFor(orgId);
  await supersede(approval, now);
  // A voided bank-pair transfer gives its feed rows back (docs/spec-bank-accounts.md §4); a manual one has none.
  await releaseBankPair(orgId, String(transfer.id));
  return { voided: true };
});
