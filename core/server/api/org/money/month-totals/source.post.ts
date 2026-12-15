/**
 * POST /api/org/money/month-totals/source — { orgId, year, source: "recorded" |
 * "typed", reason }: which source a fiscal year reads
 * (docs/spec-finance-dashboard.md §6.2). An admin or the Treasurer.
 *
 * "recorded" sets the year's typed months aside, kept as they were; "typed"
 * puts them back. Nothing else ever changes a year's source, and the two are
 * never merged. One write for the whole year.
 */
import { updateItems } from "@directus/sdk";
import { z } from "zod";
import { monthYear, switchRefusal } from "#core/shared/finance/month-totals";
import { readMonthContext, reasonOf, recordMonthEvent } from "#core/server/utils/month-totals";

const schema = z.object({ orgId: z.string().min(1, "orgId is required"), year: z.number().int(), source: z.enum(["recorded", "typed"]), reason: z.string().optional() }).strict();

export default defineEventHandler(async (event) => {
  await requireUserSession(event);
  const parsed = schema.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const { orgId, year, source } = parsed.data;
  const ctx = await readMonthContext(event, orgId);
  const label = ctx.labelOf(year);
  const refused = switchRefusal(label, source, ctx.factsOf(year));
  if (refused) throw createError({ statusCode: 409, message: refused });
  const reason = reasonOf(parsed.data.reason, "Say why the year is switching.");

  const ids = ctx.rows.filter((r) => monthYear(r.month, ctx.startMonth) === year).map((r) => String(r.id));
  const patch =
    source === "recorded"
      ? { set_aside_at: new Date().toISOString(), set_aside_by: ctx.userId, set_aside_reason: reason }
      : { set_aside_at: null, set_aside_by: null, set_aside_reason: null };
  await getTypedDirectus().request(updateItems("month_totals" as never, ids as never, patch as never, { fields: ["id"] } as never));
  const recorded = await recordMonthEvent(event, ctx, { kind: "source", yearLabel: label, source, reason });
  return { year, source, recorded };
});
