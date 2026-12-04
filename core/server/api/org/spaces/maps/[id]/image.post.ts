/**
 * POST /api/org/spaces/maps/:id/image — multipart: `orgId` (or `slug`),
 * `file` (docs/spec-spaces.md, "Maps"): a floor plan's image.
 *
 * JPEG, PNG or WebP (a PDF page is rendered to an image in the browser
 * first), at most 10 MB as sent, its long edge capped at 2400 and re-encoded
 * (image-optimize.ts), stored as a space-map record file (Records › Spaces,
 * `record-space-map`) under a neutral name and counted toward the community's
 * storage. The map's `width` and `height` become the stored image's pixels.
 * A previous image is deleted and its bytes given back. Pins are shares of
 * the image, so they stay where they were on a resized plan.
 *
 * Served only through the asset proxy (`mayOpenSpaceMapFile`). A grid takes
 * no image (409). Who: whoever runs spaces.
 */
import { updateItem } from "@directus/sdk";
import { mapKindOf, refId } from "#core/shared/spaces/records";
import { mapOut } from "#core/shared/spaces/view";
import { readSpacesAs, refuseSpaces, spaceMapSpec, spaceParam, spacesOrgId } from "#core/server/utils/space-reads";
import { requireRunsSpaces } from "#core/server/utils/space-access";
import { removeSpaceMapFiles, storeSpaceMapImage } from "#core/server/utils/space-files";

export default defineEventHandler(async (event) => {
  const parts = (await readMultipartFormData(event)) ?? [];
  const field = (name: string) => parts.find((p) => p.name === name && !p.filename)?.data.toString("utf8").trim() ?? "";
  const id = spaceParam(event);
  const orgId = await spacesOrgId({ orgId: field("orgId") || undefined, slug: field("slug") || undefined });
  const { viewer, rows, userId } = await readSpacesAs(event, orgId, { map: spaceMapSpec(orgId, id) });
  requireRunsSpaces(viewer, "Uploading a map");
  const map = rows.map?.[0];
  if (!map) refuseSpaces(404, "No such map in this community.", "not_found");
  if (mapKindOf(map.kind) !== "floor_plan") refuseSpaces(409, "A grid has no image. Make it a floor plan first.", "grid");

  const stored = await storeSpaceMapImage(orgId, userId, parts.find((p) => p.name === "file" && p.filename));
  const patch = { image: stored.id, width: stored.width, height: stored.height };
  try {
    await getTypedDirectus().request(updateItem("hoa_space_maps" as any, id, patch as any, { fields: ["id"] } as any));
  } catch (e) {
    // Nothing names the new file, so nothing would ever show or remove it.
    await removeSpaceMapFiles(orgId, [{ id: stored.id, filesize: stored.bytes }]);
    throw e;
  }
  if (refId(map.image) && refId(map.image) !== stored.id) await removeSpaceMapFiles(orgId, [map.image]);
  return { map: mapOut({ ...map, ...patch }, []), image: { id: stored.id, type: stored.type, width: stored.width, height: stored.height } };
});
