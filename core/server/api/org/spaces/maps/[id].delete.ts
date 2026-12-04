/**
 * DELETE /api/org/spaces/maps/:id?orgId=…|slug=… — delete a map
 * (docs/spec-spaces.md, "Routes"). Its spaces stay, on no map, their places
 * cleared (one write); its image is deleted and its bytes given back to the
 * community's storage. Another community's map is a 404. Who: whoever runs
 * spaces. One read.
 */
import { deleteItem, updateItems } from "@directus/sdk";
import { refId } from "#core/shared/spaces/records";
import { readSpacesAs, refuseSpaces, spaceMapSpec, spaceParam, spacesOrgId } from "#core/server/utils/space-reads";
import { requireRunsSpaces } from "#core/server/utils/space-access";
import { removeSpaceMapFiles } from "#core/server/utils/space-files";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const id = spaceParam(event);
  const orgId = await spacesOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer, rows } = await readSpacesAs(event, orgId, {
    map: spaceMapSpec(orgId, id),
    onMap: { collection: "hoa_spaces", filter: { organization: { _eq: orgId }, map: { _eq: id } }, fields: ["id"], limit: -1 },
  });
  requireRunsSpaces(viewer, "Deleting maps");
  const map = rows.map?.[0];
  if (!map) refuseSpaces(404, "No such map in this community.", "not_found");

  const directus = getTypedDirectus();
  const spaceIds = (rows.onMap ?? []).map((s) => String(s.id));
  if (spaceIds.length) {
    await directus.request(
      updateItems("hoa_spaces" as any, spaceIds, { map: null, pin_x: null, pin_y: null, grid_row: null, grid_column: null } as any, { fields: ["id"] } as any)
    );
  }
  await directus.request(deleteItem("hoa_space_maps" as any, id));
  if (refId(map.image)) await removeSpaceMapFiles(orgId, [map.image]);
  return { deleted: id, spacesMoved: spaceIds.length };
});
