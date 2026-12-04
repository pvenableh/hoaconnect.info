/**
 * GET /api/org/spaces?orgId=…|slug=…[&type=…&map=…&status=…&unit=…&q=…] —
 * the community's spaces (docs/spec-spaces.md, "Routes").
 *
 *   member  the spaces currently assigned to a unit they currently occupy:
 *           label, type, member note, map, placement, their unit and the
 *           current assignment's start. Nothing of any other space, not even
 *           how many there are; the filters are not read.
 *   runner  every space, with type, map, placement, status, the current
 *           unit's number and the current start; filtered by `type` (an id,
 *           or "none"), `map` (an id, or "none"), `status`, `unit` (an id) and
 *           `q` (label or unit number, case ignored).
 *
 * Sorted by label as people read them ("P-2" before "P-10"). One request:
 * the spaces and the open assignments ride with the role context.
 * (Vehicles on each space come with step 3, when hoa_vehicles.space exists.)
 */
import { spaceStatusOf } from "#core/shared/spaces/records";
import { byLabel, runnerSpaceOut, spaceOutFor, startsOnBySpace, type RunnerSpaceOut, type SpaceOut } from "#core/shared/spaces/view";
import { openAssignmentsSpec, readSpacesAs, spaceText, spacesOrgId, spacesSpec } from "#core/server/utils/space-reads";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const orgId = await spacesOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer, rows } = await readSpacesAs(event, orgId, { spaces: spacesSpec(orgId), open: openAssignmentsSpec(orgId) });
  const startsOn = startsOnBySpace(rows.open);

  if (!viewer.runs) {
    const spaces = (rows.spaces ?? []).map((s) => spaceOutFor(s, viewer, startsOn)).filter((s): s is SpaceOut => !!s);
    return { spaces: spaces.sort(byLabel), canRun: false };
  }

  const type = spaceText(q.type) || null;
  const map = spaceText(q.map) || null;
  const status = spaceText(q.status) ? spaceStatusOf(spaceText(q.status)) : null;
  if (spaceText(q.status) && !status) throw createError({ statusCode: 400, statusMessage: "status is available, assigned or out_of_service." });
  const unit = spaceText(q.unit) || null;
  const needle = (spaceText(q.q) ?? "").toLocaleLowerCase("en-US");

  const keep = (s: RunnerSpaceOut) =>
    (!type || (type === "none" ? !s.type.id : s.type.id === type)) &&
    (!map || (map === "none" ? !s.map : s.map?.id === map)) &&
    (!status || s.status === status) &&
    (!unit || s.unit?.id === unit) &&
    (!needle ||
      s.label.toLocaleLowerCase("en-US").includes(needle) ||
      (s.unit?.unit_number ?? "").toLocaleLowerCase("en-US").includes(needle));

  const spaces = (rows.spaces ?? []).map((s) => runnerSpaceOut(s, startsOn)).filter(keep).sort(byLabel);
  return { spaces, canRun: true, query: { type, map, status, unit, q: needle || null } };
});
