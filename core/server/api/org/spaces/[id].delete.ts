/**
 * DELETE /api/org/spaces/:id?orgId=…|slug=… — delete a space that was never
 * assigned (docs/spec-spaces.md, "Routes"). One with any history is the
 * community's record of who had it: refused with 409 `has_history`, and the
 * page offers to mark it out of service instead. Another community's space is
 * a 404. Who: whoever runs spaces. One read.
 */
import { deleteItem } from "@directus/sdk";
import { decideSpaceDelete } from "#core/shared/spaces/records";
import { readSpacesAs, refuseSpaces, spaceCountOf, spaceHistoryCountSpec, spaceParam, spaceSpec, spacesOrgId } from "#core/server/utils/space-reads";
import { requireRunsSpaces } from "#core/server/utils/space-access";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const id = spaceParam(event);
  const orgId = await spacesOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer, rows } = await readSpacesAs(event, orgId, { space: spaceSpec(orgId, id), history: spaceHistoryCountSpec(orgId, id) });
  requireRunsSpaces(viewer, "Deleting spaces");
  if (!rows.space?.[0]) refuseSpaces(404, "No such space in this community.", "not_found");

  const decision = decideSpaceDelete(spaceCountOf(rows.history));
  if (decision.ok === false) {
    refuseSpaces(409, "This space has been assigned before, and its history is the community's record. Mark it out of service instead.", "has_history");
  }
  await getTypedDirectus().request(deleteItem("hoa_spaces" as any, id));
  return { deleted: id };
});
