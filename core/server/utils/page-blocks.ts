/**
 * A page's live blocks, resolved for the caller (docs/spec-pages.md, "Live
 * block resolution"; Decided 1, 2).
 *
 * Every ref on the page is collected with `pageBlockRefs(blocks, true)` (a
 * switched-off block reads nothing) and every record is read in ONE batch
 * with the caller's role context. Each block is then handed to the same pure
 * function its record's own route uses, so a block never shows more than
 * that record's own page would:
 *
 *   decision   `decisionView`, as GET /api/org/polls/:id: the audience, the
 *              results visibility rule, the caller's own vote. A draft renders
 *              nothing, even for whoever runs decisions (the spec: "a draft
 *              decision ... renders nothing until it opens").
 *   ideas      `canSeeIdea` and `ideaOut`, as GET /api/org/ideas with
 *              `category` and `sort`: the ideas the caller may see, with
 *              support counts and their own support, the first `limit`.
 *   documents  the community's PUBLISHED documents in the folder or category,
 *              as the members' Documents page lists them, newest first. Each
 *              opens through `/documents/<id>` (its file through the asset
 *              proxy, as there). For whoever edits the page, also how many
 *              drafts wait in it (`draftCount`), so an empty list explains
 *              itself; a member's answer has no such field.
 *   space_map  `canSeeMap`, `mapSpacesOut` and `mapOut`, as GET
 *              /api/org/spaces/maps/:id: a member sees a map holding one of
 *              their spaces, their own pins in full and every other space a
 *              blank shape.
 *
 * A block the caller may not see is LEFT OUT of the answer: no placeholder
 * that names the record. So is a live block with no record picked yet, one
 * whose record is gone, and a switched-off block.
 *
 * Why the records are a second request: the refs live inside the page's JSON
 * body, so they are known only once the page is read. The page rides with
 * the role context (one request, which also decides the 404); a page with a
 * live block then reads all its records in one more. A page with no live
 * block makes one request.
 */
import type { BatchSpec, ReadSpec } from "./directus-graphql";
import type { RoleContext } from "#core/shared/roles/role-context";
import {
  pageBlockRefs,
  type PageBlock,
  type PageBlockRefs,
  type PageDecisionBlock,
  type PageDocumentsBlock,
  type PageIdeasBlock,
  type PageSpaceMapBlock,
  type PageWrittenBlock,
  isLivePageBlock,
} from "#core/shared/pages/blocks";
import { previewViewer, type PagePreviewAudience } from "#core/shared/pages/access";
import { canSeeDecision, decisionViewerOf, type DecisionViewer } from "#core/shared/decisions/access";
import type { DecisionItem } from "#core/shared/decisions/view";
import { canSeeIdea, canSeeIdeas, canSubmitIdea, ideaViewerOf } from "#core/shared/ideas/access";
import { ideaListSort, ideaOut, type IdeaOut, type IdeaSort } from "#core/shared/ideas/view";
import { refId as ideaRefId } from "#core/shared/ideas/records";
import { canSeeMap, canSeeSpaces, spaceViewerOf } from "#core/shared/spaces/access";
import { refId as spaceRefId } from "#core/shared/spaces/records";
import { mapOut, mapSpacesOut, startsOnBySpace, type SpaceMapOut } from "#core/shared/spaces/view";
import { decisionView } from "#core/shared/decisions/view";
import { DECISION_FIELDS, OPTION_FIELDS, ELIGIBLE_FIELDS, decisionCaller, meSpec, rowsForDecision } from "./decision-reads";
import { OPTION_FILE_FIELDS, OPTION_FILE_JUNCTIONS } from "./decision-files";
import { IDEA_CATEGORY_FIELDS, IDEA_FIELDS, ideaImagesSpec, mySupportsSpec } from "./idea-reads";
import { SPACE_MAP_FIELDS, openAssignmentsSpec, ownLinksFrom, ownUnitLinksSpec, spacesSpec } from "./space-reads";

// ── What a resolved block carries ───────────────────────────────────────────

export interface PageDocumentOut {
  readonly id: string;
  readonly title: string;
  readonly date: string | null;
  readonly category: { readonly id: string; readonly name: string } | null;
  readonly file: { readonly id: string; readonly type: string | null; readonly filename: string | null; readonly filesize: number | null } | null;
  /** The document's own page under the community: `/documents/<id>`. */
  readonly path: string;
}

