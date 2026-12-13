/**
 * POST /api/org/past-books/years/:year/paid-ahead — { orgId, clientKey,
 * unitIds?, hold?, documentId? } (docs/spec-past-books.md §9, P11, PB.7).
 *
 * Post Paid-Ahead Credits: per home, the worksheet's paid-ahead money less
 * what a paid-ahead list (PB.A's pasted one, or an earlier one from here)
 * already credited, as 4.11's credits under ONE board approval (`lines: {
 * batch: "paid_ahead", hold, items }`), posted and applied as PB.A's. A home
 * credited in full is not asked again; one credited more than the worksheet
 * says is left for a person: a credit is never taken back here. The
 * opening's bank statement is the document unless one is named.
 *
 * Who: admins, the Treasurer and the Secretary; payments or funds; not while QuickBooks
 * leads; not the demo; the books open; the year before the start only.
 */
import { z } from "zod";
import { bankOrgId } from "#core/server/utils/bank";
import { reportYear } from "#core/server/utils/past-report";
import { postPaidAhead, readIntoBooks } from "#core/server/utils/past-into-books";

const body = z
  .object({
    orgId: z.string().min(1),
    clientKey: z.string().min(8).max(90),
    unitIds: z.array(z.string().min(1)).min(1).max(500).nullable().optional(),
    hold: z.boolean().default(true),
    documentId: z.string().nullable().optional(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  const year = reportYear(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the list." });
  const b = parsed.data;
  const orgId = await bankOrgId(event, b.orgId);
  const r = await readIntoBooks(event, orgId, year, { need: "canUpload", doing: "Posting paid-ahead credits", write: true });
  return postPaidAhead(event, r, year, { clientKey: b.clientKey, unitIds: b.unitIds ?? null, hold: b.hold, documentId: b.documentId ?? null });
});
