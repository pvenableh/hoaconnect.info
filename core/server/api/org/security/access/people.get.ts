/**
 * GET /api/org/security/access/people?orgId|slug&cursor
 * (docs/spec-connections.md, "Routes"): the people the access system knows,
 * a page at a time (`next` is the following page's cursor, or null).
 *
 * Who: admins and the `security` area (404 to anyone else); the `security`
 * module; the `connection_access` add-on (402). Read through the 30-second
 * list cache; logs `people_list` before answering, on a cache hit too.
 */
import { accessConnectionOut, accessList, logAccessView, readAccessAs } from "#core/server/connections/access-routes";
import { refuseConnection } from "#core/server/connections/admin";

export default defineEventHandler(async (event) => {
  const caller = await readAccessAs(event);
  const raw = getQuery(event).cursor;
  if (raw !== undefined && raw !== "" && (typeof raw !== "string" || raw.length > 64)) refuseConnection(400, "bad_filter");
  const cursor = typeof raw === "string" && raw ? raw : null;

  const page = await accessList(caller, "people", { cursor }, (a) => a.listPeople({ cursor }));
  await logAccessView(caller, "people_list");
  return { connection: accessConnectionOut(caller.row), people: page.items, next: page.next };
});
