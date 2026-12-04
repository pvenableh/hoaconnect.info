/**
 * POST /api/org/spaces — { orgId|slug, label, typeId?, mapId?, placement?,
 * notes?, memberNote? }: add one space (docs/spec-spaces.md, "Routes").
 *
 * The label is unique in the community, case and spacing ignored; the type an
 * active one of the community's; the map one of its maps, and the placement a
 * pin on a floor plan or a free cell inside a grid (records.ts
 * `checkPlacement`, `cellClashes`). A new space is available, at the end of
 * the list. Who: whoever runs spaces. One read: the spaces (labels and
 * cells), types and maps ride with the role context.
 */
import { createItem } from "@directus/sdk";
import { SPACE_LABEL_REFUSAL_TEXT, checkSpaceLabel, checkSpaceMemberNote, checkSpaceNotes, MAX_SPACE_MEMBER_NOTE_LENGTH, MAX_SPACE_NOTES_LENGTH } from "#core/shared/spaces/records";
import { spaceTypeAllowed } from "#core/shared/spaces/types";
import { PLACEMENT_REFUSAL_TEXT, checkPlace, placementColumns, placementInput, withRefs } from "#core/shared/spaces/input";
import { runnerSpaceOut } from "#core/shared/spaces/view";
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

  const label = checkSpaceLabel(raw?.label, spaces);
  if (label.ok === false) refuseSpaces(label.reason === "duplicate" ? 409 : 400, SPACE_LABEL_REFUSAL_TEXT[label.reason], label.reason);

  const typeId = spaceText(raw?.typeId) || null;
  if (!spaceTypeAllowed(typeId, types)) refuseSpaces(400, "Pick one of this community's space types.", "bad_type");

  const mapId = spaceText(raw?.mapId) || null;
  const map = mapId ? maps.find((m) => String(m.id) === mapId) : null;
  if (mapId && !map) refuseSpaces(400, "Pick one of this community's maps.", "bad_map");
  const placement = placementInput(raw?.placement);
  if (!placement) refuseSpaces(400, PLACEMENT_REFUSAL_TEXT.bad_placement, "bad_placement");
  const place = checkPlace(map ?? null, placement, spaces, null);
  if (place.ok === false) refuseSpaces(place.reason === "clash" ? 409 : 400, PLACEMENT_REFUSAL_TEXT[place.reason], place.reason);

  const notes = checkSpaceNotes(raw?.notes);
  if (notes.ok === false) refuseSpaces(400, `Notes are at most ${MAX_SPACE_NOTES_LENGTH} characters.`, "notes_too_long");
  const memberNote = checkSpaceMemberNote(raw?.memberNote);
  if (memberNote.ok === false) refuseSpaces(400, `The note for the unit is at most ${MAX_SPACE_MEMBER_NOTE_LENGTH} characters.`, "member_note_too_long");

  const sort = spaces.reduce((m, s) => Math.max(m, Number(s.sort) || 0), 0) + 1;
  const row = {
    organization: orgId,
    label: label.label,
    type: typeId,
    map: mapId,
    ...placementColumns(placement),
    status: "available",
    current_unit: null,
    notes: notes.value,
    member_note: memberNote.value,
    sort,
  };
  const created: any = await getTypedDirectus().request(createItem("hoa_spaces" as any, row as any, { fields: ["id"] } as any));
  return { space: runnerSpaceOut(withRefs({ ...row, id: created?.id }, types, maps), new Map()) };
});