export type ResolvedDecisionBlock = PageDecisionBlock & { readonly decision: DecisionItem };
export type ResolvedIdeasBlock = PageIdeasBlock & {
  readonly ideas: IdeaOut[];
  readonly category: { readonly id: string; readonly label: string } | null;
  /** May the caller share an idea (the block's "Share an idea" link). */
  readonly canSubmit: boolean;
};
export type ResolvedDocumentsBlock = PageDocumentsBlock & {
  readonly documents: PageDocumentOut[];
  /**
   * The category's name, for the block's heading; null for a folder (a
   * folder is a library folder, a system row the batch does not read).
   */
  readonly sourceName: string | null;
  /** Editors only: the drafts in the folder or category, which the list leaves out. */
  readonly draftCount?: number;
};
export type ResolvedSpaceMapBlock = PageSpaceMapBlock & { readonly map: SpaceMapOut };
/** "Preview as": the block as a sample, with no record content. */
export type SampleLiveBlock = Exclude<PageBlock, PageWrittenBlock> & { readonly sample: true };

export type ResolvedPageBlock =
  | PageWrittenBlock
  | ResolvedDecisionBlock
  | ResolvedIdeasBlock
  | ResolvedDocumentsBlock
  | ResolvedSpaceMapBlock
  | SampleLiveBlock;

// ── The reads ───────────────────────────────────────────────────────────────

const DOCUMENT_FIELDS = [
  "id", "title", "status", "folder", "date_published", "date_created",
  "document_category.id", "document_category.name",
  "file.id", "file.type", "file.filename_download", "file.filesize",
] as const;

const VOTE_FIELDS = [
  "id", "poll", "option_id", "user", "unit", "cast_by.id", "cast_by.first_name", "cast_by.last_name",
  "date_created", "date_updated",
] as const;
const LOG_FIELDS = ["poll", "unit", "member.id", "member.first_name", "member.last_name", "action", "option_ids", "at"] as const;
const COVER_FIELDS = ["cover_image.id", "cover_image.type", "cover_image.title", "cover_image.filename_download", "cover_image.width", "cover_image.height", "cover_image.tone"] as const;

export const hasLiveRefs = (refs: PageBlockRefs): boolean =>
  refs.polls.length + refs.ideaCategories.length + refs.documentCategories.length + refs.documentFolders.length + refs.maps.length > 0 ||
  refs.allIdeas;

/**
 * Every read the refs need, as one batch: what each record's own route reads
 * (decisionSpecs for each decision, the board's ideas, images and supports,
 * the maps with every space and the caller's unit links), for several records
 * at once. Empty when the page has no live block.
 */
