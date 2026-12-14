/**
 * POST /api/org/past-books/helpers — { orgId, memberId, level, days?, acknowledged }
 * (docs/spec-past-books.md §15 PB.11): time-limited access to Past Years for
 * an active member. `level`: `read_note` or `suggest`; `days` 60 unless set
 * (1–365); `acknowledged`: the warning that a helper sees other owners'
 * payments was shown. A member not yet active (invited, pending), archived or
 * with no login is refused: a grant never invites or emails anyone. Logged
 * under the granter's name.
 *
 * Who: admins, the President, the Treasurer and the Secretary; a property
 * manager once the board allows it.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { grantHelper } from "#core/server/utils/past-helpers";

export default defineEventHandler(async (event) => {
  const body = (await readBody(event).catch(() => null)) ?? {};
  return grantHelper(event, await bankOrgId(event, body.orgId), body);
});
