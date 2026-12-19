/**
 * The values and limits of the track's records (docs/spec-decision-track.md,
 * "The records"), shared by the schema script, the routes and the pages.
 */

export const APPROVAL_METHODS = ["sign_off", "board_vote", "meeting_vote"] as const;
export type ApprovalMethod = (typeof APPROVAL_METHODS)[number];

export const APPROVAL_STATUSES = ["pending", "passed", "failed", "tabled"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const BOARD_VOTES = ["yes", "no", "abstain"] as const;
export type BoardVote = (typeof BOARD_VOTES)[number];

export const MAX_MOTION_LENGTH = 300;
export const MAX_APPROVAL_NOTE_LENGTH = 1_000;