export function liveBlockSpecs(
  orgId: string,
  userId: string,
  refs: PageBlockRefs,
  opts: { /** The caller edits pages: count the documents blocks' drafts too. */ drafts?: boolean } = {}
): Record<string, BatchSpec> {
  const org = { _eq: orgId };
  const specs: Record<string, BatchSpec> = {};
  if (refs.polls.length) {
    const polls = [...refs.polls];
    const ofPolls = { poll: { _in: polls }, organization: org };
    specs.dec_poll = { collection: "hoa_polls", filter: { id: { _in: polls }, organization: org }, fields: [...DECISION_FIELDS.filter((f) => f !== "cover_image"), ...COVER_FIELDS], limit: -1 };
    specs.dec_options = { collection: "hoa_poll_options", filter: ofPolls, fields: [...OPTION_FIELDS], sort: ["sort"], limit: -1 };
    specs.dec_votes = { collection: "hoa_poll_votes", filter: ofPolls, fields: [...VOTE_FIELDS], limit: -1 };
    specs.dec_eligible = { collection: "hoa_poll_eligible_units", filter: ofPolls, fields: [...ELIGIBLE_FIELDS], limit: -1 };
    specs.dec_log = { collection: "hoa_poll_vote_log", filter: ofPolls, fields: [...LOG_FIELDS], sort: ["-at"], limit: 500 };
    specs.dec_me = meSpec(userId, org);
    const ofOptions = { hoa_poll_options_id: { poll: { _in: polls }, organization: org } };
    specs.dec_images = { collection: OPTION_FILE_JUNCTIONS.image, filter: ofOptions, fields: [...OPTION_FILE_FIELDS], sort: ["sort"], limit: -1 };
    specs.dec_attachments = { collection: OPTION_FILE_JUNCTIONS.attachment, filter: ofOptions, fields: [...OPTION_FILE_FIELDS], sort: ["sort"], limit: -1 };
  }
  if (refs.allIdeas || refs.ideaCategories.length) {
    const filter: Record<string, unknown> = { organization: org };
    if (!refs.allIdeas) filter.category = { _in: [...refs.ideaCategories] };
    specs.pi_ideas = { collection: "hoa_ideas", filter, fields: [...IDEA_FIELDS], sort: ["-date_created"], limit: 500 };
    specs.pi_images = ideaImagesSpec(orgId, { organization: orgId });
    specs.pi_supports = mySupportsSpec(orgId, userId);
    specs.pi_cats = { collection: "hoa_idea_categories", filter: { organization: org }, fields: [...IDEA_CATEGORY_FIELDS], sort: ["sort"], limit: -1 };
  }
  if (refs.documentCategories.length || refs.documentFolders.length) {
    const sources: Record<string, unknown>[] = [];
    if (refs.documentCategories.length) sources.push({ document_category: { _in: [...refs.documentCategories] } });
    if (refs.documentFolders.length) sources.push({ folder: { _in: [...refs.documentFolders] } });
    specs.pd_docs = {
      collection: "hoa_documents",
      filter: { organization: org, status: { _eq: "published" }, _or: sources },
      fields: [...DOCUMENT_FIELDS],
      sort: ["-date_published", "-date_created"],
      limit: -1,
    };
    if (opts.drafts) {
      specs.pd_drafts = {
        collection: "hoa_documents",
        filter: { organization: org, status: { _eq: "draft" }, _or: sources },
        fields: ["id", "folder", "document_category"],
        limit: -1,
      };
    }
    if (refs.documentCategories.length) {
      specs.pd_cats = { collection: "hoa_document_categories", filter: { id: { _in: [...refs.documentCategories] }, organization: org }, fields: ["id", "name"], limit: -1 };
    }
  }
  if (refs.maps.length) {
    specs.ps_maps = { collection: "hoa_space_maps", filter: { id: { _in: [...refs.maps] }, organization: org }, fields: [...SPACE_MAP_FIELDS], limit: -1 };
    specs.ps_spaces = spacesSpec(orgId);
    specs.ps_open = openAssignmentsSpec(orgId);
    specs.ps_links = ownUnitLinksSpec(orgId, userId);
  }
  return specs;
}

/**
 * The reads a write checks its refs with (`bad_ref`): does each record named
 * exist in THIS community? Folders are checked apart (they belong to the
 * community's library tree, not to a row with an `organization`).
 */
export function refCheckSpecs(orgId: string, refs: PageBlockRefs): Record<string, ReadSpec> {
  const org = { _eq: orgId };
  const specs: Record<string, ReadSpec> = {};
  if (refs.polls.length) specs.ref_polls = { collection: "hoa_polls", filter: { id: { _in: [...refs.polls] }, organization: org }, fields: ["id"], limit: -1 };
  if (refs.ideaCategories.length) {
    specs.ref_icats = { collection: "hoa_idea_categories", filter: { id: { _in: [...refs.ideaCategories] }, organization: org }, fields: ["id"], limit: -1 };
  }
  if (refs.documentCategories.length) {
    specs.ref_dcats = { collection: "hoa_document_categories", filter: { id: { _in: [...refs.documentCategories] }, organization: org }, fields: ["id"], limit: -1 };
  }
  if (refs.maps.length) specs.ref_maps = { collection: "hoa_space_maps", filter: { id: { _in: [...refs.maps] }, organization: org }, fields: ["id"], limit: -1 };
  return specs;
}

/** The refs among `refs` that `rows` (refCheckSpecs's answer) did not find. Folders aside. */
export function missingRefs(refs: PageBlockRefs, rows: Record<string, any[] | undefined>): string[] {
  const found = (key: string) => new Set((rows[key] ?? []).map((r) => String(r?.id)));
  const out: string[] = [];
  const check = (ids: readonly string[], key: string) => {
    const have = found(key);
    for (const id of ids) if (!have.has(id)) out.push(id);
  };
  check(refs.polls, "ref_polls");
  check(refs.ideaCategories, "ref_icats");
  check(refs.documentCategories, "ref_dcats");
  check(refs.maps, "ref_maps");
  return out;
}

// ── Resolving ───────────────────────────────────────────────────────────────

