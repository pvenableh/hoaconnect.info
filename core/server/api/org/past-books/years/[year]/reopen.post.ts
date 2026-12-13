/**
 * POST /api/org/past-books/years/:year/reopen — { orgId, reason }
 * (docs/spec-past-books.md §9, PB.7). An admin reopens a closed year, with
 * the reason, which goes on the year and in a Community Ledger line.
 * Adjustments already posted from the year stay as they are: a wrong one is
 * answered by another (4.11's rule).
 *
 * Who: admins; payments or funds; not while QuickBooks leads; not the demo.
 */
import { z } from "zod";
import { bankOrgId } from "#core/server/utils/bank";
import { reportYear } from "#core/server/utils/past-report";
import { readIntoBooks, reopenYear } from "#core/server/utils/past-into-books";

const body = z.object({ orgId: z.string().min(1), reason: z.string().max(2000).default("") }).strict();

export default defineEventHandler(async (event) => {
  const year = reportYear(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Say why it is reopened." });
  const orgId = await bankOrgId(event, parsed.data.orgId);
  const r = await readIntoBooks(event, orgId, year, { need: "canReopen", doing: "Reopening a year", write: true });
  return reopenYear(r, year, parsed.data.reason);
});
