/**
 * PATCH /api/org/spaces/maps/:id — { orgId|slug, title?, kind?, gridRows?,
 * gridColumns? }: edit a map (docs/spec-spaces.md, "Maps").
 *
 *   title  required, at most 120 characters.
 *   kind   floor plan or grid; refused while any space is placed on it (a
 *          pin means nothing on a grid, a cell nothing on a plan): clear the
 *          places first.
 *   grid   1–40 rows and columns; refused when it would leave a placed cell
 *          outside, with the spaces at fault listed.
 *
 * Another community's map is a 404. Who: whoever runs spaces. One read.
 */
import { updateItem } from "@directus/sdk";
import { checkMapTitle, isGridSize, mapKindOf, MAX_SPACE_MAP_TITLE_LENGTH, placementOf, refId } from "#core/shared/spaces/records";
import { mapOut, mapSpacesOut, startsOnBySpace } from "#core/shared/spaces/view";
import { openAssignmentsSpec, readSpacesAs, refuseSpaces, spaceMapSpec, spaceParam, spacesOrgId, spacesSpec } from "#core/server/utils/space-reads";
import { requireRunsSpaces } from "#core/server/utils/space-access";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const id = spaceParam(event);
  const orgId = await spacesOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const { viewer, rows } = await readSpacesAs(event, orgId, { map: spaceMapSpec(orgId, id), spaces: spacesSpec(orgId), open: openAssignmentsSpec(orgId) });
  requireRunsSpaces(viewer, "Editing maps");
  const map = rows.map?.[0];
  if (!map) refuseSpaces(404, "No such map in this community.", "not_found");
  const onMap = (rows.spaces ?? []).filter((s) => refId(s.map) === id);
  const placed = onMap.filter((s) => placementOf(s).kind !== "none");

  const patch: Record<string, unknown> = {};
  if (raw?.title !== undefined) {
    const title = checkMapTitle(raw.title);
    if (title.ok === false) refuseSpaces(400, title.reason === "empty" ? "Give the map a title." : `A map's title is at most ${MAX_SPACE_MAP_TITLE_LENGTH} characters.`, `title_${title.reason}`);
    if (title.value !== map.title) patch.title = title.value;
  }
  const kind = raw?.kind !== undefined ? mapKindOf(raw.kind) : mapKindOf(map.kind);
  if (!kind) refuseSpaces(400, "A map is a floor plan or a grid.", "bad_kind");
  if (kind !== map.kind) {
    if (placed.length) refuseSpaces(409, "Spaces are placed on this map. Clear their places before changing its kind.", "placed");
    patch.kind = kind;
  }
  if (kind === "grid") {
    const rowsN = raw?.gridRows !== undefined ? raw.gridRows : map.grid_rows;
    const colsN = raw?.gridColumns !== undefined ? raw.gridColumns : map.grid_columns;
    if (!isGridSize(rowsN) || !isGridSize(colsN)) refuseSpaces(400, "A grid has 1 to 40 rows and 1 to 40 columns.", "bad_grid");
    const outside = placed.filter((s) => {
      const p = placementOf(s);
      return p.kind === "cell" && (p.row > rowsN || p.column > colsN);
    });
    if (outside.length) {
      const labels = outside.map((s) => String(s.label ?? ""));
      refuseSpaces(409, `That would leave ${labels.join(", ")} outside the grid. Move them first.`, "cells_outside", { labels });
    }
    if (rowsN !== map.grid_rows) patch.grid_rows = rowsN;
    if (colsN !== map.grid_columns) patch.grid_columns = colsN;
  } else if (kind !== map.kind) {
    patch.grid_rows = null;
    patch.grid_columns = null;
  }

  if (Object.keys(patch).length) {
    await getTypedDirectus().request(updateItem("hoa_space_maps" as any, id, patch as any, { fields: ["id"] } as any));
  }
  return { map: mapOut({ ...map, ...patch }, mapSpacesOut(onMap, viewer, startsOnBySpace(rows.open))) };
});
