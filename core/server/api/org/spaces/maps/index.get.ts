/**
 * GET /api/org/spaces/maps?orgId=…|slug=… — the community's maps with their
 * spaces (docs/spec-spaces.md, "Maps"; Decided 2).
 *
 *   runner  every map, each with every space on it.
 *   member  only the maps holding one of their spaces. On each, their own
 *           spaces in full (label, type, member note, placement, since when)
 *           and every other PLACED space as a blank shape: its placement and
 *           nothing else, no id, in placement order. A member with no space
 *           on a map gets an empty list, which says nothing either.
 *
 * One request: the maps, the spaces and the open assignments ride with the
 * role context.
 */
import { canSeeMap } from "#core/shared/spaces/access";
import { refId } from "#core/shared/spaces/records";
import { mapOut, mapSpacesOut, startsOnBySpace } from "#core/shared/spaces/view";
import { openAssignmentsSpec, readSpacesAs, spaceMapsSpec, spacesOrgId, spacesSpec } from "#core/server/utils/space-reads";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const orgId = await spacesOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer, rows } = await readSpacesAs(event, orgId, { maps: spaceMapsSpec(orgId), spaces: spacesSpec(orgId), open: openAssignmentsSpec(orgId) });
  const spaces = rows.spaces ?? [];
  const startsOn = startsOnBySpace(rows.open);
  const maps = (rows.maps ?? [])
    .filter((m) => canSeeMap(String(m.id), spaces, viewer))
    .map((m) => mapOut(m, mapSpacesOut(spaces.filter((s) => refId(s.map) === String(m.id)), viewer, startsOn)));
  return { maps, canRun: viewer.runs };
});
