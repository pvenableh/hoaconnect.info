/**
 * PATCH /api/org/spaces/types/:id — { orgId|slug, label?, icon?, archived? }:
 * rename, re-icon, archive or unarchive one of the community's types
 * (docs/spec-spaces.md, "Routes"; Decided 5). A rename follows the label
 * rules (it may keep its own label, with another case); unarchiving is
 * refused when 20 are already active. Archiving keeps the type on its spaces
 * and stops offering it for new ones. Another community's type is a 404.
 * Who: whoever runs spaces.
 */
import { updateItem } from "@directus/sdk";
import { SPACE_TYPE_REFUSAL_TEXT, checkSpaceTypeIcon, checkSpaceTypeLabel, decideSpaceTypeUnarchive } from "#core/shared/spaces/types";
import { typeOut } from "#core/shared/spaces/view";
import { SPACE_TYPE_FIELDS, readSpacesAs, refuseSpaces, spaceParam, spaceTypesSpec, spacesOrgId } from "#core/server/utils/space-reads";
import { requireRunsSpaces } from "#core/server/utils/space-access";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const id = spaceParam(event);
  const orgId = await spacesOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const { viewer, rows } = await readSpacesAs(event, orgId, { types: spaceTypesSpec(orgId) });
  requireRunsSpaces(viewer, "Editing the space types");

  const existing = rows.types ?? [];
  const row = existing.find((t) => String(t.id) === id);
  if (!row) refuseSpaces(404, SPACE_TYPE_REFUSAL_TEXT.not_found, "not_found");

  const patch: Record<string, unknown> = {};
  if (raw?.label !== undefined) {
    const check = checkSpaceTypeLabel(raw.label, existing, id);
    if (check.ok === false) refuseSpaces(check.reason === "duplicate" ? 409 : 400, SPACE_TYPE_REFUSAL_TEXT[check.reason], check.reason);
    if (check.label !== row.label) patch.label = check.label;
  }
  if (raw?.icon !== undefined) {
    const check = checkSpaceTypeIcon(raw.icon);
    if (check.ok === false) refuseSpaces(400, SPACE_TYPE_REFUSAL_TEXT.bad_icon, "bad_icon");
    if (check.icon !== (row.icon ?? null)) patch.icon = check.icon;
  }
  if (raw?.archived !== undefined) {
    if (typeof raw.archived !== "boolean") refuseSpaces(400, "archived is true or false.", "bad_archived");
    if (raw.archived === false) {
      const ok = decideSpaceTypeUnarchive(id, existing);
      if (ok.ok === false) refuseSpaces(409, SPACE_TYPE_REFUSAL_TEXT[ok.reason], ok.reason);
    }
    if (raw.archived !== (row.archived === true)) patch.archived = raw.archived;
  }

  if (Object.keys(patch).length) {
    await getTypedDirectus().request(updateItem("hoa_space_types" as any, id, patch as any, { fields: [...SPACE_TYPE_FIELDS] } as any));
  }
  return { type: typeOut({ ...row, ...patch }) };
});
