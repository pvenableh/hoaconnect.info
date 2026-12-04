/**
 * A page's body (docs/spec-pages.md, "PageBlock"): the blocks, in order, as
 * stored in `hoa_pages.blocks`, and the normalizer every read and write passes
 * them through (in the style of `normalizeLandingConfig`).
 *
 *   written  `content`  the landing's content block, unchanged (layouts,
 *                       images, stats, features, callout), normalized by the
 *                       landing's own rule
 *            `faq`      questions and answers, inline on the block (the
 *                       landing keeps its FAQ on the config; a page's is here)
 *   live     `decision`   pollId
 *            `ideas`      categoryId?, limit 3–12, sort new · supported
 *            `documents`  categoryId or folderId, limit
 *            `space_map`  mapId
 *
 * A live block names a record, never copies it: the server resolves it for
 * each viewer with the record's own rule (core/server/utils/page-blocks.ts,
 * step 2). `connection_feed` is reserved for block 4 and dropped until then.
 *
 * Every live block reads member data, so a public page holds none (Decided
 * 2): the normalizer drops them from a public page, and `liveBlockOnPublic`
 * is the PATCH refusal (400 `live_block_on_public`), so an editor is told
 * rather than silently losing blocks.
 *
 * Pure: no Directus, no H3.
 */
import { normalizeLandingBlock, type LandingBlock, type LandingFaqItem } from "../utils/landing";
import { MAX_PAGE_BLOCKS, MAX_PAGE_JSON_BYTES, pageVisibilityOf } from "./records";

export const WRITTEN_PAGE_BLOCK_TYPES = ["content", "faq"] as const;
export const LIVE_PAGE_BLOCK_TYPES = ["decision", "ideas", "documents", "space_map"] as const;
/** Reserved: block 4 (Connections) builds it. Dropped until then. */
export const RESERVED_PAGE_BLOCK_TYPES = ["connection_feed"] as const;

export type WrittenPageBlockType = (typeof WRITTEN_PAGE_BLOCK_TYPES)[number];
export type LivePageBlockType = (typeof LIVE_PAGE_BLOCK_TYPES)[number];
export type PageBlockType = WrittenPageBlockType | LivePageBlockType;

export const PAGE_BLOCK_TYPES: readonly PageBlockType[] = [...WRITTEN_PAGE_BLOCK_TYPES, ...LIVE_PAGE_BLOCK_TYPES];

/** The ideas board's own sorts (core/shared/ideas/view.ts IDEA_SORTS): newest, most supported. */
export const PAGE_IDEAS_SORTS = ["new", "supported"] as const;
export type PageIdeasSort = (typeof PAGE_IDEAS_SORTS)[number];

export const MIN_IDEAS_LIMIT = 3;
export const MAX_IDEAS_LIMIT = 12;
export const DEFAULT_IDEAS_LIMIT = 6;
export const MIN_DOCUMENTS_LIMIT = 1;
export const MAX_DOCUMENTS_LIMIT = 20;
export const DEFAULT_DOCUMENTS_LIMIT = 6;
export const MAX_BLOCK_HEADING_LENGTH = 120;

/** The landing's content block, as is. */
export type PageContentBlock = LandingBlock & { type: "content" };

export interface PageFaqBlock {
  id: string;
  type: "faq";
  enabled: boolean;
  /** Section heading ("Common questions"); empty uses the renderer's own. */
  title: string;
  items: LandingFaqItem[];
}

interface LiveBlockBase {
  id: string;
  enabled: boolean;
  /** Optional heading over the block; empty uses the record's own title. */
  heading?: string;
}

export interface PageDecisionBlock extends LiveBlockBase {
  type: "decision";
  pollId: string | null;
}

export interface PageIdeasBlock extends LiveBlockBase {
  type: "ideas";
  categoryId: string | null;
  limit: number;
  sort: PageIdeasSort;
}

export interface PageDocumentsBlock extends LiveBlockBase {
  type: "documents";
  categoryId: string | null;
  folderId: string | null;
  limit: number;
}

export interface PageSpaceMapBlock extends LiveBlockBase {
  type: "space_map";
  mapId: string | null;
}

export type PageLiveBlock = PageDecisionBlock | PageIdeasBlock | PageDocumentsBlock | PageSpaceMapBlock;
export type PageWrittenBlock = PageContentBlock | PageFaqBlock;
export type PageBlock = PageWrittenBlock | PageLiveBlock;

const LIVE = new Set<string>(LIVE_PAGE_BLOCK_TYPES);
const KNOWN = new Set<string>(PAGE_BLOCK_TYPES);

export function isLivePageBlockType(type: unknown): type is LivePageBlockType {
  return typeof type === "string" && LIVE.has(type);
}

