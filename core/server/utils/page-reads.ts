/**
 * The reads behind the pages routes (docs/spec-pages.md, "Routes"), as batch
 * specs that ride with the caller's role context: one Directus request for
 * the caller's standing and the community's pages. Directus serves requests
 * one after another, so the reads are one batch, never a chain.
 *
 * No Directus policy reads or writes hoa_pages: every row is read with the
 * app's token, with the community in the filter, so a page of another
 * community is never found here (a 404). Who opens a page is
 * core/shared/pages/access.ts; what each live block shows is page-blocks.ts.
 *
 * A community holds at most PAGE_LIMIT pages, so a route reads them all: the
 * slug and pin checks need every one, and twelve rows are cheaper than a
 * second request.
 */
import type { H3Event } from "h3";
import type { BatchSpec, ReadSpec } from "./directus-graphql";
import type { RoleContext } from "#core/shared/roles/role-context";
import { pageViewerOf, type PageViewer } from "#core/shared/pages/access";
import { normalizePageBlocks } from "#core/shared/pages/blocks";
import {
  PAGE_REFUSAL_TEXT,
  pageNavSlotOf,
  pageStatusOf,
  pageVisibilityOf,
  refId,
  type PageRefusal,
} from "#core/shared/pages/records";

export const PAGE_FIELDS = [
  "id", "organization", "title", "slug", "intro",
  "cover.id", "cover.type", "cover.width", "cover.height", "cover.filesize",
  "visibility", "status", "nav_slot", "nav_icon", "blocks", "sort", "published_at",
  "date_created", "date_updated",
  "user_created.id", "user_created.first_name", "user_created.last_name",
] as const;

/**
 * Every field the signed-out public read (GET /api/public/pages/…) reads of a
 * page: its allow list, as PUBLIC_ORG_FIELDS is for the community. No id,
 * author, status, visibility or sort.
 */
export const PUBLIC_PAGE_FIELDS = [
  "slug", "title", "intro", "cover.id", "cover.width", "cover.height", "nav_slot", "nav_icon", "blocks",
  "published_at", "date_updated",
] as const;

/** Every page of the community, in sort order. */
export function pagesSpec(orgId: string): ReadSpec {
  return { collection: "hoa_pages", filter: { organization: { _eq: orgId } }, fields: [...PAGE_FIELDS], sort: ["sort", "title"], limit: -1 };
}

/** One page of THIS community by its slug. A foreign or unknown slug misses. */
export function pageBySlugSpec(orgId: string, slug: string): ReadSpec {
  return { collection: "hoa_pages", filter: { organization: { _eq: orgId }, slug: { _eq: slug } }, fields: [...PAGE_FIELDS], limit: 1 };
}

/** `orgId`, else the community named by `slug`; 400 with neither. */
export async function pagesOrgId(input: { orgId?: unknown; slug?: unknown }): Promise<string> {
  const orgId = await resolveOrgId(input);
  if (!orgId) throw createError({ statusCode: 400, statusMessage: "orgId or slug is required" });
  return orgId;
}

/** A path parameter. 400 when it is missing. */
export function pageParam(event: H3Event, name = "id"): string {
  const id = String(getRouterParam(event, name) ?? "").trim();
  if (!id) throw createError({ statusCode: 400, statusMessage: name === "id" ? "A page id is required." : `A ${name} is required.` });
  return id;
}

export interface PageCaller<K extends string> {
  readonly userId: string;
  readonly viewer: PageViewer;
  readonly context: RoleContext;
  /** An active or pending membership here, or an app admin (the decision read's test). */
  readonly allowed: boolean;
  readonly rows: Partial<Record<K, any[]>>;
}

/**
 * The caller and `extra` reads, with the role context, in ONE request: 401
 * without a session. No 403 here: a signed-in person with no membership still
 * opens a community's public pages; each route decides what they get.
 */
