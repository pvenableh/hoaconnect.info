/**
 * A board approval's states (docs/spec-decision-track.md): a pending or tabled
 * one is decided; passed and failed are final.
 *
 * Pure: no Directus, no H3, no clock.
 */
import { APPROVAL_STATUSES, MAX_APPROVAL_NOTE_LENGTH, type ApprovalStatus } from "./records";

export const DECIDED_STATUSES = ["passed", "failed", "tabled"] as const;
export type DecidedStatus = (typeof DECIDED_STATUSES)[number];

export const isOpenApproval = (status: unknown): boolean => status === "pending" || status === "tabled";

export const statusOfApproval = (status: unknown): ApprovalStatus =>
  (APPROVAL_STATUSES as readonly string[]).includes(String(status)) ? (status as ApprovalStatus) : "pending";

export type DecideRefusal = "unknown_status" | "already_decided" | "note_required" | "note_too_long";

export const DECIDE_REFUSAL_TEXT: Record<DecideRefusal, string> = {
  unknown_status: "Choose Approve, Not approved or Table.",
  already_decided: "The board has already decided this. Refresh to see the result.",
  note_required: "Say why, so the record explains it.",
  note_too_long: `A note is at most ${MAX_APPROVAL_NOTE_LENGTH} characters.`,
};

export function checkDecide(
  current: unknown,
  to: unknown,
  note: unknown
): { ok: true; to: DecidedStatus; note: string | null } | { ok: false; reason: DecideRefusal } {
  if (!(DECIDED_STATUSES as readonly string[]).includes(String(to))) return { ok: false, reason: "unknown_status" };
  if (!isOpenApproval(current)) return { ok: false, reason: "already_decided" };
  const text = typeof note === "string" ? note.trim() : "";
  if (text.length > MAX_APPROVAL_NOTE_LENGTH) return { ok: false, reason: "note_too_long" };
  if (to !== "passed" && !text) return { ok: false, reason: "note_required" };
  return { ok: true, to: to as DecidedStatus, note: text || null };
}
