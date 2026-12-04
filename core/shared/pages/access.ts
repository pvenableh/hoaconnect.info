/**
 * Who may open and who may edit a community's pages (docs/spec-pages.md,
 * "Who sees a page", "Who may edit"; Decided 2, 3).
 *
 *   edit      admin, or whoever works the `pages` area (a manager with the
 *             grant, a helper or committee holding it). A board seat alone
 *             does not. Editing includes publishing and choosing visibility.
 *             As for ideas and spaces, the edit test ignores `active`.
 *   drafts    seen only by those who edit pages.
 *   public    a published public page: anyone, signed in or out, of any
 *             community, any membership status.
 *   members   an ACTIVE member here: visibility maps onto the audience rule
 *   owners    (core/shared/audience/reach.ts) — members → all, owners →
 *   tenants   owners, tenants → tenants, board → board_members — so a page
 *   board     reaches exactly whom a meeting or a decision with that audience
 *             reaches. An ended tenancy is no residency (role context).
 *   pending,  a pending, inactive or archived membership sees public pages
 *   inactive  only, as a visitor does.
 *
 * An editor opens every page of the community (they edit them all). What a
 * page's LIVE blocks show is narrower still: each is resolved for the viewer
 * with its record's own rule, on the server (step 2).
 *
 * A page the viewer may not open is a 404, never a 403 (the route's job).
 *
 * Pure: no Directus, no H3.
 */
import { audienceReaches, type Audience, type AudienceResidency } from "../audience/reach";
import type { RoleContext } from "../roles/role-context";
import { pageNavSlotOf, pageStatusOf, pageVisibilityOf, type PageRow, type PageVisibility } from "./records";

/** The caller as pages see them, in ONE community. */
export interface PageViewer {
  /** Has a session. A signed-out visitor opens published public pages only. */
  readonly signedIn: boolean;
  /** Admin, or works the `pages` area. */
  readonly edits: boolean;
  /** Holds an ACTIVE membership here; pending, inactive and archived are not. */
  readonly active: boolean;
  readonly residency: AudienceResidency;
  /** Holds a current board seat here. */
  readonly board: boolean;
}

/** A signed-out visitor. */
export const VISITOR: PageViewer = Object.freeze({ signedIn: false, edits: false, active: false, residency: "none", board: false });

/** The viewer from a resolved role context; null (no session) is a visitor. */
export function pageViewerOf(ctx: RoleContext | null): PageViewer {
  if (!ctx) return VISITOR;
  return {
    signedIn: true,
    edits: ctx.hats.admin || ctx.areas.pages?.canWork === true,
    active: ctx.active,
    residency: ctx.residency,
    board: ctx.hats.board,
  };
}

/** Create, edit, publish, order and delete pages, and see drafts. */
export function canEditPages(viewer: PageViewer): boolean {
  return viewer.edits;
}

/** The audience a non-public visibility reaches; null for public or an unknown value. */
export function pageAudience(visibility: unknown): Audience | null {
  switch (pageVisibilityOf(visibility)) {
    case "members":
      return "all";
    case "owners":
      return "owners";
    case "tenants":
      return "tenants";
    case "board":
      return "board_members";
    default:
      return null;
  }
}

/** Does this visibility reach the viewer, the page's status aside? */
export function visibilityReaches(visibility: unknown, viewer: PageViewer): boolean {
  const v: PageVisibility | null = pageVisibilityOf(visibility);
  if (!v) return false;
  if (v === "public") return true;
  if (!viewer.signedIn || viewer.active !== true) return false;
  const audience = pageAudience(v);
  return audience !== null && audienceReaches(audience, viewer);
}

/**
 * May the viewer open this page? A draft (or a status this build does not
 * know) only for editors; an editor any page; otherwise the visibility rule.
 */
export function canOpenPage(page: Pick<PageRow, "status" | "visibility">, viewer: PageViewer): boolean {
  if (viewer.edits) return true;
  if (pageStatusOf(page.status) !== "published") return false;
  return visibilityReaches(page.visibility, viewer);
}

/**
 * The pages the viewer's pages list shows (`/[slug]/pages`, `GET /` as a
 * member): those they may open with a nav slot other than `none`, in `sort`
 * order (no sort last, then by title).
 */
export function listedPagesFor<T extends Pick<PageRow, "status" | "visibility" | "nav_slot" | "sort" | "title">>(
  pages: readonly T[],
  viewer: PageViewer
): T[] {
  return pages
    .filter((p) => {
      const slot = pageNavSlotOf(p.nav_slot);
      return slot !== null && slot !== "none" && canOpenPage(p, viewer);
    })
    .sort(byPageOrder);
}

/** `sort` ascending (no sort last), then title. */
export function byPageOrder(a: Pick<PageRow, "sort" | "title">, b: Pick<PageRow, "sort" | "title">): number {
  const sa = a.sort ?? Number.POSITIVE_INFINITY;
  const sb = b.sort ?? Number.POSITIVE_INFINITY;
  if (sa !== sb) return sa < sb ? -1 : 1;
  return String(a.title ?? "").localeCompare(String(b.title ?? ""));
}

/**
 * The audiences an editor may preview a page as (`?preview=`): the
 * non-public visibilities, as a member of each would see it.
 */
export const PAGE_PREVIEW_AUDIENCES = ["members", "owners", "tenants", "board"] as const;
export type PagePreviewAudience = (typeof PAGE_PREVIEW_AUDIENCES)[number];

/** A stand-in viewer for "Preview as": an active member of that audience, not an editor. */
export function previewViewer(audience: PagePreviewAudience): PageViewer {
  return {
    signedIn: true,
    edits: false,
    active: true,
    residency: audience === "owners" ? "owner" : audience === "tenants" ? "tenant" : "none",
    board: audience === "board",
  };
}
