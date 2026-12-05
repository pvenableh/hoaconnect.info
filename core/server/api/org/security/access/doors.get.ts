/**
 * GET /api/org/security/access/doors?orgId|slug (docs/spec-connections.md,
 * "Routes"): the doors (access points) of the community's access system, for
 * the Doors tab and the Activity tab's door filter.
 *
 * Who: admins and the `security` area (404 to anyone else); the `security`
 * module; the `connection_access` add-on (402). Read through the 30-second
 * list cache; logs `door_list` before answering, on a cache hit too.
 */
import { accessConnectionOut, accessList, logAccessView, readAccessAs } from "#core/server/connections/access-routes";

export default defineEventHandler(async (event) => {
  const caller = await readAccessAs(event);
  const doors = await accessList(caller, "doors", {}, (a) => a.listDoors());
  await logAccessView(caller, "door_list");
  return { connection: accessConnectionOut(caller.row), doors };
});
