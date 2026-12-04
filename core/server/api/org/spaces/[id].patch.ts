/**
 * PATCH /api/org/spaces/:id — { orgId|slug, label?, typeId?, mapId?,
 * placement?, status?, notes?, memberNote? }: edit one space
 * (docs/spec-spaces.md, "Routes").
 *
 *   label      unique in the community, case and spacing ignored (it may
 *              keep its own, in another case).
 *   typeId     an active type, or the archived one it already has; null none.
 *   mapId      one of the community's maps, or null (on no map). Moving to
 *              another map clears the placement unless one is given with it.
 *   placement  a pin on a floor plan, a free cell inside a grid, or none.
 *   status     available or out_of_service (`decideStatusEdit`): assigned is
 *              the assign route's, and an assigned space is released before
 *              it goes out of service.
 *
 * Another community's space is a 404. Who: whoever runs spaces. One read.
 */
import { updateItem } from "@directus/sdk";
import {
  MAX_SPACE_MEMBER_NOTE_LENGTH,
  MAX_SPACE_NOTES_LENGTH,
  SPACE_LABEL_REFUSAL_TEXT,
  checkSpaceLabel,
  checkSpaceMemberNote,
  checkSpaceNotes,
  decideStatusEdit,
  placementOf,
  refId,
} from "#core/shared/spaces/records";
import { spaceTypeAllowed } from "#core/shared/spaces/types";
import { PLACEMENT_REFUSAL_TEXT, checkPlace, placementColumns, placementInput, samePlacement, withRefs } from "#core/shared/spaces/input";
import { runnerSpaceOut, startsOnBySpace } from "#core/shared/spaces/view";
import { openAssignmentsSpec, readSpacesAs, refuseSpaces, spaceMapsSpec, spaceParam, spaceText, spaceTypesSpec, spacesOrgId, spacesSpec } from "#core/server/utils/space-reads";
import { requireRunsSpaces } from "#core/server/utils/space-access";

const STATUS_TEXT = {
  bad_status: "The status is available or out of service.",
  assign_route: "Assign the space to a unit to mark it assigned.",
  release_first: "This space is assigned. Release it first.",
} as const;

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const id = spaceParam(event);
  const orgId = await spacesOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const { viewer, rows } = await readSpacesAs(event, orgId, {
    spaces: spacesSpec(orgId),
    types: spaceTypesSpec(orgId),
    maps: spaceMapsSpec(orgId),
    open: openAssignmentsSpec(orgId),
  });
  requireRunsSpaces(viewer, "Editing spaces");

  const spaces = rows.spaces ?? [];
  const types = rows.types ?? [];
  const maps = rows.maps ?? [];
  const row = spaces.find((s) => String(s.id) === id);
  if (!row) refuseSpaces(404, "No such space in this community.", "not_found");

  const patch: Record<string, unknown> = {};
  if (raw?.label !== undefined) {
    const label = checkSpaceLabel(raw.label, spaces, id);
    if (label.ok === false) refuseSpaces(label.reason === "duplicate" ? 409 : 400, SPACE_LABEL_REFUSAL_TEXT[label.reason], label.reason);
    if (label.label !== row.label) patch.label = label.label;
  }
  if (raw?.typeId !== undefined) {
    const typeId = spaceText(raw.typeId) || null;
    if (!spaceTypeAllowed(typeId, types, row.type)) refuseSpaces(400, "Pick one of this community's space types.", "bad_type");
    if (typeId !== refId(row.type)) patch.type = typeId;
  }

  const currentMapId = refId(row.map);
  const mapId = raw?.mapId !== undefined ? spaceText(raw.mapId) || null : currentMapId;
  const map = mapId ? maps.find((m) => String(m.id) === mapId) : null;
  if (mapId && !map) refuseSpaces(400, "Pick one of this community's maps.", "bad_map");
  const moved = mapId !== currentMapId;
  if (raw?.placement !== undefined || moved) {
    const placement = raw?.placement !== undefined ? placementInput(raw.placement) : ({ kind: "none" } as const);
    if (!placement) refuseSpaces(400, PLACEMENT_REFUSAL_TEXT.bad_placement, "bad_placement");
    const place = checkPlace(map ?? null, placement, spaces, id);
    if (place.ok === false) refuseSpaces(place.reason === "clash" ? 409 : 400, PLACEMENT_REFUSAL_TEXT[place.reason], place.reason);
    if (moved) patch.map = mapId;
    if (moved || !samePlacement(placement, placementOf(row))) Object.assign(patch, placementColumns(placement));
  }

  if (raw?.status !== undefined && raw.status !== row.status) {
    const status = decideStatusEdit(row, raw.status);
    if (status.ok === false) refuseSpaces(status.reason === "release_first" ? 409 : 400, STATUS_TEXT[status.reason], status.reason);
    patch.status = status.status;
  }
  if (raw?.notes !== undefined) {
    const notes = checkSpaceNotes(raw.notes);
    if (notes.ok === false) refuseSpaces(400, `Notes are at most ${MAX_SPACE_NOTES_LENGTH} characters.`, "notes_too_long");
    if (notes.value !== (row.notes ?? null)) patch.notes = notes.value;
  }
  if (raw?.memberNote !== undefined) {
    const note = checkSpaceMemberNote(raw.memberNote);
    if (note.ok === false) refuseSpaces(400, `The note for the unit is at most ${MAX_SPACE_MEMBER_NOTE_LENGTH} characters.`, "member_note_too_long");
    if (note.value !== (row.member_note ?? null)) patch.member_note = note.value;
  }

  if (Object.keys(patch).length) {
    await getTypedDirectus().request(updateItem("hoa_spaces" as any, id, patch as any, { fields: ["id"] } as any));
  }
  const next = withRefs({ ...row, ...patch, type: "type" in patch ? patch.type : row.type, map: "map" in patch ? patch.map : row.map }, types, maps);
  return { space: runnerSpaceOut(next, startsOnBySpace(rows.open)) };
});
