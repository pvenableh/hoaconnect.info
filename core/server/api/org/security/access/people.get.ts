/**
 * GET /api/org/security/access/people?orgId|slug&cursor
 * (docs/spec-connections.md, "Routes"): the people the access system knows,
 * a page at a time (`next` is the following page's cursor, or null).
 *
 * Who: admins and the `security` area (404 to anyone else); the `security`
 * module; the `connection_access` add-on (402). Read through the 30-second
 * list cache; logs `people_list` before answering, on a cache hit too.
 *
 * Each person carries `link` (docs/spec-connections.md, "Units and members"):
 * the community's unit, the member matched by email (admins only) and flags.
 */
import { accessConnectionOut, accessList, logAccessView, readAccessAs } from "#core/server/connections/access-routes";
import { refuseConnection } from "#core/server/connections/admin";
import { linkPerson } from "#core/shared/connections/roster";

export default defineEventHandler(async (event) => {
  const caller = await readAccessAs(event, { roster: true });
  const raw = getQuery(event).cursor;
  if (raw !== undefined && raw !== "" && (typeof raw !== "string" || raw.length > 64)) refuseConnection(400, "bad_filter");
  const cursor = typeof raw === "string" && raw ? raw : null;

  const page = await accessList(caller, "people", { cursor }, (a) => a.listPeople({ cursor }));
  await logAccessView(caller, "people_list");
  const roster = caller.roster!;
  const people = page.items.map((p) => ({ ...p, link: linkPerson(p, roster, { withMember: caller.admin }) }));
  return { connection: accessConnectionOut(caller.row), people, next: page.next };
});
