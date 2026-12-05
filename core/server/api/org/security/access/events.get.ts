/**
 * GET /api/org/security/access/events?orgId|slug&cursor&perPage&door&result
 * (docs/spec-connections.md, "Routes"): the community's door activity, newest
 * first, a page at a time. `door` is a door id from GET doors; `result` is
 * `granted`, `denied` or `motion`. `next` is the cursor of the following page, or null.
 *
 * Who: admins and the `security` area (404 to anyone else); the `security`
 * module; the `connection_access` add-on (402). Read through the 30-second
 * list cache; logs `event_list` before answering, on a cache hit too.
 *
 * Each event carries `unit`: the unit the door system files its person under,
 * matched to the community's (docs/spec-connections.md, "Units and members").
 * The person → unit map is read through the same cache, and only when the page
 * has someone on it.
 */
import { accessConnectionOut, accessList, logAccessView, readAccessAs } from "#core/server/connections/access-routes";
import { refuseConnection } from "#core/server/connections/admin";
import type { AccessEvent, AccessResult } from "#core/shared/connections/categories";
import { unitLinkOf, type LinkedAccessEvent } from "#core/shared/connections/roster";

const DEFAULT_PER_PAGE = 25;
const MAX_PER_PAGE = 100;
const ACCESS_RESULTS: readonly AccessResult[] = ["granted", "denied", "motion"];

function optionalString(v: unknown, max: number): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || v.length > max) refuseConnection(400, "bad_filter");
  return v;
}

export default defineEventHandler(async (event) => {
  // Who first: anyone who may not see door data gets the same 404, whatever they sent.
  const caller = await readAccessAs(event, { roster: true });
  const q = getQuery(event);
  const cursor = optionalString(q.cursor, 64);
  const door = optionalString(q.door, 120);
  const resultRaw = optionalString(q.result, 10);
  if (resultRaw && !ACCESS_RESULTS.includes(resultRaw as AccessResult)) refuseConnection(400, "bad_filter");
  const result = resultRaw as AccessResult | null;
  const n = q.perPage === undefined || q.perPage === "" ? DEFAULT_PER_PAGE : Number(q.perPage);
  if (!Number.isInteger(n) || n < 1) refuseConnection(400, "bad_filter");
  const perPage = Math.min(MAX_PER_PAGE, n);

  const page = await accessList(caller, "events", { cursor, perPage, door, result }, (a) => a.listEvents({ cursor, perPage, door, result }));
  // The filters again, in case a provider passed them over.
  const events = page.events.filter((e: AccessEvent) => (!door || e.doorId === door) && (!result || e.result === result));
  const units = events.some((e) => e.person)
    ? await accessList(caller, "units", {}, async (a) => (a.personUnits ? await a.personUnits() : {}))
    : {};
  const linked: LinkedAccessEvent[] = events.map((e) => ({ ...e, unit: e.person ? unitLinkOf(units[e.person.id], caller.roster!) : null }));
  await logAccessView(caller, "event_list");
  return { connection: accessConnectionOut(caller.row), events: linked, next: page.next };
});