export function isLivePageBlock(block: { type?: unknown }): block is PageLiveBlock {
  return isLivePageBlockType(block?.type);
}

// ── Normalizing ─────────────────────────────────────────────────────────────

const text = (v: unknown, max?: number): string => {
  const s = typeof v === "string" ? v.trim() : "";
  return max ? s.slice(0, max) : s;
};

const refOf = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

const clampInt = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
};

function normalizeFaq(b: Record<string, any>, id: string): PageFaqBlock {
  const items: LandingFaqItem[] = Array.isArray(b.items)
    ? b.items
        .filter((f: any) => f && typeof f === "object" && text(f.question) && text(f.answer))
        .map((f: any) => ({ question: text(f.question), answer: text(f.answer) }))
    : [];
  return { id, type: "faq", enabled: b.enabled !== false, title: text(b.title), items };
}

function normalizeLive(b: Record<string, any>, id: string, type: LivePageBlockType): PageLiveBlock {
  const base = { id, enabled: b.enabled !== false, ...(text(b.heading) ? { heading: text(b.heading, MAX_BLOCK_HEADING_LENGTH) } : {}) };
  switch (type) {
    case "decision":
      return { ...base, type, pollId: refOf(b.pollId) };
    case "ideas":
      return {
        ...base,
        type,
        categoryId: refOf(b.categoryId),
        limit: clampInt(b.limit, MIN_IDEAS_LIMIT, MAX_IDEAS_LIMIT, DEFAULT_IDEAS_LIMIT),
        sort: (PAGE_IDEAS_SORTS as readonly string[]).includes(b.sort) ? b.sort : "new",
      };
    case "documents": {
      // One source: a folder when one is named, else a category.
      const folderId = refOf(b.folderId);
      return {
        ...base,
        type,
        categoryId: folderId ? null : refOf(b.categoryId),
        folderId,
        limit: clampInt(b.limit, MIN_DOCUMENTS_LIMIT, MAX_DOCUMENTS_LIMIT, DEFAULT_DOCUMENTS_LIMIT),
      };
    }
    case "space_map":
      return { ...base, type, mapId: refOf(b.mapId) };
  }
}

export interface NormalizePageBlocksOptions {
  /** The page's visibility: a public page keeps no live block. */
  readonly visibility?: unknown;
}

/** What the normalizer left out, so a route or the editor can say so. */
export interface PageBlocksDropped {
  /** Not a block type this build knows (or not an object). */
  readonly unknown: number;
  /** `connection_feed`, until block 4. */
  readonly reserved: number;
  /** Live blocks on a public page. */
  readonly liveOnPublic: number;
  /** Past MAX_PAGE_BLOCKS. */
  readonly overLimit: number;
}

/**
 * Coerce a stored or sent body into `PageBlock[]`: unknown types and
 * `connection_feed` dropped, a public page's live blocks dropped, at most
 * MAX_PAGE_BLOCKS kept (in order), every id a non-empty string unique on the
 * page (a missing or repeated one becomes `pb_<type>_<index>`). A live block
 * with no ref yet is kept (the editor saves one before its record is chosen;
 * it renders nothing until then).
 */
export function normalizePageBlocksWithReport(
  raw: unknown,
  options: NormalizePageBlocksOptions = {}
): { blocks: PageBlock[]; dropped: PageBlocksDropped } {
  const dropped = { unknown: 0, reserved: 0, liveOnPublic: 0, overLimit: 0 };
  const blocks: PageBlock[] = [];
  if (!Array.isArray(raw)) return { blocks, dropped };
  const isPublic = pageVisibilityOf(options.visibility) === "public";
  const ids = new Set<string>();

  raw.forEach((b: any, index: number) => {
    if (!b || typeof b !== "object" || Array.isArray(b)) return void dropped.unknown++;
    const type = b.type;
    if ((RESERVED_PAGE_BLOCK_TYPES as readonly string[]).includes(type)) return void dropped.reserved++;
    if (!KNOWN.has(type)) return void dropped.unknown++;
    if (isPublic && LIVE.has(type)) return void dropped.liveOnPublic++;
    if (blocks.length >= MAX_PAGE_BLOCKS) return void dropped.overLimit++;

    let id = typeof b.id === "string" && b.id.trim() ? b.id.trim() : `pb_${type}_${index}`;
    if (ids.has(id)) id = `pb_${type}_${index}`;
    while (ids.has(id)) id = `${id}_`;
    ids.add(id);

    if (type === "content") {
      const block = normalizeLandingBlock({ ...b, id }, index) as PageContentBlock;
      blocks.push(block);
    } else if (type === "faq") {
      blocks.push(normalizeFaq(b, id));
    } else {
      blocks.push(normalizeLive(b, id, type as LivePageBlockType));
    }
  });
  return { blocks, dropped };
}

