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
 *            `banner`, `info_cards`, `option_cards`, `compare`
 *                       (docs/spec-page-themes.md §2)
 *            `custom`   a section built in code for one community, named by
 *                       key (./custom.ts); nothing of it is stored but the key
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
import { normalizeLandingBlock, normalizeLinks, type LandingBlock, type LandingFaqItem, type LandingLink } from "../utils/landing";
import { customSectionOf } from "./custom";
import { MAX_PAGE_BLOCKS, MAX_PAGE_JSON_BYTES, pageVisibilityOf } from "./records";

export const WRITTEN_PAGE_BLOCK_TYPES = ["content", "faq", "banner", "info_cards", "option_cards", "compare", "custom"] as const;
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

/** What every written block but `content` may carry above itself; all empty means no head. */
export interface PageSectionHead {
  number_label?: string;
  category?: string;
  title?: string;
  /** Plain text; line breaks kept. */
  body?: string;
  /** Keep the band, number column and background of the section above. */
  continues?: boolean;
}

export const MAX_NUMBER_LABEL_LENGTH = 8;
export const MAX_CATEGORY_LENGTH = 40;
export const MAX_SECTION_BODY_LENGTH = 2000;
export const MAX_INFO_ITEMS = 16;
export const MAX_OPTIONS = 9;
export const MAX_COMPARE_ROWS = 20;
export const MAX_COMPARE_COLUMNS = 4;
export const MIN_COMPARE_COLUMNS = 2;
export const COMPARE_TONES = ["none", "good", "warn", "bad"] as const;
export type CompareTone = (typeof COMPARE_TONES)[number];

export interface PageImage {
  file: string;
  alt: string;
  fit: "cover" | "contain";
}

export interface PageBannerBlock {
  id: string;
  type: "banner";
  enabled: boolean;
  eyebrow: string;
  tagline: string;
}

export interface PageInfoItem {
  label?: string;
  title?: string;
  text?: string;
  value?: string;
  links: LandingLink[];
}

export interface PageInfoCardsBlock extends PageSectionHead {
  id: string;
  type: "info_cards";
  enabled: boolean;
  columns: number;
  items: PageInfoItem[];
}

export interface PageOption {
  eyebrow?: string;
  title: string;
  text?: string;
  chips: string[];
  images: PageImage[];
  links: LandingLink[];
  selected: boolean;
}

/** An email "vote": nothing is recorded or sent by the app. */
export interface PageOptionVote {
  email: string;
  subject: string;
  /** ISO datetime. */
  deadline: string | null;
  closed: boolean;
  note: string;
}

export interface PageOptionCardsBlock extends PageSectionHead {
  id: string;
  type: "option_cards";
  enabled: boolean;
  columns: number;
  options: PageOption[];
  vote?: PageOptionVote;
}

export interface PageCompareCell {
  text: string;
  tone: CompareTone;
}

export interface PageCompareBlock extends PageSectionHead {
  id: string;
  type: "compare";
  enabled: boolean;
  columns: string[];
  rows: { label: string; cells: PageCompareCell[] }[];
  footnote: string;
}

/** A section built in code for one community (./custom.ts). */
export interface PageCustomBlock {
  id: string;
  type: "custom";
  enabled: boolean;
  /** A key of CUSTOM_SECTIONS. */
  key: string;
}

export interface PageFaqBlock extends PageSectionHead {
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
export type PageWrittenBlock =
  | PageContentBlock
  | PageFaqBlock
  | PageBannerBlock
  | PageInfoCardsBlock
  | PageOptionCardsBlock
  | PageCompareBlock
  | PageCustomBlock;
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
  // Head fields only when set, so an older body reads back as stored.
  const head = Object.fromEntries(Object.entries(sectionHead(b)).filter(([k, v]) => k !== "title" && v));
  return { id, type: "faq", enabled: b.enabled !== false, title: text(b.title, MAX_BLOCK_HEADING_LENGTH), items, ...head };
}

function sectionHead(b: Record<string, any>): Required<PageSectionHead> {
  return {
    number_label: text(b.number_label, MAX_NUMBER_LABEL_LENGTH),
    category: text(b.category, MAX_CATEGORY_LENGTH),
    title: text(b.title, MAX_BLOCK_HEADING_LENGTH),
    body: text(b.body, MAX_SECTION_BODY_LENGTH),
    continues: b.continues === true,
  };
}

