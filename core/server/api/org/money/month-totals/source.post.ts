/**
 * POST /api/org/money/month-totals/source — { orgId, month, source: "recorded"
 * | "typed", reason }: which source one month reads
 * (docs/spec-finance-year-parts.md §2.3). An admin or the Treasurer.
 *
 * "recorded" sets the month's typed figures aside, kept as they were; "typed"
 * puts them back. The two are never merged.
 */
import { updateItem } from "@directus/sdk";
import { z } from "zod";
import { isMonth, monthName, switchRefusal } from "#core/shared/finance/month-totals";
import { readMonthContext, reasonOf, recordMonthEvent } from "#core/server/utils/month-totals";

const schema = z.object({ orgId: z.string().min(1, "orgId is required"), month: z.string().refine(isMonth, "A month looks like 2027-05."), source: z.enum(["recorded", "typed"]), reason: z.string().optional() }).strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = schema.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, month, source } = parsed.data;
  const ctx = await readMonthContext(event, orgId);
  const refused = switchRefusal(monthName(month), source, ctx.factsOf(month));
  if (refused) throw createError({ statusCode: 409, message: refused });
  const reason = reasonOf(parsed.data.reason, "Say why the month is switching.");

  const row = ctx.rows.find((r) => r.month === month)!;
  const patch =
    source === "recorded"
      ? { set_aside_at: new Date().toISOString(), set_aside_by: ctx.userId, set_aside_reason: reason }
      : { set_aside_at: null, set_aside_by: null, set_aside_reason: null };
  await getTypedDirectus().request(updateItem("month_totals" as never, row.id as never, patch as never, { fields: ["id"] } as never));
  const recorded = await recordMonthEvent(event, ctx, { kind: "source", month, source, reason });
  return { month, source, recorded };
});
