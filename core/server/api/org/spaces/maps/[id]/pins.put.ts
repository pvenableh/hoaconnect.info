/**
 * PUT /api/org/spaces/maps/:id/pins — { orgId|slug, placements: [{ spaceId,
 * placement }] }: every place on one map at once, so the editor saves one
 * request (docs/spec-spaces.md, "Maps").
 *
 * The list is the map's whole state: each named space (one of this
 * community's, named once) goes on this map at its placement (a pin on a
 * floor plan, a cell inside a grid, or none); a space on this map that the
 * list leaves out stays on the map, unplaced. Validated together: every
 * placement fits the map, and no two spaces share a cell. Only the spaces
 * whose map or place changed are written, in one request.
 *
 * Another community's map is a 404. Who: whoever runs spaces. One read.
 */
import * as sdk from "@directus/sdk";
import { cellClashes, checkPlacement, placementOf, refId, type Placement } from "#core/shared/spaces/records";
import { PLACEMENT_REFUSAL_TEXT, placementColumns, placementInput, samePlacement } from "#core/shared/spaces/input";
import { mapOut, mapSpacesOut, startsOnBySpace } from "#core/shared/spaces/view";
import { openAssignmentsSpec, readSpacesAs, refuseSpaces, spaceMapSpec, spaceParam, spacesOrgId, spacesSpec } from "#core/server/utils/space-reads";
import { requireRunsSpaces } from "#core/server/utils/space-access";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const id = spaceParam(event);
  const orgId = await spacesOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const { viewer, rows } = await readSpacesAs(event, orgId, { map: spaceMapSpec(orgId, id), spaces: spacesSpec(orgId), open: openAssignmentsSpec(orgId) });
  requireRunsSpaces(viewer, "Placing spaces");
  const map = rows.map?.[0];
  if (!map) refuseSpaces(404, "No such map in this community.", "not_found");

  const spaces = rows.spaces ?? [];
  const byId = new Map(spaces.map((s) => [String(s.id), s]));
  const list: unknown = raw?.placements;
  if (!Array.isArray(list)) refuseSpaces(400, "Send the map's placements as a list.", "bad_placements");

  const wanted = new Map<string, Placement>();
  const unknown: string[] = [];
  for (const item of list as any[]) {
    const spaceId = typeof item?.spaceId === "string" ? item.spaceId : "";
    if (!byId.has(spaceId)) {
      unknown.push(spaceId);
      continue;
    }
    if (wanted.has(spaceId)) refuseSpaces(400, "Each space is placed once.", "listed_twice", { spaceId });
    const placement = placementInput(item?.placement);
    if (!placement) refuseSpaces(400, PLACEMENT_REFUSAL_TEXT.bad_placement, "bad_placement", { spaceId });
    const check = checkPlacement(map, placement);
    if (check.ok === false) refuseSpaces(400, PLACEMENT_REFUSAL_TEXT[check.reason], check.reason, { spaceId });
    wanted.set(spaceId, placement);
  }
  if (unknown.length) refuseSpaces(400, "Some of those are not this community's spaces.", "unknown_space");

  // The map after the save: the listed places, and every other space of the map unplaced.
  const after = new Map<string, Placement>(wanted);
  for (const s of spaces) if (refId(s.map) === id && !after.has(String(s.id))) after.set(String(s.id), { kind: "none" });
  const clashes = cellClashes(
    [...after].flatMap(([spaceId, p]) => (p.kind === "cell" ? [{ spaceId, row: p.row, column: p.column }] : []))
  );
  if (clashes.length) {
    const labels = clashes.map((c) => String(byId.get(c)?.label ?? ""));
    refuseSpaces(409, `${PLACEMENT_REFUSAL_TEXT.clash} ${labels.join(", ")}.`, "clash", { labels });
  }

  const changed = [...after]
    .filter(([spaceId, p]) => {
      const s = byId.get(spaceId)!;
      return refId(s.map) !== id || !samePlacement(placementOf(s), p);
    })
    .map(([spaceId, p]) => ({ id: spaceId, map: id, ...placementColumns(p) }));
  if (changed.length) await getTypedDirectus().request((sdk as any).updateItemsBatch("hoa_spaces", changed));

  const updated = spaces.map((s) => {
    const c = changed.find((x) => x.id === String(s.id));
    return c ? { ...s, ...c, map: { id, title: map.title } } : s;
  });
  return {
    map: mapOut(map, mapSpacesOut(updated.filter((s) => refId(s.map) === id), viewer, startsOnBySpace(rows.open))),
    changed: changed.length,
  };
});
