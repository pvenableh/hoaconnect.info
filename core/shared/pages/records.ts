/**
 * Pages (docs/spec-pages.md, "The records", "Limits", "Nav"): the values,
 * limits and field rules the schema script, the routes and the editor share.
 *
 * A page is a titled, ordered list of blocks (core/shared/pages/blocks.ts)
 * with a visibility, a status and a place in the nav. Its address is
 * `/[slug]/p/<page slug>` (Decided 7), so a page slug can never collide with
 * an app route and needs no reserved list.
 *
 * Pure: no Directus, no H3, no clock.
 */

export const PAGE_VISIBILITIES = ["public", "members", "owners", "tenants", "board"] as const;
export type PageVisibility = (typeof PAGE_VISIBILITIES)[number];

export const PAGE_STATUSES = ["draft", "published"] as const;
export type PageStatus = (typeof PAGE_STATUSES)[number];

/**
 *   none         reachable only by its link
 *   pages        listed on /[slug]/pages
 *   pinned       listed, and its own member nav entry (at most MAX_PINNED_PAGES)
 *   public_menu  listed, and a link in the landing's nav (public pages only)
 */
export const PAGE_NAV_SLOTS = ["none", "pages", "pinned", "public_menu"] as const;
export type PageNavSlot = (typeof PAGE_NAV_SLOTS)[number];

/** What a new page starts as (spec "Routes": visibility members, draft). */
export const DEFAULT_PAGE_VISIBILITY: PageVisibility = "members";
export const DEFAULT_PAGE_STATUS: PageStatus = "draft";
export const DEFAULT_PAGE_NAV_SLOT: PageNavSlot = "pages";

// ── Limits (route-checked; the columns only hold them) ──────────────────────

/**
 * Pages per community, drafts included, on every plan (Decided 4). One
 * constant so a later add-on can raise it per community; `pageLimitFor` is
 * where that would read it.
 */
export const PAGE_LIMIT = 12;
export const MAX_PAGE_BLOCKS = 40;
/** The body's JSON, measured in UTF-8 bytes. */
export const MAX_PAGE_JSON_BYTES = 200 * 1024;
export const MAX_PAGE_TITLE_LENGTH = 80;
export const MAX_PAGE_SLUG_LENGTH = 60;
export const MAX_PAGE_INTRO_LENGTH = 600;
export const MAX_PAGE_NAV_ICON_LENGTH = 60;
/** Pinned pages per community (Decided 5). */
export const MAX_PINNED_PAGES = 3;

/** The limit for one community. Every community has the same today. */
export function pageLimitFor(_orgId?: string | null): number {
  return PAGE_LIMIT;
}

// ── Row shape ────────────────────────────────────────────────────────────────

/** A page, as the pure rules read it. Relations may come back expanded. */
export interface PageRow {
  readonly id?: string | null;
  readonly organization?: unknown;
  readonly title?: string | null;
  readonly slug?: string | null;
  readonly intro?: string | null;
  readonly cover?: unknown;
  readonly visibility?: string | null;
  readonly status?: string | null;
  readonly nav_slot?: string | null;
  readonly nav_icon?: string | null;
  readonly blocks?: unknown;
  readonly sort?: number | null;
  readonly published_at?: string | null;
}

/** The id of a relation, expanded or not. */
export function refId(ref: unknown): string | null {
  if (typeof ref === "string") return ref || null;
  if (ref && typeof ref === "object" && typeof (ref as { id?: unknown }).id === "string") {
    return (ref as { id: string }).id || null;
  }
  return null;
}

const oneOf = <T extends string>(values: readonly T[], value: unknown): T | null =>
  (values as readonly string[]).includes(String(value)) ? (value as T) : null;

/** A stored value, or null when the column holds something this build does not know. */
export const pageVisibilityOf = (v: unknown): PageVisibility | null => oneOf(PAGE_VISIBILITIES, v);
export const pageStatusOf = (v: unknown): PageStatus | null => oneOf(PAGE_STATUSES, v);
export const pageNavSlotOf = (v: unknown): PageNavSlot | null => oneOf(PAGE_NAV_SLOTS, v);

