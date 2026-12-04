/**
 * POST /api/org/spaces/:id/assign — { orgId|slug, unitId, startsOn?, note?,
 * replace? }: assign a space to a unit (docs/spec-spaces.md, "Assigning").
 *
 * The unit is one of this community's, active. `startsOn` defaults to today
 * in the community's time zone; backdating is allowed, future dating is not.
 * Refused when the space is out of service or already assigned, unless
 * `replace`: the current assignment then ends the day before (assignments.ts
 * `decideAssign`). Writes the history row (id from (space, starts_on, round),
 * so a double click writes one: the second answers 409), with the unit's
 * number frozen on it, ends the replaced row, and sets the space's `status`
 * and `current_unit`. Every vehicle still pointing at the space that is not
 * the new unit's loses its `space` (on a replace, the previous unit's cars;
 * one updateItems). The unit's current occupants are told in the app (and,
 * on a replace, the previous unit's); no ledger row (Decided 7).
 *
 * Who: whoever runs spaces. One read before the writes: the space, its
 * history, the unit and its links ride with the role context.
 */
import { createItem, updateItem, updateItems } from "@directus/sdk";
import { ASSIGN_REFUSAL_TEXT, currentAssignment, decideAssign } from "#core/shared/spaces/assignments";
import { MAX_ASSIGNMENT_NOTE_LENGTH, checkAssignmentNote, refId } from "#core/shared/spaces/records";
import { assignmentOut, runnerSpaceOut } from "#core/shared/spaces/view";
import { vehiclesToClear } from "#core/shared/spaces/vehicles";
import {
  readSpacesAs,
  refuseSpaces,
  spaceHistorySpec,
  spaceParam,
  spaceSpec,
  spaceText,
  spaceUnitSpec,
  spaceVehiclesSpec,
  spacesOrgId,
  unitOccupantsSpec,
} from "#core/server/utils/space-reads";
import { requireRunsSpaces } from "#core/server/utils/space-access";
import { spaceAssignmentId } from "#core/server/utils/space-ids";
import { notifySpaceUnit } from "#core/server/utils/space-notices";

const isDuplicate = (e: any) =>
  (Array.isArray(e?.errors) && e.errors.some((x: any) => x?.extensions?.code === "RECORD_NOT_UNIQUE")) || e?.code === "RECORD_NOT_UNIQUE";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const id = spaceParam(event);
  const orgId = await spacesOrgId({ orgId: raw?.orgId, slug: raw?.slug });
  const unitId = spaceText(raw?.unitId) || "";
  const { viewer, rows, userId, today, now } = await readSpacesAs(event, orgId, {
    space: spaceSpec(orgId, id),
    history: spaceHistorySpec(orgId, id),
    unit: spaceUnitSpec(orgId, unitId),
    occupants: unitOccupantsSpec(orgId, [unitId]),
    vehicles: spaceVehiclesSpec(orgId, id),
  });
  requireRunsSpaces(viewer, "Assigning spaces");

  const space = rows.space?.[0];
  if (!space) refuseSpaces(404, "No such space in this community.", "not_found");
  const history = rows.history ?? [];
  const unit = rows.unit?.[0];
  if (unitId && !unit) refuseSpaces(404, "No such unit in this community.", "unit_not_found");
  if (unit && unit.status !== "active") refuseSpaces(409, "That unit is not active.", "unit_inactive");
  const note = checkAssignmentNote(raw?.note);
  if (note.ok === false) refuseSpaces(400, `A note is at most ${MAX_ASSIGNMENT_NOTE_LENGTH} characters.`, "note_too_long");

  const decision = decideAssign(space, history, { unitId, startsOn: raw?.startsOn, replace: raw?.replace === true }, today);
  if (decision.ok === false) {
    const bad = decision.reason === "no_unit" || decision.reason === "bad_date" || decision.reason === "future_date";
    refuseSpaces(bad ? 400 : 409, ASSIGN_REFUSAL_TEXT[decision.reason], decision.reason);
  }

  const previous = currentAssignment(history);
  const previousUnit = refId(previous?.unit) ?? refId(space.current_unit);
  const previousNumber = String(previous?.unit_number ?? space.current_unit?.unit_number ?? "");

  const directus = getTypedDirectus();
  const row = {
    id: spaceAssignmentId(id, decision.startsOn, decision.round),
    space: id,
    organization: orgId,
    unit: unitId,
    unit_number: String(unit?.unit_number ?? ""),
    starts_on: decision.startsOn,
    ends_on: null,
    note: note.value,
    assigned_by: userId,
  };
  try {
    await directus.request(createItem("hoa_space_assignments" as any, row as any, { fields: ["id"] } as any));
  } catch (e) {
    // The same (space, day, round) was just written: a double click, or another runner a moment earlier.
    if (isDuplicate(e)) refuseSpaces(409, ASSIGN_REFUSAL_TEXT.already_assigned, "already_assigned");
    throw e;
  }
  if (decision.end) {
    await directus.request(updateItem("hoa_space_assignments" as any, decision.end.id, { ends_on: decision.end.endsOn, ended_by: userId } as any, { fields: ["id"] } as any));
  }
  await directus.request(updateItem("hoa_spaces" as any, id, decision.space as any, { fields: ["id"] } as any));
  const cleared = vehiclesToClear(rows.vehicles, id, unitId);
  if (cleared.length) {
    await directus.request(updateItems("hoa_vehicles" as any, cleared, { space: null } as any, { fields: ["id"] } as any));
  }

  const label = String(space.label ?? "");
  let notified = await notifySpaceUnit({
    orgId, unitId, unitNumber: row.unit_number, spaceId: id, label, kind: "assigned", actorUserId: userId, links: rows.occupants ?? [], now,
  });
  if (previousUnit && previousUnit !== unitId) {
    notified += await notifySpaceUnit({ orgId, unitId: previousUnit, unitNumber: previousNumber, spaceId: id, label, kind: "released", actorUserId: userId, now });
  }

  const next = { ...space, ...decision.space, current_unit: { id: unitId, unit_number: row.unit_number } };
  return {
    space: runnerSpaceOut(next, new Map([[id, decision.startsOn]])),
    assignment: assignmentOut({ ...row, date_created: now.toISOString() }),
    ended: decision.end ? { id: decision.end.id, ends_on: decision.end.endsOn } : null,
    vehiclesCleared: cleared.length,
    notified,
  };
});
