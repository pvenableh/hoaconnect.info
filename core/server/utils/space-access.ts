/**
 * Spaces access (server-side enforcement) — the gate file for the `spaces`
 * area in AREAS (docs/spec-spaces.md, "Who may do what"; Decided 6).
 *
 *   run = org admin ∪ a board seat ∪ a manager with the `spaces` grant
 *         ∪ a helper or committee holding it
 *
 * Running spaces is types, maps, spaces, assigning, releasing and the history.
 * Every read and write goes through the /api/org/spaces routes (step 2) with
 * the app's token: no Directus policy reads or writes a space collection, so a
 * helper is a plain HOA Member in Directus. The routes resolve the caller with
 * the role context (`ctx.areas.spaces` comes from AREAS) and their own unit
 * links, make a SpaceViewer (core/shared/spaces/access.ts) and ask here.
 */
import type { H3Event } from "h3";
import { canRunSpaces, canSeeSpaces, type SpaceViewer } from "#core/shared/spaces/access";

/** 403 unless the caller runs spaces (admin, a board seat, or works the `spaces` area). */
export function requireRunsSpaces(viewer: SpaceViewer, what = "This"): void {
  if (!canRunSpaces(viewer)) {
    throw createError({ statusCode: 403, statusMessage: `${what} is for whoever runs this community's spaces.` });
  }
}

/** 403 for a pending, inactive or archived membership that does not run spaces. */
export function requireSeesSpaces(viewer: SpaceViewer): void {
  if (!canSeeSpaces(viewer)) {
    throw createError({ statusCode: 403, statusMessage: "This community's spaces are for its active members." });
  }
}

/**
 * 403 unless the caller works the `spaces` area in `orgId` as admin, a
 * manager grant or a helper grant (no board seat): for a route that only
 * needs the area, as meeting-access.ts does for meetings.
 */
export function requireSpacesWork(event: H3Event, orgId: string) {
  return requireAreaWork(event, orgId, "spaces");
}