export interface LiveBlockCaller {
  readonly userId: string;
  readonly context: RoleContext;
  /** An active or pending membership here, or an app admin (role context's `allowed`). */
  readonly allowed: boolean;
  readonly now: Date;
}

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** The board's order for a list sort (ideaListSort), applied in memory. */
function sortIdeas(rows: readonly any[], sort: IdeaSort): any[] {
  const keys = ideaListSort(sort);
  return rows.slice().sort((a, b) => {
    for (const k of keys) {
      const desc = k.startsWith("-");
      const f = desc ? k.slice(1) : k;
      const x = f === "support_count" ? num(a?.[f]) : String(a?.[f] ?? "");
      const y = f === "support_count" ? num(b?.[f]) : String(b?.[f] ?? "");
      if (x === y) continue;
      const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
      return desc ? -c : c;
    }
    return 0;
  });
}

function documentOut(row: any): PageDocumentOut {
  const cat = row?.document_category && typeof row.document_category === "object" ? row.document_category : null;
  const file = row?.file && typeof row.file === "object" ? row.file : null;
  return {
    id: String(row.id),
    title: String(row.title ?? ""),
    date: row.date_published ?? row.date_created ?? null,
    category: cat?.id ? { id: String(cat.id), name: String(cat.name ?? "") } : null,
    file: file?.id
      ? { id: String(file.id), type: file.type ?? null, filename: file.filename_download ?? null, filesize: file.filesize == null ? null : num(file.filesize) }
      : null,
    path: `/documents/${row.id}`,
  };
}

/** The decision block as GET /api/org/polls/:id answers `decision`, or null (absent). */
export function resolveDecision(block: PageDecisionBlock, rows: Record<string, any[] | undefined>, caller: LiveBlockCaller): DecisionItem | null {
  if (!block.pollId) return null;
  const viewer = decisionViewerOf(caller.context);
  // The decision read's 403: no live membership here and no office that runs decisions.
  if (!caller.allowed && !viewer.runs) return null;
  const poll = (rows.dec_poll ?? []).find((p) => String(p?.id) === block.pollId);
  if (!poll || poll.status === "draft") return null;
  return decisionView(rowsForDecision(poll, rows as any), decisionCaller(viewer, caller.userId || null, rows.dec_me, caller.now));
}

/** The ideas block: the board's answer for `?category=&sort=`, its first `limit`; null when the caller may not see ideas. */
export function resolveIdeas(
  block: PageIdeasBlock,
  rows: Record<string, any[] | undefined>,
  caller: LiveBlockCaller
): Omit<ResolvedIdeasBlock, keyof PageIdeasBlock> | null {
  const viewer = ideaViewerOf(caller.context, caller.userId || null);
  if (!canSeeIdeas(viewer)) return null;
  const cats = rows.pi_cats ?? [];
  const category = block.categoryId ? cats.find((c) => String(c?.id) === block.categoryId) : null;
  if (block.categoryId && !category) return null;
  const supported = new Set((rows.pi_supports ?? []).map((s) => ideaRefId(s.idea)));
  const mine = (rows.pi_ideas ?? []).filter((r) => !block.categoryId || ideaRefId(r.category) === block.categoryId);
  const ideas = sortIdeas(mine, block.sort)
    .filter((row) => canSeeIdea(row, viewer))
    .slice(0, block.limit)
    .map((row) => ideaOut(row, viewer, { supported: supported.has(String(row.id)), images: rows.pi_images }));
  return {
    ideas,
    category: category ? { id: String(category.id), label: String(category.label ?? "") } : null,
    canSubmit: canSubmitIdea(viewer),
  };
}

/** The documents block: published documents in the folder or category, newest first; null when the caller may not read documents. */
export function resolveDocuments(
  block: PageDocumentsBlock,
  rows: Record<string, any[] | undefined>,
  caller: LiveBlockCaller
): Omit<ResolvedDocumentsBlock, keyof PageDocumentsBlock> | null {
  // Every active member reads the community's published documents; an admin too.
  if (!caller.context.active && !caller.context.hats.admin) return null;
  if (!block.folderId && !block.categoryId) return null;
  // A category of this community (a foreign or deleted one: nothing). A folder
  // filters documents of this community only, so a foreign folder lists none.
  const source = block.folderId ? null : (rows.pd_cats ?? []).find((c) => String(c?.id) === block.categoryId);
  if (block.categoryId && !source) return null;
  const inSource = (d: any) =>
    block.folderId ? String(d?.folder && typeof d.folder === "object" ? d.folder.id : d?.folder) === block.folderId : ideaRefId(d?.document_category) === block.categoryId;
  const docs = (rows.pd_docs ?? []).filter((d) => d?.status === "published" && inSource(d));
  const out = { documents: docs.slice(0, block.limit).map(documentOut), sourceName: source?.name ?? null };
  // Read only for an editor (liveBlockSpecs' `drafts`), so only an editor's answer carries it.
  return rows.pd_drafts ? { ...out, draftCount: rows.pd_drafts.filter(inSource).length } : out;
}

