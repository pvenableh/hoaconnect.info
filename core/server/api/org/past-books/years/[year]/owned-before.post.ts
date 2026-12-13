/**
 * POST /api/org/past-books/years/:year/owned-before — { orgId, unitId }
 * (package PB.9b). The board's answer for ONE home that stops :year from being
 * shared: its owners with no start date owned it before the oldest year in
 * Past Years. Sets their start date to that year's first day; a Community
 * Ledger line says who confirmed it. Never every home at once.
 *
 * Who: as Share with Owners (admins, the Treasurer and the Secretary).
 */
import { z } from "zod";
import { bankOrgId } from "#core/server/utils/bank";
import { reportYear } from "#core/server/utils/past-report";
import { confirmOwnedBefore } from "#core/server/utils/earlier-history";

const body = z.object({ orgId: z.string().min(1), unitId: z.string().min(1) }).strict();

export default defineEventHandler(async (event) => {
  const year = reportYear(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: "orgId and unitId are required" });
  const orgId = await bankOrgId(event, parsed.data.orgId);
  return confirmOwnedBefore(event, orgId, year, parsed.data.unitId);
});