export async function readPagesAs<K extends string>(event: H3Event, orgId: string, extra: Record<K, BatchSpec>): Promise<PageCaller<K>> {
  const session = await requireUserSession(event);
  const userId = String((session.user as any)?.id ?? "");
  const { context, allowed, rows } = await getRoleContextWith(event, orgId, extra);
  return { userId, viewer: pageViewerOf(context), context, allowed: allowed === true, rows: rows as Partial<Record<K, any[]>> };
}

/** A refusal with its reason and text: 409 for a conflict with what is stored, 400 for bad input. */
export function refusePage(statusCode: 400 | 404 | 409, reason: PageRefusal | "bad_ref" | "bad_file" | "bad_order" | "not_found", data: Record<string, unknown> = {}): never {
  const text =
    reason === "bad_ref"
      ? "A block names a record this community doesn't have. Choose it again."
      : reason === "bad_file"
        ? "An image on this page isn't one of this page's uploads. Upload it again."
        : reason === "bad_order"
          ? "The order has to name every page of this community, once each."
          : reason === "not_found"
            ? "Page not found"
            : PAGE_REFUSAL_TEXT[reason];
  throw createError({ statusCode, statusMessage: text, data: { reason, ...data } });
}

// ── Answers ─────────────────────────────────────────────────────────────────

export interface PageCoverOut {
  readonly id: string;
  readonly width: number | null;
  readonly height: number | null;
}

/** What a pages list and the pinned entries show: no body, no status, no author. */
export interface PageListItemOut {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly intro: string | null;
  readonly nav_slot: string;
  readonly nav_icon: string | null;
  readonly sort: number | null;
}

/** An editor's row: the list item with status, visibility, size, author and dates. */
export interface PageEditItemOut extends PageListItemOut {
  readonly visibility: string;
  readonly status: string;
  readonly blockCount: number;
  readonly cover: PageCoverOut | null;
  readonly author: { readonly id: string; readonly name: string | null } | null;
  readonly published_at: string | null;
  readonly date_created: string | null;
  readonly date_updated: string | null;
}

export function coverOut(cover: unknown): PageCoverOut | null {
  const id = refId(cover);
  if (!id) return null;
  const c = cover && typeof cover === "object" ? (cover as Record<string, unknown>) : {};
  const n = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  return { id, width: n(c.width), height: n(c.height) };
}

export function pageListItemOut(row: any): PageListItemOut {
  return {
    id: String(row.id),
    slug: String(row.slug ?? ""),
    title: String(row.title ?? ""),
    intro: row.intro ?? null,
    nav_slot: pageNavSlotOf(row.nav_slot) ?? "none",
    nav_icon: row.nav_icon ?? null,
    sort: row.sort == null ? null : Number(row.sort),
  };
}

function personName(u: any): string | null {
  if (!u || typeof u !== "object") return null;
  const name = [u.first_name, u.last_name].filter((s) => typeof s === "string" && s.trim()).join(" ").trim();
  return name || null;
}

export function pageEditItemOut(row: any): PageEditItemOut {
  const authorId = refId(row.user_created);
  return {
    ...pageListItemOut(row),
    visibility: pageVisibilityOf(row.visibility) ?? String(row.visibility ?? ""),
    status: pageStatusOf(row.status) ?? String(row.status ?? ""),
    blockCount: normalizePageBlocks(row.blocks, { visibility: row.visibility }).length,
    cover: coverOut(row.cover),
    author: authorId ? { id: authorId, name: personName(row.user_created) } : null,
    published_at: row.published_at ?? null,
    date_created: row.date_created ?? null,
    date_updated: row.date_updated ?? null,
  };
}

/** A body or query field as trimmed text, or undefined when absent. */
export function pageText(v: unknown): string | undefined {
  return typeof v === "string" ? v.replace(/\r\n/g, "\n").trim() : undefined;
}

/**
 * Is the `pages` module on for this community? A module the community never
 * set is on (useModules: a missing key is enabled); only an explicit false
 * turns it off. The public routes answer 404 while it is off.
 */
export function pagesModuleOn(org: { modules?: unknown } | null | undefined): boolean {
  const modules = org?.modules;
  if (!modules || typeof modules !== "object") return true;
  return (modules as Record<string, unknown>).pages !== false;
}
