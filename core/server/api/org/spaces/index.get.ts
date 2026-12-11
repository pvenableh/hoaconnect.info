/**
 * GET /api/org/spaces?orgId=…|slug=…[&type=…&map=…&status=…&unit=…&q=…&mine=1] —
 * the community's spaces (docs/spec-spaces.md, "Routes").
 *
 *   member  the spaces currently assigned to a unit they currently occupy:
 *           label, type, member note, map, placement, their unit, the
 *           current assignment's start and the unit's vehicles on it.
 *           Nothing of any other space, not even how many there are; the
 *           filters are not read.
 *   runner  every space, with type, map, placement, status, the current
 *           unit's number, the current start and how many of the unit's
 *           vehicles use it; filtered by `type` (an id,
 *           or "none"), `map` (an id, or "none"), `status`, `unit` (an id) and
 *           `q` (label or unit number, case ignored).
 *
 * `mine=1` answers a runner as a member: only their own units' spaces (the
 * resident home's "Your spaces").
 *
 * Sorted by label as people read them ("P-2" before "P-10"). One request:
 * the spaces, the open assignments and the vehicles on spaces ride with the
 * role context. A vehicle counts only while its unit holds the space
 * (vehicles.ts `vehiclesBySpace`).
 */
import { spaceStatusOf } from "#core/shared/spaces/records";
import { byLabel, runnerSpaceOut, spaceOutFor, startsOnBySpace, type RunnerSpaceOut, type SpaceOut } from "#core/shared/spaces/view";
import { vehiclesBySpace } from "#core/shared/spaces/vehicles";
import { openAssignmentsSpec, readSpacesAs, spaceText, spaceVehiclesSpec, spacesOrgId, spacesSpec } from "#core/server/utils/space-reads";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const orgId = await spacesOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer, rows } = await readSpacesAs(event, orgId, {
    spaces: spacesSpec(orgId),
    open: openAssignmentsSpec(orgId),
    vehicles: spaceVehiclesSpec(orgId),
  });
  const startsOn = startsOnBySpace(rows.open);
  const vehicles = vehiclesBySpace(rows.vehicles, rows.spaces);

  if (!viewer.runs || q.mine === "1") {
    const self = { ...viewer, runs: false };
    const spaces = (rows.spaces ?? []).map((s) => spaceOutFor(s, self, startsOn, vehicles)).filter((s): s is SpaceOut => !!s);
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

  const spaces = (rows.spaces ?? []).map((s) => runnerSpaceOut(s, startsOn, vehicles)).filter(keep).sort(byLabel);
  return { spaces, canRun: true, query: { type, map, status, unit, q: needle || null } };
});
