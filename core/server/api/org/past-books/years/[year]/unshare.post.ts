/**
 * POST /api/org/past-books/years/:year/unshare — { orgId } (package PB.7a,
 * docs/spec-past-books.md §10, §13; plan §2.7). Takes a shared year back: owners no longer see it. Their notes stay with the board.
 * A Community Ledger line for the board.
 *
 * Who: admins, the Treasurer and the Secretary; payments or funds; not while QuickBooks
 * leads; not the demo.
 */
import { z } from "zod";
import { bankOrgId } from "#core/server/utils/bank";
import { reportYear } from "#core/server/utils/past-report";
import { setShared } from "#core/server/utils/earlier-history";

const body = z.object({ orgId: z.string().min(1) }).strict();

export default defineEventHandler(async (event) => {
  const year = reportYear(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: "orgId is required" });
  const orgId = await bankOrgId(event, parsed.data.orgId);
  return setShared(event, orgId, year, false);
});