const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/** The named strings that are set, each cut to its length. */
function strings<K extends string>(src: any, limits: Record<K, number>): Partial<Record<K, string>> {
  const out: Partial<Record<K, string>> = {};
  for (const key of Object.keys(limits) as K[]) {
    const v = text(src?.[key], limits[key]);
    if (v) out[key] = v;
  }
  return out;
}

function normalizeImages(raw: unknown, max: number): PageImage[] {
  return list(raw)
    .filter((im) => refOf(im?.file))
    .slice(0, max)
    .map((im) => ({ file: refOf(im.file)!, alt: text(im.alt, 120), fit: im.fit === "contain" ? "contain" : "cover" }));
}

function normalizeInfoCards(b: Record<string, any>, id: string): PageInfoCardsBlock {
  const items = list(b.items)
    .map((it): PageInfoItem => ({ ...strings(it, { label: 40, title: 80, text: 1000, value: 24 }), links: normalizeLinks(it?.links, 4) }))
    .filter((it) => it.title || it.text || it.value)
    .slice(0, MAX_INFO_ITEMS);
  return { id, type: "info_cards", enabled: b.enabled !== false, ...sectionHead(b), columns: clampInt(b.columns, 1, 3, 1), items };
}

/** One plain address: nothing that could add a header or a second recipient to the mailto. */
const VOTE_EMAIL = /^[^\s,;:?&#%<>"'()\\@]+@[^\s,;:?&#%<>"'()\\@]+\.[^\s,;:?&#%<>"'()\\@.]+$/;

function normalizeVote(raw: any): PageOptionVote | null {
  const email = text(raw?.email);
  if (!VOTE_EMAIL.test(email) || email.length > 254) return null;
  const deadline = text(raw.deadline);
  return {
    email,
    subject: text(raw.subject, 120),
    deadline: /^\d{4}-\d{2}-\d{2}T/.test(deadline) && Number.isFinite(Date.parse(deadline)) ? deadline : null,
    closed: raw.closed === true,
    note: text(raw.note, 300),
  };
}

function normalizeOptionCards(b: Record<string, any>, id: string): PageOptionCardsBlock {
  const options = list(b.options)
    .map((o): PageOption => ({
      title: "",
      ...strings(o, { eyebrow: 30, title: 80, text: 600 }),
      chips: list(o?.chips).map((c) => text(c, 40)).filter(Boolean).slice(0, 8),
      images: normalizeImages(o?.images, 2),
      links: normalizeLinks(o?.links, 3),
      selected: o?.selected === true,
    }))
    .filter((o) => o.title)
    .slice(0, MAX_OPTIONS);
  const vote = normalizeVote(b.vote);
  return {
    id,
    type: "option_cards",
    enabled: b.enabled !== false,
    ...sectionHead(b),
    columns: clampInt(b.columns, 1, 3, 2),
    options,
    ...(vote ? { vote } : {}),
  };
}

function normalizeCompare(b: Record<string, any>, id: string): PageCompareBlock {
  // Headings keep their place even when blank, so cells stay under their column.
  const columns = list(b.columns).slice(0, MAX_COMPARE_COLUMNS).map((c) => text(c, 40));
  const rows = list(b.rows)
    .map((r) => ({
      label: text(r?.label, 80),
      cells: columns.map((_, i): PageCompareCell => {
        const cell = list(r?.cells)[i];
        return { text: text(cell?.text, 60), tone: (COMPARE_TONES as readonly string[]).includes(cell?.tone) ? cell.tone : "none" };
      }),
    }))
    .filter((r) => r.label || r.cells.some((c) => c.text))
    .slice(0, MAX_COMPARE_ROWS);
  return { id, type: "compare", enabled: b.enabled !== false, ...sectionHead(b), columns, rows, footnote: text(b.footnote, 300) };
}

function normalizeWritten(b: Record<string, any>, id: string, index: number): PageWrittenBlock {
  switch (b.type as WrittenPageBlockType) {
    case "content":
      return normalizeLandingBlock({ ...b, id }, index) as PageContentBlock;
    case "faq":
      return normalizeFaq(b, id);
    case "banner":
      return { id, type: "banner", enabled: b.enabled !== false, eyebrow: text(b.eyebrow, 60), tagline: text(b.tagline, 120) };
    case "info_cards":
      return normalizeInfoCards(b, id);
    case "option_cards":
      return normalizeOptionCards(b, id);
    case "compare":
      return normalizeCompare(b, id);
    case "custom":
      return { id, type: "custom", enabled: b.enabled !== false, key: text(b.key) };
  }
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
  /** A banner after the first one: a page has one. */
  readonly extraBanner: number;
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
  const dropped = { unknown: 0, reserved: 0, liveOnPublic: 0, overLimit: 0, extraBanner: 0 };
  let hasBanner = false;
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
    if (type === "custom") {
      // Only a section that exists; one that reads member data is live to a public page.
      const section = customSectionOf(text(b.key));
      if (!section) return void dropped.unknown++;
      if (isPublic && section.memberData) return void dropped.liveOnPublic++;
    }
    if (type === "banner" && hasBanner) return void dropped.extraBanner++;
    if (blocks.length >= MAX_PAGE_BLOCKS) return void dropped.overLimit++;
    if (type === "banner") hasBanner = true;

    let id = typeof b.id === "string" && b.id.trim() ? b.id.trim() : `pb_${type}_${index}`;
    if (ids.has(id)) id = `pb_${type}_${index}`;
    while (ids.has(id)) id = `${id}_`;
    ids.add(id);

    blocks.push(LIVE.has(type) ? normalizeLive(b, id, type as LivePageBlockType) : normalizeWritten(b, id, index));
  });
  return { blocks, dropped };
}

