/**
 * PUT /api/org/spaces/types/order — { orgId|slug, ids }: the community's
 * types, every one (archived included), in their new order
 * (docs/spec-spaces.md, "Routes"; Decided 5: reorder). Refused unless it
 * names exactly the community's types, once each. Only the rows whose place
 * changed are written, in one request. Who: whoever runs spaces.
 */
import * as sdk from "@directus/sdk";
import { readSpacesAs, refuseSpaces, spaceTypesSpec, spacesOrgId } from "#core/server/utils/space-reads";
import { requireRunsSpaces } from "#core/server/utils/space-access";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = await spacesOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const { viewer, rows } = await readSpacesAs(event, orgId, { types: spaceTypesSpec(orgId) });
  requireRunsSpaces(viewer, "Editing the space types");

  const existing = rows.types ?? [];
  const ids: unknown = raw?.ids;
  const known = new Set(existing.map((t) => String(t.id)));
  const valid =
    Array.isArray(ids) &&
    ids.length === known.size &&
    new Set(ids).size === ids.length &&
    ids.every((id) => typeof id === "string" && known.has(id));
  if (!valid) refuseSpaces(400, "The order has to name every type of this community, once each.", "bad_order");

  const current = new Map(existing.map((t) => [String(t.id), Number(t.sort)]));
  const moved = (ids as string[]).map((id, i) => ({ id, sort: i + 1 })).filter((t) => current.get(t.id) !== t.sort);
  if (moved.length) await getTypedDirectus().request((sdk as any).updateItemsBatch("hoa_space_types", moved));
  return { ids };
});
