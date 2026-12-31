/**
 * GET /api/org/past-books/questions/people?orgId — who can be asked: the active
 * members who can open Past Years today, in groups.
 *
 * Who: askers only (admins, the President, the Treasurer, the Secretary).
 */
import { bankOrgId } from "#core/server/utils/bank";
import { listAskable } from "#core/server/utils/past-questions";

export default defineEventHandler(async (event) => listAskable(event, await bankOrgId(event, getQuery(event).orgId)));
