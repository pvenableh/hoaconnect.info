/**
 * PUT /api/org/past-books/rows/:id/lines — { orgId, lines, replaceParty? }
 * (docs/spec-past-books.md §4, §13): set what a past bank row is. One line
 * labels it; several split it (a lump payment across months, homes or
 * funds). The lines replace the row's lines and add up to it to the cent.
 *
 * Lines that all name one home put that home on the row and remember the
 * bank's wording for it (the party writer the feed uses); a split across homes
 * leaves the row's home empty and remembers nothing.
 *
 * Who: admins, `money:enter`, the bookkeeper; then payments or funds, the
 * QuickBooks lock, the demo's read only. A helper's waiting suggestion is not
 * confirmed this way without `canConfirmHelper` (PB.11a). Only rows before the start, or
 * uploaded rows; a closed year refuses.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { labelRows, linesFrom } from "#core/server/utils/past-lines";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await bankOrgId(event, body.orgId);
  const res = await labelRows(event, orgId, [{ rowId: id, lines: linesFrom(body.lines) }], { replaceParty: body.replaceParty === true });
  // `rows` carries the other side of a transfer, labelled in the same write.
  return { row: res.rows.find((r) => r.id === id), rows: res.rows, remembered: res.remembered };
});
