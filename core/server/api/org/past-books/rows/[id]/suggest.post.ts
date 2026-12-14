/**
 * POST /api/org/past-books/rows/:id/suggest — { orgId, lines } (docs/spec-past-books.md
 * §15 PB.11): a past books helper at the suggest level labels a row as a
 * suggestion (`suggested_from: helper`, the helper named). It counts nowhere
 * until someone who may confirm it does (POST rows/:id/confirm, PB.11a). A row already
 * labelled is refused; a closed year refuses. Logged under the helper's name.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { logHelperSuggestions } from "#core/server/utils/past-helpers";
import { labelRows, linesFrom } from "#core/server/utils/past-lines";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await bankOrgId(event, body.orgId);
  const res = await labelRows(event, orgId, [{ rowId: id, lines: linesFrom(body.lines) }], { suggest: true });
  await logHelperSuggestions(orgId, res.viewer, res.members, res.written);
  return { row: res.rows[0] };
});
