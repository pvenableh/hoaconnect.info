/**
 * POST /api/org/spaces/bulk — { orgId|slug, pattern?, labels?, typeId?,
 * mapId? }: add many spaces at once (docs/spec-spaces.md, "Routes"), from a
 * pattern ("P-1 … P-28") and/or pasted labels (core/shared/spaces/bulk.ts),
 * all of one type and on one map, unplaced, available, at the end of the
 * list.
 *
 * All or nothing: a label listed twice or already a space refuses the whole
 * request with 409 `duplicate` and the labels at fault, so the sheet can show
 * them; every label is created in ONE request (Directus serializes writes).
 * At most 500. Who: whoever runs spaces.
 */
import { createItems } from "@directus/sdk";
import { BULK_REFUSAL_TEXT, planBulkSpaces } from "#core/shared/spaces/bulk";
import { spaceTypeAllowed } from "#core/shared/spaces/types";
import { withRefs } from "#core/shared/spaces/input";
import { byLabel, runnerSpaceOut } from "#core/shared/spaces/view";
import { readSpacesAs, refuseSpaces, spaceMapsSpec, spaceText, spaceTypesSpec, spacesOrgId, spacesSpec } from "#core/server/utils/space-reads";
import { requireRunsSpaces } from "#core/server/utils/space-access";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = await spacesOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const { viewer, rows } = await readSpacesAs(event, orgId, { spaces: spacesSpec(orgId), types: spaceTypesSpec(orgId), maps: spaceMapsSpec(orgId) });
  requireRunsSpaces(viewer, "Adding spaces");

  const spaces = rows.spaces ?? [];
  const types = rows.types ?? [];
  const maps = rows.maps ?? [];
  const typeId = spaceText(raw?.typeId) || null;
  if (!spaceTypeAllowed(typeId, types)) refuseSpaces(400, "Pick one of this community's space types.", "bad_type");
  const mapId = spaceText(raw?.mapId) || null;
  if (mapId && !maps.some((m) => String(m.id) === mapId)) refuseSpaces(400, "Pick one of this community's maps.", "bad_map");

  const plan = planBulkSpaces({ pattern: raw?.pattern, labels: raw?.labels }, spaces);
  if (plan.ok === false) {
    const status = plan.reason === "duplicate" ? 409 : 400;
    const listed = plan.labels.length ? ` ${plan.labels.slice(0, 20).join(", ")}${plan.labels.length > 20 ? ` and ${plan.labels.length - 20} more` : ""}.` : "";
    refuseSpaces(status, `${BULK_REFUSAL_TEXT[plan.reason]}${listed}`, plan.reason, { labels: plan.labels });
  }

  const start = spaces.reduce((m, s) => Math.max(m, Number(s.sort) || 0), 0);
  const items = plan.labels.map((label, i) => ({
    organization: orgId,
    label,
    type: typeId,
    map: mapId,
    pin_x: null,
    pin_y: null,
    grid_row: null,
    grid_column: null,
    status: "available",
    current_unit: null,
    notes: null,
    member_note: null,
    sort: start + i + 1,
  }));
  const created = ((await getTypedDirectus().request(createItems("hoa_spaces" as any, items as any, { fields: ["id", "label"] } as any))) ?? []) as any[];
  const idOf = new Map(created.map((c) => [String(c?.label ?? ""), c?.id ?? null]));
  const out = items.map((item) => runnerSpaceOut(withRefs({ ...item, id: idOf.get(item.label) ?? null }, types, maps), new Map()));
  return { created: out.length, spaces: out.sort(byLabel) };
});
