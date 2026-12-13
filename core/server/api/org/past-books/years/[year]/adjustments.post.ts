/**
 * POST /api/org/past-books/years/:year/adjustments — { orgId, clientKey,
 * fundId, amount?, documentId? } (docs/spec-past-books.md §7.4, §9, PB.7).
 *
 * Ask for an Adjustment: one fund's opening adjustment from the worksheet's
 * fund figures, through 4.11's writer (`askOpeningAdjustment`): reason "From
 * bank statements, <year>", the year summary PDF filed in Records › Opening
 * balances as the document unless one is named, and the figures frozen in
 * `worksheet_snapshot` with `past_year`. `amount` (dollars) defaults to the
 * proposal. Guards and posting are 4.11's.
 *
 * Who: admins, the Treasurer and the Secretary; payments or funds; not while QuickBooks
 * leads; not the demo; the books open; the year before the start only.
 */
import { z } from "zod";
import { bankOrgId } from "#core/server/utils/bank";
import { reportYear } from "#core/server/utils/past-report";
import { askAdjustment, readIntoBooks } from "#core/server/utils/past-into-books";

const body = z
  .object({
    orgId: z.string().min(1),
    clientKey: z.string().min(8).max(100),
    fundId: z.string().min(1, "Pick the fund."),
    amount: z.number().finite().min(-10_000_000).max(10_000_000).nullable().optional(),
    documentId: z.string().nullable().optional(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  const year = reportYear(event);
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the form." });
  const b = parsed.data;
  const orgId = await bankOrgId(event, b.orgId);
  const r = await readIntoBooks(event, orgId, year, { need: "canUpload", doing: "Asking for an adjustment", write: true });
  return askAdjustment(event, r, year, {
    clientKey: b.clientKey,
    fundId: b.fundId,
    amountCents: b.amount == null ? null : Math.round(b.amount * 100),
    documentId: b.documentId ?? null,
  });
});