/** `normalizePageBlocksWithReport`, the blocks only: what every read uses. */
export function normalizePageBlocks(raw: unknown, options: NormalizePageBlocksOptions = {}): PageBlock[] {
  return normalizePageBlocksWithReport(raw, options).blocks;
}

// ── Email votes ─────────────────────────────────────────────────────────────

/** Open until switched off or past its deadline. `deadline` is the date to show, when there is one. */
export function voteState(vote: Pick<PageOptionVote, "closed" | "deadline">, now: Date): { open: boolean; deadline: Date | null } {
  const deadline = vote.deadline ? new Date(vote.deadline) : null;
  const passed = !!deadline && now.getTime() > deadline.getTime();
  const open = !vote.closed && !passed;
  // Closed by hand before its date: that date would not say when it closed.
  return { open, deadline: open || passed ? deadline : null };
}

/** The mailto that casts a vote for `title`. The address passed the normalizer's rule. */
export function voteHref(vote: Pick<PageOptionVote, "email" | "subject">, title: string): string {
  return `mailto:${vote.email}?subject=${encodeURIComponent(vote.subject ? `${vote.subject}: ${title}` : title)}`;
}

// ── Write checks ────────────────────────────────────────────────────────────

/**
 * Does this body hold a live block while the page is public? The PATCH
 * refusal (400 `live_block_on_public`). Reads the body as SENT, before the
 * normalizer would drop them, so an editor is refused rather than surprised.
 */
export function liveBlockOnPublic(raw: unknown, visibility: unknown): boolean {
  if (pageVisibilityOf(visibility) !== "public" || !Array.isArray(raw)) return false;
  return raw.some((b) => {
    if (!b || typeof b !== "object") return false;
    const { type, key } = b as { type?: unknown; key?: unknown };
    return isLivePageBlockType(type) || (type === "custom" && customSectionOf(key)?.memberData === true);
  });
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
 * Every file the body names (content block and option card images, and a
 * custom section's own files), for the
 * files rule (`mayOpenPageFile`: a file no page names is served to no one) and
 * the storage counter on delete. The cover is the page's own column.
 */
export function pageBlockFileIds(blocks: readonly PageBlock[]): string[] {
  const out: string[] = [];
  for (const b of blocks) {
    const images =
      b.type === "content" ? (b.images ?? []) : b.type === "option_cards" ? b.options.flatMap((o) => o.images) : [];
    for (const im of images) {
      if (im.file && !out.includes(im.file)) out.push(im.file);
    }
    // A custom section's files are its list's, not the stored block's.
    if (b.type === "custom") {
      for (const file of customSectionOf(b.key)?.files ?? []) {
        if (!out.includes(file)) out.push(file);
      }
    }
  }
  return out;
}
