/**
 * DELETE /api/org/spaces/types/:id?orgId=…|slug=… — delete a type no space
 * uses (docs/spec-spaces.md, "Routes"; Decided 5). One in use is refused with
 * 409 `in_use`: archive it instead, so its spaces keep it. Another
 * community's type is a 404. Who: whoever runs spaces. The count rides with
 * the role context: one request.
 */
import { deleteItem } from "@directus/sdk";
import { SPACE_TYPE_REFUSAL_TEXT, decideSpaceTypeDelete } from "#core/shared/spaces/types";
import { readSpacesAs, refuseSpaces, spaceCountOf, spaceParam, spaceTypesSpec, spacesOrgId } from "#core/server/utils/space-reads";
import { requireRunsSpaces } from "#core/server/utils/space-access";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const id = spaceParam(event);
  const orgId = await spacesOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer, rows } = await readSpacesAs(event, orgId, {
    types: spaceTypesSpec(orgId),
    using: { collection: "hoa_spaces", count: "*", filter: { organization: { _eq: orgId }, type: { _eq: id } } },
  });
  requireRunsSpaces(viewer, "Editing the space types");
  if (!(rows.types ?? []).some((t) => String(t.id) === id)) refuseSpaces(404, SPACE_TYPE_REFUSAL_TEXT.not_found, "not_found");

  const decision = decideSpaceTypeDelete(spaceCountOf(rows.using));
  if (decision.ok === false) refuseSpaces(409, SPACE_TYPE_REFUSAL_TEXT.in_use, "in_use");
  await getTypedDirectus().request(deleteItem("hoa_space_types" as any, id));
  return { deleted: id };
});
