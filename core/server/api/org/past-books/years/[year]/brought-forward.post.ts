/**
 * POST /api/org/past-books/years/:year/brought-forward — { orgId, clientKey,
 * unitIds?, documentId? } (docs/spec-past-books.md §9, PB.7).
 *
 * Bring Forward Balances: each home the year leaves owing (its closing
 * difference, less what was brought forward already) becomes 4.11's `owner`
 * adjustment, all under ONE board approval (`lines: { batch:
 * "brought_forward", items }`). Approved, each posts as 4.11's balance brought
 * forward and its owner is told. `unitIds` picks homes; none: every home
 * proposed. The year summary PDF is the document unless one is named.
 *
 * Who: admins, the Treasurer and the Secretary; payments or funds; not while QuickBooks
 * leads; not the demo; the books open; the year before the start only.
 */
import { z } from "zod";
import { bankOrgId } from "#core/server/utils/bank";
import { reportYear } from "#core/server/utils/past-report";
import { bringForward, readIntoBooks } from "#core/server/utils/past-into-books";

const body = z
  .object({
    orgId: z.string().min(1),
    clientKey: z.string().min(8).max(90),
    unitIds: z.array(z.string().min(1)).min(1).max(500).nullable().optional(),
    documentId: z.string().nullable().optional(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  const year = reportYear(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the list." });
  const b = parsed.data;
  const orgId = await bankOrgId(event, b.orgId);
  const r = await readIntoBooks(event, orgId, year, { need: "canUpload", doing: "Bringing balances forward", write: true });
  return bringForward(event, r, year, { clientKey: b.clientKey, unitIds: b.unitIds ?? null, documentId: b.documentId ?? null });
});