/** `normalizePageBlocksWithReport`, the blocks only: what every read uses. */
export function normalizePageBlocks(raw: unknown, options: NormalizePageBlocksOptions = {}): PageBlock[] {
  return normalizePageBlocksWithReport(raw, options).blocks;
}

// ── Write checks ────────────────────────────────────────────────────────────

/**
 * Does this body hold a live block while the page is public? The PATCH
 * refusal (400 `live_block_on_public`). Reads the body as SENT, before the
 * normalizer would drop them, so an editor is refused rather than surprised.
 */
export function liveBlockOnPublic(raw: unknown, visibility: unknown): boolean {
  if (pageVisibilityOf(visibility) !== "public" || !Array.isArray(raw)) return false;
  return raw.some((b) => b && typeof b === "object" && isLivePageBlockType((b as { type?: unknown }).type));
}

/** The body's JSON size in UTF-8 bytes. */
export function pageBodyBytes(raw: unknown): number {
  const json = JSON.stringify(raw ?? []) ?? "[]";
  return new TextEncoder().encode(json).length;
}

export type PageBodyRefusal = "too_many_blocks" | "too_large" | "live_block_on_public";

/**
 * The write check for a body a route was sent: a public page with a live
 * block, more than MAX_PAGE_BLOCKS blocks, or more than MAX_PAGE_JSON_BYTES
 * once normalized is refused. On success, the normalized blocks to store.
 * (Refs are checked against the community's records by the route: `bad_ref`.)
 */
export function checkPageBody(
  raw: unknown,
  visibility: unknown
): { readonly ok: true; readonly blocks: PageBlock[] } | { readonly ok: false; readonly reason: PageBodyRefusal } {
  if (liveBlockOnPublic(raw, visibility)) return { ok: false, reason: "live_block_on_public" };
  const { blocks, dropped } = normalizePageBlocksWithReport(raw, { visibility });
  if (dropped.overLimit > 0) return { ok: false, reason: "too_many_blocks" };
  if (pageBodyBytes(blocks) > MAX_PAGE_JSON_BYTES) return { ok: false, reason: "too_large" };
  return { ok: true, blocks };
}

// ── Refs, for the routes ────────────────────────────────────────────────────

/** Every record the page's live blocks name, by kind, without repeats: one batch reads them all. */
export interface PageBlockRefs {
  readonly polls: string[];
  readonly ideaCategories: string[];
  /** True when an ideas block names no category: the whole board. */
  readonly allIdeas: boolean;
  readonly documentCategories: string[];
  readonly documentFolders: string[];
  readonly maps: string[];
}

/**
 * Every ref the live blocks name. `enabledOnly` for resolution (a switched-off
 * block reads nothing); without it, for the write check (`bad_ref`), which
 * holds a switched-off block to the same rule.
 */
export function pageBlockRefs(blocks: readonly PageBlock[], enabledOnly = false): PageBlockRefs {
  const add = (list: string[], id: string | null) => {
    if (id && !list.includes(id)) list.push(id);
  };
  const refs = { polls: [] as string[], ideaCategories: [] as string[], allIdeas: false, documentCategories: [] as string[], documentFolders: [] as string[], maps: [] as string[] };
  for (const b of blocks) {
    if (enabledOnly && !b.enabled) continue;
    if (b.type === "decision") add(refs.polls, b.pollId);
    else if (b.type === "ideas") b.categoryId ? add(refs.ideaCategories, b.categoryId) : (refs.allIdeas = true);
    else if (b.type === "documents") {
      add(refs.documentCategories, b.categoryId);
      add(refs.documentFolders, b.folderId);
    } else if (b.type === "space_map") add(refs.maps, b.mapId);
  }
  return refs;
}

/**
 * The written blocks only: what a public render, or a signed-in member on a
 * public page, receives (Decided 2), whatever the stored body holds.
 */
export function writtenBlocksOnly(blocks: readonly PageBlock[]): PageWrittenBlock[] {
  return blocks.filter((b): b is PageWrittenBlock => !isLivePageBlock(b));
}

/**
 * Every file the body names (content block images), for the files rule
 * (`mayOpenPageFile`: a file no page names is served to no one) and the
 * storage counter on delete. The cover is the page's own column.
 */
export function pageBlockFileIds(blocks: readonly PageBlock[]): string[] {
  const out: string[] = [];
  for (const b of blocks) {
    if (b.type !== "content") continue;
    for (const im of b.images ?? []) {
      if (im.file && !out.includes(im.file)) out.push(im.file);
    }
  }
  return out;
}
