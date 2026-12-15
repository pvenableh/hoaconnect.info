/**
 * Whether a meeting had a quorum (docs/plan-meeting-papers.md §4). One optional
 * field on the meeting, set by a person and never worked out from who attended:
 * what makes a quorum is in each community's bylaws. The words are the same on
 * the page, in the PDF and in the email, and live only here. Minutes only.
 * Pure.
 */
import { z } from "zod";

export const QUORUM_VALUES = ["met", "not_met"] as const;
export type Quorum = (typeof QUORUM_VALUES)[number];

/** A stored value as a Quorum, or null when it is not one (including "not recorded"). */
export function quorumOf(v: unknown): Quorum | null {
  return v === "met" || v === "not_met" ? v : null;
}

/** "Quorum present" or "No quorum"; null (nothing to show) when it was not recorded. */
export function quorumText(v: unknown): string | null {
  const q = quorumOf(v);
  return q === "met" ? "Quorum present" : q === "not_met" ? "No quorum" : null;
}

/** The choices on the minutes page, in order. `value` null is "Not recorded". */
export const QUORUM_CHOICES: ReadonlyArray<{ value: Quorum | null; label: string }> = [
  { value: "met", label: "Quorum present" },
  { value: "not_met", label: "No quorum" },
  { value: null, label: "Not recorded" },
];

/** The body of PUT /api/org/meetings/[id]/quorum. */
export const quorumBody = z.object({ orgId: z.string().min(1), quorum: z.enum(QUORUM_VALUES).nullable() }).strict();
