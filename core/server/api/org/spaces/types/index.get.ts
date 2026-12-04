/**
 * GET /api/org/spaces/types?orgId=…|slug=… — the community's space types
 * (docs/spec-spaces.md, "Routes"; Decided 5), every one, archived included
 * (old spaces still show theirs), in sort order. The first read that finds
 * none seeds the three defaults (space-type-seed.ts), safely under two first
 * reads at once. `offered` is what a new space may take: the active ones;
 * `icons` the icons a type may take. Who: anyone who sees the community's
 * spaces; `canEdit` for whoever runs them.
 */
import { SPACE_TYPE_ICONS, offeredSpaceTypes } from "#core/shared/spaces/types";
import { typeOut } from "#core/shared/spaces/view";
import { readSpacesAs, spaceTypesSpec, spacesOrgId } from "#core/server/utils/space-reads";
import { ensureSpaceTypes } from "#core/server/utils/space-type-seed";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const orgId = await spacesOrgId({ orgId: q.orgId, slug: q.slug });
  const { viewer, rows } = await readSpacesAs(event, orgId, { types: spaceTypesSpec(orgId) });
  const types = (await ensureSpaceTypes(orgId, rows.types)).map(typeOut);
  return {
    types,
    offered: offeredSpaceTypes(types).map((t) => t.id),
    icons: [...SPACE_TYPE_ICONS],
    canEdit: viewer.runs,
  };
});
