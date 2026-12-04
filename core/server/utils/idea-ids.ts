/**
 * Deterministic ids for ideas (docs/spec-ideas.md, "The records").
 *
 * The same UUIDv5 as decisions (decision-ids.ts), in a namespace of their
 * own; the names are made in core/shared/ideas/records.ts so they are pinned
 * by a pure test.
 *
 *  - a default category's id: two first reads of a community at once write
 *    one set;
 *  - a support's id, (idea, member): a double click cannot support twice;
 *  - a report's id, (idea, reporter, round): one open report per pair.
 *
 * Node only (SHA-1 from node:crypto).
 */
import { uuidV5 } from "./decision-ids";
import { reportName, statusEventName, supportName } from "../../shared/ideas/records";

/** The namespace every idea id is made in. Never change it: ids already written depend on it. */
export const IDEA_ID_NAMESPACE = "6f1c2b0e-3d7a-4e52-9b8f-0a4d5c6e7f81";

/** A UUIDv5 of a name from core/shared/ideas/records.ts (categorySeedName, …). */
export function ideaUuid(name: string): string {
  return uuidV5(name, IDEA_ID_NAMESPACE);
}

/** The id of a community's default category, from `planCategorySeed`'s `seedName`. */
export function ideaCategorySeedId(seedName: string): string {
  return ideaUuid(seedName);
}

export function ideaSupportId(ideaRowId: string, memberId: string): string {
  return ideaUuid(supportName(ideaRowId, memberId));
}

export function ideaReportId(ideaRowId: string, reporterUserId: string, round = 0): string {
  return ideaUuid(reportName(ideaRowId, reporterUserId, round));
}

/** A status change's history row id (`statusEventName`): one per change, even under a double click. */
export function ideaStatusEventId(ideaRowId: string, from: string, to: string, since: string | null | undefined): string {
  return ideaUuid(statusEventName(ideaRowId, from, to, since));
}
