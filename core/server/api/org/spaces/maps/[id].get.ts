/**
 * GET /api/org/spaces/maps/:id?orgId=…|slug=… — one map with its spaces
 * (docs/spec-spaces.md, "Maps"; Decided 2): as the list gives it. A member
 * opens only a map holding one of their spaces; any other map answers as a
 * map that does not exist (404). One request.
 */
import { canSeeMap } from "#core/shared/spaces/access";
import { refId } from "#core/shared/spaces/records";
import { mapOut, mapSpacesOut, startsOnBySpace } from "#core/shared/spaces/view";
import { openAssignmentsSpec, readSpacesAs, refuseSpaces, spaceMapSpec, spaceParam, spacesOrgId, spacesSpec } from "#core/server/utils/space-reads";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const id = spaceParam(event);
  const orgId = await spacesOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer, rows } = await readSpacesAs(event, orgId, { map: spaceMapSpec(orgId, id), spaces: spacesSpec(orgId), open: openAssignmentsSpec(orgId) });
  const map = rows.map?.[0];
  const spaces = rows.spaces ?? [];
  if (!map || !canSeeMap(id, spaces, viewer)) refuseSpaces(404, "No such map in this community.", "not_found");
  return { map: mapOut(map, mapSpacesOut(spaces.filter((s) => refId(s.map) === id), viewer, startsOnBySpace(rows.open))), canRun: viewer.runs };
});
