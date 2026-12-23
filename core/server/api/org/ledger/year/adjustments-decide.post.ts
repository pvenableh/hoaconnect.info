/**
 * POST /api/org/ledger/year/adjustments-decide — { orgId, approval, decision: "approve" | "reject" }
 *
 * A second person approves (or turns down) a year-end adjustment or the board's unpaid bills (docs/spec-month-close.md
 * §5, §5.1; package C.3). Never the person who entered it. Approving writes it to the books.
 */
import { z } from "zod";
import { decideAdjusting } from "#core/server/utils/year-close";
import { closeRefusalToHttp, requireCloseContext, ledgerDirectus } from "#core/server/utils/month-close-route";

const body = z.object({ orgId: z.string().min(1, "orgId is required"), approval: z.string().uuid("That approval id is not valid."), decision: z.enum(["approve", "reject"], { message: "Approve or reject." }) }).strict();

export default defineEventHandler(async (event) => {
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const ctx = await requireCloseContext(event, parsed.data.orgId);
  try {
    return await decideAdjusting(ledgerDirectus(), ctx, parsed.data.approval, parsed.data.decision);
  } catch (e) {
    closeRefusalToHttp(e);
  }
});
