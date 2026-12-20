/**
 * Who does what on a board approval (docs/spec-decision-track.md, slice 1).
 *
 *   see     whoever runs decisions (admin, board seat, `feedback`), and whoever
 *           has project write access, who starts the project
 *   decide  a board seat or an admin (`sign_off`, and choosing how it is approved)
 *   meeting whoever runs a meeting (the `meetings` grant) also types in a hand vote and closes a meeting's vote
 *   start   project write access, on a passed approval with no project
 *
 * Pure: no Directus, no H3, no clock.
 */
export interface ApprovalViewer {
  readonly runs: boolean;
  readonly decides: boolean;
  readonly projectWrite: boolean;
  readonly meetings: boolean;
}

export function approvalViewerOf(ctx: {
  readonly hats: { readonly admin: boolean; readonly board: boolean };
  readonly areas?: Record<string, { readonly canWork?: boolean } | undefined>;
}): ApprovalViewer {
  const { admin, board } = ctx.hats;
  return {
    runs: admin || board || ctx.areas?.feedback?.canWork === true,
    decides: admin || board,
    projectWrite: admin || ctx.areas?.projects?.canWork === true,
    meetings: admin || ctx.areas?.meetings?.canWork === true,
  };
}

export const canSeeApprovals = (v: ApprovalViewer): boolean => v.runs || v.projectWrite || v.meetings;
