/**
 * GET /api/org/past-books/helpers?orgId — Past Years' Helpers section
 * (docs/spec-past-books.md §15 PB.11): every grant with where it stands, the
 * active members who could be granted, the board's switch for property
 * managers, and the warning shown before granting.
 *
 * Who: admins, the President, the Treasurer and the Secretary; a property
 * manager once the board allows it. Before PB.11's schema: `ready: false`.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { listHelpers } from "#core/server/utils/past-helpers";

export default defineEventHandler(async (event) => listHelpers(event, await bankOrgId(event, getQuery(event).orgId)));
