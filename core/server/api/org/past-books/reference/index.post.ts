/**
 * POST /api/org/past-books/reference — { orgId, text, dryRun? } (package
 * PB.7a, docs/spec-past-books.md §8.4; plan §2.7 "History with no bank
 * statements"). Loads a reference ledger from the community's old system:
 * home, date, description, charged, paid, pasted or read from a CSV.
 *
 * `dryRun` answers what would load and what stops it. Otherwise all or
 * nothing: every home found, every row before the books' start, and no year
 * it touches from bank statements or typed monthly totals. It feeds Earlier
 * history only: no fund figure, adjustment or brought-forward proposal.
 *
 * Who: admins, the Treasurer and the Secretary; payments or funds; not while QuickBooks
 * leads; not the demo.
 */
import { z } from "zod";
import { bankOrgId } from "#core/server/utils/bank";
import { loadReference } from "#core/server/utils/earlier-history";

/** About 5,000 rows of a ledger export. */
const TEXT_MAX = 1_000_000;
const body = z.object({ orgId: z.string().min(1), text: z.string().min(1).max(TEXT_MAX), dryRun: z.boolean().default(false) }).strict();

export default defineEventHandler(async (event) => {
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: "Paste the earlier records or choose the CSV." });
  const orgId = await bankOrgId(event, parsed.data.orgId);
  return loadReference(event, orgId, parsed.data.text, parsed.data.dryRun);
});
