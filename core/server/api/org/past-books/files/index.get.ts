/** GET /api/org/past-books/files?orgId — every document on the community's past bank rows (docs/spec-transaction-files.md §4). */
import { bankOrgId } from "#core/server/utils/bank";
import { listFiles } from "#core/server/utils/transaction-files";

export default defineEventHandler(async (event) => listFiles(event, await bankOrgId(event, getQuery(event).orgId)));
