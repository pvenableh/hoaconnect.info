/**
 * POST /api/org/past-books/rows/:id/confirm — { orgId, lineIds, replaceParty? }
 * (docs/spec-past-books.md §11.1, PB.11a): confirm a past books helper's
 * suggestion as it stands. `lineIds` are the suggested lines the person saw; a
 * suggestion changed since is refused. The lines are read from the row, never
 * from the body, and keep the helper named.
 *
 * Who: admins, the President, the Treasurer and the Secretary; a property
 * manager once the board's switch is on (with or without the bookkeeper grant).
 * Then payments or funds, the QuickBooks lock, the demo's read only; a closed
 * year refuses.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { refusePast } from "#core/server/utils/past-books";
import { labelRows } from "#core/server/utils/past-lines";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await bankOrgId(event, body.orgId);
  if (!Array.isArray(body.lineIds) || !body.lineIds.length) refusePast(400, "bad_lines", "Send the suggestion's lines.");
  const res = await labelRows(event, orgId, [{ rowId: id, confirm: (body.lineIds as unknown[]).map(String) }], { replaceParty: body.replaceParty === true });
  return { row: res.rows[0], remembered: res.remembered };
});
