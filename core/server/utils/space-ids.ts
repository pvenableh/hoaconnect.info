/**
 * Deterministic ids for spaces (docs/spec-spaces.md, "The records").
 *
 * The same UUIDv5 as decisions (decision-ids.ts), in a namespace of their
 * own; the names are made in core/shared/spaces/records.ts so they are pinned
 * by a pure test.
 *
 *  - a default type's id: two first reads of a community at once write one set;
 *  - an assignment's id, (space, starts_on, round): a double click on Assign
 *    writes one history row;
 *  - a space the parking-spot migration creates, (community, label): a rerun
 *    creates none twice.
 *
 * Node only (SHA-1 from node:crypto).
 */
import { uuidV5 } from "./decision-ids";
import { assignmentName, migratedSpaceName } from "../../shared/spaces/records";

/** The namespace every space id is made in. Never change it: ids already written depend on it. */
export const SPACE_ID_NAMESPACE = "90ae65bd-630a-4cba-8c22-28466375d271";

/** A UUIDv5 of a name from core/shared/spaces/records.ts (typeSeedName, …). */
export function spaceUuid(name: string): string {
  return uuidV5(name, SPACE_ID_NAMESPACE);
}

/** The id of a community's default type, from `planSpaceTypeSeed`'s `seedName`. */
export function spaceTypeSeedId(seedName: string): string {
  return spaceUuid(seedName);
}

/** An assignment's history row id; `round` from assignmentRound (core/shared/spaces/assignments.ts). */
export function spaceAssignmentId(spaceId: string, startsOn: string, round = 0): string {
  return spaceUuid(assignmentName(spaceId, startsOn, round));
}

/** A space the parking-spot migration creates. */
export function migratedSpaceId(orgId: string, label: string): string {
  return spaceUuid(migratedSpaceName(orgId, label));
}