export function isPublishedPage(page: Pick<PageRow, "status">): boolean {
  return pageStatusOf(page.status) === "published";
}

export function isPublicPage(page: Pick<PageRow, "visibility">): boolean {
  return pageVisibilityOf(page.visibility) === "public";
}

// ── Slugs ────────────────────────────────────────────────────────────────────

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Lowercase letters, digits and single dashes between them; 1–60 characters. */
export function isPageSlug(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_PAGE_SLUG_LENGTH && SLUG_RE.test(value);
}

/** Cut to `max` without leaving a dash at the end. */
function cutSlug(slug: string, max: number): string {
  return slug.slice(0, max).replace(/-+$/, "");
}

/**
 * A slug from a title: accents dropped, lowercased, every run of anything
 * else made one dash, at most 60 characters. "Garage Renovation — 2027" →
 * "garage-renovation-2027". A title with nothing usable gives "page".
 */
export function slugFromTitle(title: unknown): string {
  const raw = typeof title === "string" ? title : "";
  const slug = raw
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cutSlug(slug, MAX_PAGE_SLUG_LENGTH) || "page";
}

/**
 * `base` if no page of this community has it, else `base-2`, `base-3`, …,
 * still at most 60 characters. `taken` is every OTHER page's slug.
 */
export function uniquePageSlug(base: string, taken: readonly (string | null | undefined)[]): string {
  const used = new Set(taken.filter((s): s is string => !!s));
  const root = isPageSlug(base) ? base : slugFromTitle(base);
  if (!used.has(root)) return root;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const candidate = `${cutSlug(root, MAX_PAGE_SLUG_LENGTH - suffix.length)}${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
}

export type PageSlugRefusal = "bad_slug" | "duplicate_slug";

export type PageSlugCheck =
  | { readonly ok: true; readonly slug: string }
  | { readonly ok: false; readonly reason: PageSlugRefusal };

/**
 * A slug chosen by an editor: trimmed and lowercased, then it must already be
 * a slug (no silent rewrite of what they typed), and unique among `existing`
 * pages of THIS community other than `selfId`.
 */
export function checkPageSlug(
  value: unknown,
  existing: readonly Pick<PageRow, "id" | "slug">[],
  selfId: string | null = null
): PageSlugCheck {
  const slug = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!isPageSlug(slug)) return { ok: false, reason: "bad_slug" };
  if (existing.some((p) => (p.id ?? null) !== selfId && p.slug === slug)) return { ok: false, reason: "duplicate_slug" };
  return { ok: true, slug };
}

// ── Text fields ──────────────────────────────────────────────────────────────

export type PageTitleCheck =
  | { readonly ok: true; readonly title: string }
  | { readonly ok: false; readonly reason: "empty_title" | "title_too_long" };

/** Trimmed, whitespace runs made one space, required, at most 80 characters. */
export function checkPageTitle(value: unknown): PageTitleCheck {
  const clean = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!clean) return { ok: false, reason: "empty_title" };
  if (clean.length > MAX_PAGE_TITLE_LENGTH) return { ok: false, reason: "title_too_long" };
  return { ok: true, title: clean };
}

export type PageIntroCheck =
  | { readonly ok: true; readonly intro: string | null }
  | { readonly ok: false; readonly reason: "intro_too_long" };

/** Optional: trimmed, blank as null, at most 600 characters. */
export function checkPageIntro(value: unknown): PageIntroCheck {
  if (value == null) return { ok: true, intro: null };
  const clean = String(value).replace(/\r\n/g, "\n").trim();
  if (!clean) return { ok: true, intro: null };
  if (clean.length > MAX_PAGE_INTRO_LENGTH) return { ok: false, reason: "intro_too_long" };
  return { ok: true, intro: clean };
}

const ICON_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * A lucide icon name without a prefix ("building-2"), as NavEntry.icon takes
 * it; a "lucide:" or "i-lucide-" prefix is dropped. Blank is null. Anything
 * else is refused rather than stored for the nav to choke on.
 */
export function checkPageNavIcon(value: unknown):
  | { readonly ok: true; readonly icon: string | null }
  | { readonly ok: false; readonly reason: "bad_icon" } {
  if (value == null) return { ok: true, icon: null };
  const clean = String(value).trim().replace(/^lucide:/, "").replace(/^i-lucide-/, "");
  if (!clean) return { ok: true, icon: null };
  if (clean.length > MAX_PAGE_NAV_ICON_LENGTH || !ICON_RE.test(clean)) return { ok: false, reason: "bad_icon" };
  return { ok: true, icon: clean };
}

// ── Nav slot and pins ────────────────────────────────────────────────────────

export type PageNavRefusal = "bad_nav_slot" | "menu_needs_public" | "pin_limit";

/**
 * May this page take `slot`? `public_menu` is for public pages only (it is a
 * link in the landing's own nav). `pinned` is at most MAX_PINNED_PAGES per
 * community: `pages` is every page of THIS community, this one included or
 * not (`selfId` is skipped).
 */
export function checkPageNavSlot(
  slot: unknown,
  visibility: unknown,
  pages: readonly Pick<PageRow, "id" | "nav_slot">[],
  selfId: string | null = null
): { readonly ok: true; readonly slot: PageNavSlot } | { readonly ok: false; readonly reason: PageNavRefusal } {
  const s = pageNavSlotOf(slot);
  if (!s) return { ok: false, reason: "bad_nav_slot" };
  if (s === "public_menu" && pageVisibilityOf(visibility) !== "public") return { ok: false, reason: "menu_needs_public" };
  if (s === "pinned") {
    const others = pages.filter((p) => (p.id ?? null) !== selfId && pageNavSlotOf(p.nav_slot) === "pinned").length;
    if (others >= MAX_PINNED_PAGES) return { ok: false, reason: "pin_limit" };
  }
  return { ok: true, slot: s };
}

// ── The page limit ───────────────────────────────────────────────────────────

/** May a community holding `count` pages (drafts included) add one? 409 `page_limit` otherwise. */
export function decidePageCreate(
  count: number,
  limit: number = PAGE_LIMIT
): { readonly ok: true } | { readonly ok: false; readonly reason: "page_limit"; readonly count: number; readonly limit: number } {
  return count >= limit ? { ok: false, reason: "page_limit", count, limit } : { ok: true };
}

// ── Refusal texts ────────────────────────────────────────────────────────────

export type PageRefusal =
  | PageSlugRefusal
  | "empty_title"
  | "title_too_long"
  | "intro_too_long"
  | "bad_icon"
  | "bad_visibility"
  | "bad_status"
  | PageNavRefusal
  | "page_limit"
  | "too_many_blocks"
  | "too_large"
  | "live_block_on_public";

export const PAGE_REFUSAL_TEXT: Record<PageRefusal, string> = {
  bad_slug: `A page's address is lowercase letters, digits and dashes, at most ${MAX_PAGE_SLUG_LENGTH} characters.`,
  duplicate_slug: "Another page already has that address.",
  empty_title: "Give the page a title.",
  title_too_long: `A page's title is at most ${MAX_PAGE_TITLE_LENGTH} characters.`,
  intro_too_long: `A page's intro is at most ${MAX_PAGE_INTRO_LENGTH} characters.`,
  bad_icon: "Choose an icon from the list.",
  bad_visibility: "Choose who sees the page.",
  bad_status: "A page is a draft or published.",
  bad_nav_slot: "Choose where the page is offered.",
  menu_needs_public: "Only a public page can go in the public site's menu.",
  pin_limit: `At most ${MAX_PINNED_PAGES} pages can be pinned. Unpin one first.`,
  page_limit: `A community has at most ${PAGE_LIMIT} pages, drafts included. Delete one first.`,
  too_many_blocks: `A page has at most ${MAX_PAGE_BLOCKS} blocks.`,
  too_large: "This page is too large to save. Shorten it or split it into two pages.",
  live_block_on_public: "A public page can't show decisions, ideas, documents or maps. Make the page for members, or remove those blocks.",
};
