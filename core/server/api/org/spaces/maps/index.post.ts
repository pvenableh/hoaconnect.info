/**
 * POST /api/org/spaces/maps — { orgId|slug, title, kind, gridRows?,
 * gridColumns? }: add a map (docs/spec-spaces.md, "Maps"; Decided 1). A
 * floor plan gets its image afterwards (POST /maps/:id/image); a grid needs
 * its rows and columns, 1–40 each. At the end of the list. Who: whoever runs
 * spaces.
 */
import { createItem } from "@directus/sdk";
import { checkMapTitle, isGridSize, mapKindOf, MAX_SPACE_MAP_TITLE_LENGTH } from "#core/shared/spaces/records";
import { mapOut } from "#core/shared/spaces/view";
import { readSpacesAs, refuseSpaces, spaceMapsSpec, spacesOrgId } from "#core/server/utils/space-reads";
import { requireRunsSpaces } from "#core/server/utils/space-access";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = await spacesOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const { viewer, rows } = await readSpacesAs(event, orgId, { maps: spaceMapsSpec(orgId) });
  requireRunsSpaces(viewer, "Adding maps");

  const title = checkMapTitle(raw?.title);
  if (title.ok === false) refuseSpaces(400, title.reason === "empty" ? "Give the map a title." : `A map's title is at most ${MAX_SPACE_MAP_TITLE_LENGTH} characters.`, `title_${title.reason}`);
  const kind = mapKindOf(raw?.kind);
  if (!kind) refuseSpaces(400, "A map is a floor plan or a grid.", "bad_kind");
  let grid = { grid_rows: null as number | null, grid_columns: null as number | null };
  if (kind === "grid") {
    if (!isGridSize(raw?.gridRows) || !isGridSize(raw?.gridColumns)) refuseSpaces(400, "A grid has 1 to 40 rows and 1 to 40 columns.", "bad_grid");
    grid = { grid_rows: raw.gridRows, grid_columns: raw.gridColumns };
  }
  const sort = (rows.maps ?? []).reduce((m, x) => Math.max(m, Number(x.sort) || 0), 0) + 1;
  const row = { organization: orgId, title: title.value, kind, image: null, width: null, height: null, ...grid, sort };
  const created: any = await getTypedDirectus().request(createItem("hoa_space_maps" as any, row as any, { fields: ["id"] } as any));
  return { map: mapOut({ ...row, id: created?.id }, []) };
});
