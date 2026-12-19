/**
 * Where an idea is on the path (docs/plan-community-simple.md §2.2):
 *
 *   shared → under review → put to a vote → approved → project
 *
 * Read from the idea's status and its linked decision / project; nothing is stored.
 * - `submitted` is "shared"; `under_review` and `voting` are their own steps.
 * - `approved` is "approved"; `done`, or a linked project, is the last step.
 * - A decision that is open also counts as "put to a vote" (the status moves when it opens).
 * - `declined` leaves the path: `declined` is true and no step is current.
 *
 * Pure: no Directus, no H3, no clock.
 */
import type { IdeaStatus } from "./records";

export const IDEA_PATH_STEPS = [
  { key: "shared", label: "Shared" },
  { key: "review", label: "Under review" },
  { key: "vote", label: "Put to a vote" },
  { key: "approved", label: "Approved" },
  { key: "project", label: "Project" },
] as const;

export type IdeaPathKey = (typeof IDEA_PATH_STEPS)[number]["key"];

export interface IdeaPathInput {
  status: IdeaStatus;
  decision?: { status?: string | null } | null;
  project?: unknown;
}

export interface IdeaPath {
  /** Index into IDEA_PATH_STEPS of the step the idea is at; -1 when declined. */
  current: number;
  declined: boolean;
  steps: { key: IdeaPathKey; label: string; state: "done" | "current" | "todo" }[];
}

export function ideaPath(idea: IdeaPathInput): IdeaPath {
  const declined = idea.status === "declined";
  let current = 0;
  if (idea.status === "under_review") current = 1;
  else if (idea.status === "voting") current = 2;
  else if (idea.status === "approved") current = 3;
  else if (idea.status === "done") current = 4;
  if (idea.project && current >= 3) current = 4;
  if (idea.decision?.status === "open" && current < 2) current = 2;
  const at = declined ? -1 : current;
  return {
    current: at,
    declined,
    steps: IDEA_PATH_STEPS.map((s, i) => ({ ...s, state: declined ? "todo" : i < at ? "done" : i === at ? "current" : "todo" })),
  };
}

/** May the board put this idea to a vote from its card: not hidden, not declined, no decision yet. */
export function canPutToVote(idea: { status: IdeaStatus; isHidden?: boolean; decision?: unknown }): boolean {
  return !idea.decision && !idea.isHidden && (idea.status === "submitted" || idea.status === "under_review");
}
