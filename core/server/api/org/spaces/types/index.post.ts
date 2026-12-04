/**
 * POST /api/org/spaces/types — { orgId|slug, label, icon? }: add a type at the
 * end of the community's list (docs/spec-spaces.md, "Routes"; Decided 5). The
 * label is trimmed, 1–60 characters, unique in the community with case
 * ignored (archived ones included); the icon one of SPACE_TYPE_ICONS; at most
 * 20 active (core/shared/spaces/types.ts). A community with none is seeded
 * first, so adding before anyone read the list does not lose the defaults.
 * Who: whoever runs spaces.
 */
import { createItem } from "@directus/sdk";
import { SPACE_TYPE_REFUSAL_TEXT, decideSpaceTypeAdd } from "#core/shared/spaces/types";
import { typeOut } from "#core/shared/spaces/view";
import { SPACE_TYPE_FIELDS, readSpacesAs, refuseSpaces, spaceTypesSpec, spacesOrgId } from "#core/server/utils/space-reads";
import { requireRunsSpaces } from "#core/server/utils/space-access";
import { ensureSpaceTypes } from "#core/server/utils/space-type-seed";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = await spacesOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const { viewer, rows } = await readSpacesAs(event, orgId, { types: spaceTypesSpec(orgId) });
  requireRunsSpaces(viewer, "Editing the space types");

  const existing = await ensureSpaceTypes(orgId, rows.types);
  const check = decideSpaceTypeAdd({ label: raw?.label, icon: raw?.icon }, existing);
  if (check.ok === false) {
    refuseSpaces(check.reason === "duplicate" || check.reason === "too_many" ? 409 : 400, SPACE_TYPE_REFUSAL_TEXT[check.reason], check.reason);
  }
  const sort = existing.reduce((m, t) => Math.max(m, Number(t.sort) || 0), 0) + 1;
  const row = { organization: orgId, label: check.label, icon: check.icon, sort, archived: false };
  const created: any = await getTypedDirectus().request(createItem("hoa_space_types" as any, row as any, { fields: [...SPACE_TYPE_FIELDS] } as any));
  return { type: typeOut({ ...row, id: created?.id }) };
});
