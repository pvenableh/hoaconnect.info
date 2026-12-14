/**
 * POST /api/org/past-books/lines/bulk — label many past rows in one request
 * (docs/spec-past-books.md §4, §13), at most 500:
 *
 *   { orgId, rows: [{ rowId, lines }], replaceParty? }   each row its own lines
 *   { orgId, rowIds, label, replaceParty? }              one line, the whole row, on each
 *
 * Every row is checked before anything is written; one refusal (named, with
 * its reason) writes nothing. The writes are one delete, one create and the
 * party writer, however many rows. Confirming suggestions (Split by Fund, the
 * assistant) is this route with the suggested lines.
 * Who: as labelling.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { refusePast } from "#core/server/utils/past-books";
import { labelRows, lineFrom, linesFrom, type LabelItem } from "#core/server/utils/past-lines";

export default defineEventHandler(async (event) => {
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await bankOrgId(event, body.orgId);
  let items: LabelItem[];
  if (Array.isArray(body.rows)) {
    items = body.rows.map((r: any) => ({ rowId: String(r?.rowId ?? ""), lines: linesFrom(r?.lines) }));
  } else if (Array.isArray(body.rowIds)) {
    const { amountCents: _whole, ...whole } = lineFrom({ ...(body.label ?? {}), amount: 0 });
    items = body.rowIds.map((id: unknown) => ({ rowId: String(id ?? ""), whole }));
  } else {
    return refusePast(400, "no_rows", "Choose the rows to label.");
  }
  const { rows, remembered } = await labelRows(event, orgId, items, { replaceParty: body.replaceParty === true });
  return { rows, remembered };
});
