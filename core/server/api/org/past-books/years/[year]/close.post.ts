/**
 * POST /api/org/past-books/years/:year/close — { orgId }
 * (docs/spec-past-books.md §9, PB.7). Closes a year: every statement month
 * adds up (or has no statement), every row is labelled or Not ours, and no
 * adjustment asked from it waits for the board (409 with the problems).
 * Writes `closed_at` and `closed_by` and a Community Ledger line. A closed
 * year is read only: labels, rates and its figures refuse.
 *
 * Who: admins, the Treasurer and the Secretary; payments or funds; not while QuickBooks
 * leads; not the demo.
 */
import { z } from "zod";
import { bankOrgId } from "#core/server/utils/bank";
import { reportYear } from "#core/server/utils/past-report";
import { closeYear, readIntoBooks } from "#core/server/utils/past-into-books";

const body = z.object({ orgId: z.string().min(1) }).strict();

export default defineEventHandler(async (event) => {
  const year = reportYear(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: "orgId is required" });
  const orgId = await bankOrgId(event, parsed.data.orgId);
  const r = await readIntoBooks(event, orgId, year, { need: "canUpload", doing: "Closing a year", write: true });
  return closeYear(r, year);
});