/** The space map block as GET /api/org/spaces/maps/:id answers `map`, or null (absent). */
export function resolveSpaceMap(block: PageSpaceMapBlock, rows: Record<string, any[] | undefined>, caller: LiveBlockCaller): SpaceMapOut | null {
  if (!block.mapId) return null;
  const viewer = spaceViewerOf(caller.context, caller.userId || null, ownLinksFrom(rows.ps_links), caller.now);
  if (!canSeeSpaces(viewer)) return null;
  const map = (rows.ps_maps ?? []).find((m) => String(m?.id) === block.mapId);
  const spaces = rows.ps_spaces ?? [];
  if (!map || !canSeeMap(block.mapId, spaces, viewer)) return null;
  return mapOut(map, mapSpacesOut(spaces.filter((s) => spaceRefId(s.map) === block.mapId), viewer, startsOnBySpace(rows.ps_open)));
}

/**
 * The page's blocks for the caller, in order: written blocks as stored, each
 * live block with what its record's own route would show them, and nothing
 * for a block they may not see (or a switched-off one).
 */
export function resolvePageBlocks(blocks: readonly PageBlock[], rows: Record<string, any[] | undefined>, caller: LiveBlockCaller): ResolvedPageBlock[] {
  const out: ResolvedPageBlock[] = [];
  for (const b of blocks) {
    if (!b.enabled) continue;
    if (!isLivePageBlock(b)) {
      out.push(b);
      continue;
    }
    switch (b.type) {
      case "decision": {
        const decision = resolveDecision(b, rows, caller);
        if (decision) out.push({ ...b, decision });
        break;
      }
      case "ideas": {
        const ideas = resolveIdeas(b, rows, caller);
        if (ideas) out.push({ ...b, ...ideas });
        break;
      }
      case "documents": {
        const docs = resolveDocuments(b, rows, caller);
        if (docs) out.push({ ...b, ...docs });
        break;
      }
      case "space_map": {
        const map = resolveSpaceMap(b, rows, caller);
        if (map) out.push({ ...b, map });
        break;
      }
    }
  }
  return out;
}

/**
 * "Preview as `audience`" (`?preview=`, editors only): the page as a member of
 * that audience would see it, with each live block a SAMPLE (its settings, no
 * record content, since the stand-in viewer has no units or votes of its
 * own). A decision block shows only when that audience would see the
 * decision (open or closed, its audience reaching them); a block whose record
 * is gone, or with none picked, shows nothing, as for a real viewer.
 */
export function previewPageBlocks(blocks: readonly PageBlock[], rows: Record<string, any[] | undefined>, audience: PagePreviewAudience): ResolvedPageBlock[] {
  const stand = previewViewer(audience);
  const decisionViewer: DecisionViewer = { runs: false, active: true, residency: stand.residency, board: stand.board };
  const has = (key: string, id: string | null) => !!id && (rows[key] ?? []).some((r) => String(r?.id) === id);
  const out: ResolvedPageBlock[] = [];
  for (const b of blocks) {
    if (!b.enabled) continue;
    if (!isLivePageBlock(b)) {
      out.push(b);
      continue;
    }
    let shown = false;
    if (b.type === "decision") {
      const poll = (rows.dec_poll ?? []).find((p) => String(p?.id) === b.pollId);
      shown = !!poll && canSeeDecision(poll, decisionViewer);
    } else if (b.type === "ideas") shown = !b.categoryId || has("pi_cats", b.categoryId);
    else if (b.type === "documents") shown = !!b.folderId || has("pd_cats", b.categoryId);
    else if (b.type === "space_map") shown = has("ps_maps", b.mapId);
    if (shown) out.push({ ...b, sample: true });
  }
  return out;
}

/** The live refs a page's body names, for resolution (switched-off blocks read nothing). */
export function resolutionRefs(blocks: readonly PageBlock[]): PageBlockRefs {
  return pageBlockRefs(blocks, true);
}
