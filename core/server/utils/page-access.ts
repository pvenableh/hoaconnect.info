/**
 * Pages access (server-side enforcement) — the gate file for the `pages` area
 * in AREAS (docs/spec-pages.md, "Who may edit"; Decided 3).
 *
 *   edit = org admin ∪ a manager with the `pages` grant
 *          ∪ a helper or committee holding it
 *
 * A board seat alone does not edit pages. Editing is creating, editing,
 * publishing, choosing visibility, ordering and deleting pages, and seeing
 * drafts. Every read and write goes through the /api/org/pages routes (step
 * 2) with the app's token: no Directus policy reads or writes hoa_pages, so a
 * helper is a plain HOA Member in Directus. The routes resolve the caller with
 * the role context (`ctx.areas.pages` comes from AREAS), make a PageViewer
 * (core/shared/pages/access.ts) and ask here.
 *
 * A page the caller may not OPEN is a 404 (no 403 that confirms it exists):
 * that is `requireOpensPage`. Edit routes answer 403 to a non-editor.
 */
import type { H3Event } from "h3";
import { canEditPages, canOpenPage, type PageViewer } from "#core/shared/pages/access";
import type { PageRow } from "#core/shared/pages/records";

/** 403 unless the caller edits pages (admin, or works the `pages` area). */
export function requireEditsPages(viewer: PageViewer, what = "This"): void {
  if (!canEditPages(viewer)) {
    throw createError({ statusCode: 403, statusMessage: `${what} is for whoever writes this community's pages.` });
  }
}

/** 404 unless the page exists in this community and the caller may open it. */
export function requireOpensPage<T extends Pick<PageRow, "status" | "visibility">>(
  page: T | null | undefined,
  viewer: PageViewer
): T {
  if (!page || !canOpenPage(page, viewer)) {
    throw createError({ statusCode: 404, statusMessage: "Page not found" });
  }
  return page;
}

/**
 * 403 unless the caller works the `pages` area in `orgId` as admin, a manager
 * grant or a helper grant: for a route that only needs the area, as
 * meeting-access.ts does for meetings.
 */
export function requirePagesWork(event: H3Event, orgId: string) {
  return requireAreaWork(event, orgId, "pages");
}
