/**
 * GET /api/org/spaces/:id?orgId=…|slug=… — one space (docs/spec-spaces.md,
 * "Routes"). A runner gets the row, its whole history, newest first, and the
 * vehicles on it. A member gets a space currently assigned to a unit they
 * occupy (label, type, member note, map, placement, since when, the unit's
 * vehicles on it) and nothing else: any other space
 * answers exactly as a space that does not exist (404), so a member cannot
 * tell another unit's space from no space. One request.
 */
import { canSeeSpaceHistory } from "#core/shared/spaces/access";
import { assignmentOut, spaceOutFor, startsOnBySpace } from "#core/shared/spaces/view";
import { vehiclesBySpace } from "#core/shared/spaces/vehicles";
import { readSpacesAs, refuseSpaces, spaceHistorySpec, spaceParam, spaceSpec, spaceVehiclesSpec, spacesOrgId } from "#core/server/utils/space-reads";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const id = spaceParam(event);
  const orgId = await spacesOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer, rows } = await readSpacesAs(event, orgId, {
    space: spaceSpec(orgId, id),
    history: spaceHistorySpec(orgId, id),
    vehicles: spaceVehiclesSpec(orgId, id),
  });
  const row = rows.space?.[0];
  const history = rows.history ?? [];
  const vehicles = vehiclesBySpace(rows.vehicles, row ? [row] : []);
  const space = row ? spaceOutFor(row, viewer, startsOnBySpace(history.filter((h) => !h.ends_on)), vehicles) : null;
  if (!space) refuseSpaces(404, "No such space in this community.", "not_found");
  if (!canSeeSpaceHistory(viewer)) return { space };
  return { space, history: history.map(assignmentOut), vehicles: [...(vehicles.get(id) ?? [])] };
});
