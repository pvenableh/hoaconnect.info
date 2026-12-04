/**
 * POST /api/org/spaces/:id/release — { orgId|slug, endsOn?, note? }: end a
 * space's current assignment (docs/spec-spaces.md, "Assigning").
 *
 * `endsOn` defaults to today in the community's time zone; it may be
 * backdated, not before the assignment started, never in the future
 * (assignments.ts `decideRelease`). The history row gets its last day and who
 * ended it; a note is added to the row's own (" · " between). The space
 * becomes available with no unit. A space marked assigned with no open row is
 * still freed. The unit's current occupants are told in the app; no ledger
 * row (Decided 7).
 *
 * Vehicles: every vehicle whose `space` is this one is read with the space
 * and cleared with one updateItems after the space is freed.
 *
 * Who: whoever runs spaces. One read before the writes.
 */
import { updateItem, updateItems } from "@directus/sdk";
import { ASSIGN_REFUSAL_TEXT, currentAssignment, decideRelease } from "#core/shared/spaces/assignments";
import { MAX_ASSIGNMENT_NOTE_LENGTH, checkAssignmentNote, refId } from "#core/shared/spaces/records";
import { runnerSpaceOut } from "#core/shared/spaces/view";
import { readSpacesAs, refuseSpaces, spaceHistorySpec, spaceParam, spaceSpec, spaceVehiclesSpec, spacesOrgId } from "#core/server/utils/space-reads";
import { requireRunsSpaces } from "#core/server/utils/space-access";
import { notifySpaceUnit } from "#core/server/utils/space-notices";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const id = spaceParam(event);
  const orgId = await spacesOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const { viewer, rows, userId, today, now } = await readSpacesAs(event, orgId, {
    space: spaceSpec(orgId, id),
    history: spaceHistorySpec(orgId, id),
    vehicles: spaceVehiclesSpec(orgId, id),
  });
  requireRunsSpaces(viewer, "Releasing spaces");

  const space = rows.space?.[0];
  if (!space) refuseSpaces(404, "No such space in this community.", "not_found");
  const history = rows.history ?? [];

  const decision = decideRelease(space, history, rows.vehicles ?? [], { endsOn: raw?.endsOn }, today);
  if (decision.ok === false) {
    refuseSpaces(decision.reason === "not_assigned" || decision.reason === "before_start" ? 409 : 400, ASSIGN_REFUSAL_TEXT[decision.reason], decision.reason);
  }

  const current = currentAssignment(history);
  const added = checkAssignmentNote(raw?.note);
  if (added.ok === false) refuseSpaces(400, `A note is at most ${MAX_ASSIGNMENT_NOTE_LENGTH} characters.`, "note_too_long");
  const combined = added.value && current?.note ? `${current.note} · ${added.value}` : (added.value ?? current?.note ?? null);
  const note = checkAssignmentNote(combined);
  if (note.ok === false) refuseSpaces(400, `The assignment's note and this one together are over ${MAX_ASSIGNMENT_NOTE_LENGTH} characters.`, "note_too_long");

  const directus = getTypedDirectus();
  if (decision.end) {
    const end: Record<string, unknown> = { ends_on: decision.end.endsOn, ended_by: userId };
    if (added.value) end.note = note.value;
    await directus.request(updateItem("hoa_space_assignments" as any, decision.end.id, end as any, { fields: ["id"] } as any));
  }
  await directus.request(updateItem("hoa_spaces" as any, id, decision.space as any, { fields: ["id"] } as any));
  if (decision.clearVehicles.length) {
    await directus.request(updateItems("hoa_vehicles" as any, [...decision.clearVehicles], { space: null } as any, { fields: ["id"] } as any));
  }

  const unitId = refId(current?.unit) ?? refId(space.current_unit);
  const notified = unitId
    ? await notifySpaceUnit({
        orgId,
        unitId,
        unitNumber: String(current?.unit_number ?? space.current_unit?.unit_number ?? ""),
        spaceId: id,
        label: String(space.label ?? ""),
        kind: "released",
        actorUserId: userId,
        now,
      })
    : 0;

  return {
    space: runnerSpaceOut({ ...space, ...decision.space }, new Map()),
    ended: decision.end ? { id: decision.end.id, ends_on: decision.end.endsOn } : null,
    vehiclesCleared: decision.clearVehicles.length,
    notified,
  };
});
