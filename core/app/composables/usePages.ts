/**
 * usePages — the client side of /api/org/pages (docs/spec-pages.md, "Routes").
 *
 * Members get the pages they may open (no bodies); whoever edits pages (an
 * admin, or the `pages` area) also gets every page with its status and the
 * count against the limit, the full body of one page, and the writes. **What
 * the caller may do comes from the route** (`canEdit`), never inferred here,
 * and every refusal carries the route's sentence (`pageErrorOf`).
 *
 * Thin by design: each function is one request and returns the route's
 * answer. The pages keep their own state.
 */
import { widthPreset, withPreset, type AssetPreset } from "#core/shared/asset-url";
import { failureReason } from "#core/shared/failure-reason";
import type { PageBlock } from "#core/shared/pages/blocks";
import type { PagePreviewAudience } from "#core/shared/pages/access";
import type { PageNavSlot, PageStatus, PageVisibility } from "#core/shared/pages/records";
import type { PageCoverOut, PageEditItemOut, PageListItemOut } from "#core/server/utils/page-reads";
import type { ResolvedPageBlock } from "#core/server/utils/page-blocks";

export type PageListItem = PageListItemOut;
export type PageEditItem = PageEditItemOut;
export type PageCover = PageCoverOut;
export type ResolvedBlock = ResolvedPageBlock;

export interface PageList {
  /** The published pages the caller reaches as a member, listed in the nav. */
  pages: PageListItem[];
  pinned: PageListItem[];
  canEdit: boolean;
  /** Editors only: every page, drafts included, and the count against the limit. */
  edit?: { pages: PageEditItem[]; count: number; limit: number };
}

export interface PageHead {
  id: string;
  slug: string;
  title: string;
  intro: string | null;
  cover: PageCover | null;
  visibility: PageVisibility | string;
  nav_slot: PageNavSlot | string;
  nav_icon: string | null;
  /** Editors only. */
  status?: PageStatus | string;
  sort?: number | null;
  published_at?: string | null;
  date_updated?: string | null;
}

export interface PageRead {
  page: PageHead;
  blocks: ResolvedBlock[];
  canEdit: boolean;
  /** Editors only: every stored block, switched-off ones too. */
  body?: PageBlock[];
  /** Editors only: ids of blocks whose record is gone. */
  missing?: string[];
  preview?: { audience: PagePreviewAudience; opens: boolean };
}

/** A PATCH: any field of the page. `pageSlug` is the page's address (`slug` names the community). */
export interface PagePatch {
  title?: string;
  pageSlug?: string;
  intro?: string | null;
  cover?: string | null;
  visibility?: PageVisibility;
  status?: PageStatus;
  navSlot?: PageNavSlot;
  navIcon?: string | null;
  blocks?: PageBlock[];
}

/** The page settings the editor holds while editing (the settings sheet edits them in place). */
export interface PageSettingsDraft {
  title: string;
  pageSlug: string;
  intro: string;
  cover: string | null;
  visibility: PageVisibility;
  status: PageStatus;
  navSlot: PageNavSlot;
  navIcon: string;
}

export interface PageWriteResult {
  page: PageEditItem;
  body: PageBlock[];
}

export interface PageUpload {
  file: { id: string; type: string | null; width: number | null; height: number | null };
  page?: PageEditItem;
}

/**
 * What a refused page request says: the route's sentence, its `reason`, and
 * for `page_limit` the count and the limit.
 */
export function pageErrorOf(
  e: unknown,
  fallback: string
): { message: string; reason: string | null; count: number | null; limit: number | null } {
  const body = (e as { data?: { data?: Record<string, unknown> } } | null)?.data;
  const data = body?.data ?? {};
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return {
    message: failureReason(e, fallback),
    reason: typeof data.reason === "string" ? data.reason : null,
    count: num(data.count),
    limit: num(data.limit),
  };
}

export const usePages = () => {
  const selectedOrgId = useState<string | null>("selectedOrgId", () => null);
  const route = useRoute();

  /** The URL's community wins over the stored selection (as useSpaces does). */
  const orgParam = (): Record<string, string> => {
    const slug = String(route.params?.slug ?? "").trim();
    if (slug) return { slug };
    return selectedOrgId.value ? { orgId: selectedOrgId.value } : {};
  };
  const base = "/api/org/pages";
  // A write can change the member nav (a page published, pinned, moved or
  // deleted): the nav's pages ride on the role context, so read it again.
  const role = useRoleContext();
  const thenNav = <T>(p: Promise<T>): Promise<T> =>
    p.then((r) => {
      void role.load(true);
      return r;
    });
  const one = (id: string) => `${base}/${encodeURIComponent(id)}`;

  const list = () => $fetch<PageList>(base, { query: orgParam() });

  /** One page by its address; `preview` renders it as that audience would see it (editors). */
  const get = (pageSlug: string, preview?: PagePreviewAudience | null) =>
    $fetch<PageRead>(`${base}/by-slug/${encodeURIComponent(pageSlug)}`, {
      query: { ...orgParam(), ...(preview ? { preview } : {}) },
    });

  /** A new draft for members; the address comes from the title unless `pageSlug` is sent. */
  const create = (input: { title: string; pageSlug?: string }) =>
    $fetch<PageWriteResult>(base, { method: "POST", body: { ...orgParam(), ...input } });

  const update = (id: string, patch: PagePatch) =>
    thenNav($fetch<PageWriteResult>(one(id), { method: "PATCH", body: { ...orgParam(), ...patch } }));

  const remove = (id: string) => thenNav($fetch<{ deleted: string }>(one(id), { method: "DELETE", query: orgParam() }));

  /** Every page of the community, drafts included, in the new order. */
  const reorder = (ids: string[]) => thenNav($fetch<unknown>(`${base}/order`, { method: "PUT", body: { ...orgParam(), ids } }));

  /**
   * Upload an image for the page: `cover` sets the cover at once; `block`
   * returns an id to put in a content block's images, named by the next PATCH.
   */
  const upload = (id: string, file: File, use: "cover" | "block" = "block") => {
    const form = new FormData();
    for (const [k, v] of Object.entries(orgParam())) form.append(k, v);
    form.append("use", use);
    form.append("file", file);
    return $fetch<PageUpload>(`${one(id)}/files`, { method: "POST", body: form });
  };

  /**
   * The URL of a page image. A public page's images go through the public
   * page-file route (it serves a file only once the page is published and
   * public); any other page's through the signed-in asset proxy. The editor
   * passes `editing`: it always reads through the asset proxy, which opens
   * every page to an editor, so a public page's images show while it is
   * still a draft. `size` is a named preset, or a width in pixels, served at
   * the smallest full-width preset that covers it (asset-url.ts).
   */
  const imageUrl = (fileId: string, visibility: string | null | undefined, size?: number | AssetPreset, editing = false) => {
    const path =
      visibility === "public" && !editing ? `/api/public/page-files/${fileId}` : `/api/directus/assets/${fileId}`;
    if (!size) return path;
    return withPreset(path, typeof size === "number" ? widthPreset(size) : size);
  };

  return { orgParam, list, get, create, update, remove, reorder, upload, imageUrl };
};

/** A record a live block can name, for the editor's pickers. */
export interface PageBlockSource {
  id: string;
  label: string;
  /** A line under it (a decision's status, a folder's path). */
  hint?: string | null;
}

export interface PageBlockSources {
  polls: PageBlockSource[];
  ideaCategories: PageBlockSource[];
  documentCategories: PageBlockSource[];
  documentFolders: PageBlockSource[];
  maps: PageBlockSource[];
  /** The lists that could not be read (the caller is told, the picker stays empty). */
  failed: string[];
}

/**
 * The records the editor's live-block pickers offer, read from each record's
 * own list route as the editor sees them (Pages has no picker route of its
 * own): decisions (GET /api/org/polls, drafts included for whoever runs them),
 * idea categories, the documents library's categories and folders (as the
 * Documents pages read them) and space maps. A list the caller may not read
 * comes back empty and is named in `failed`.
 */
export const usePageBlockSources = () => {
  const pagesApi = usePages();
  const { list: listCategories } = useDirectusItems("hoa_document_categories");

  const sources = ref<PageBlockSources>({ polls: [], ideaCategories: [], documentCategories: [], documentFolders: [], maps: [], failed: [] });
  const loaded = ref(false);
  const loading = ref(false);

  const POLL_STATUS: Record<string, string> = { draft: "Draft", open: "Open", closed: "Closed" };

  async function load(org: { id: string | null; folder: string | null }) {
    if (loading.value) return;
    loading.value = true;
    const q = pagesApi.orgParam();
    const failed: string[] = [];
    const attempt = async <T>(name: string, fn: () => Promise<T[]>): Promise<T[]> => {
      try {
        return await fn();
      } catch {
        failed.push(name);
        return [];
      }
    };
    const [polls, ideaCategories, documentCategories, documentFolders, maps] = await Promise.all([
      attempt("decisions", async () => {
        const res = await $fetch<{ polls: { id: string; title: string; status: string | null }[] }>("/api/org/polls", {
          query: { ...q, statuses: "draft,open,closed" },
        });
        return res.polls.map((p) => ({ id: p.id, label: p.title || "Untitled decision", hint: POLL_STATUS[p.status ?? ""] ?? p.status }));
      }),
      attempt("idea categories", async () => {
        const res = await $fetch<{ categories: { id: string; label: string; archived: boolean }[] }>("/api/org/ideas/categories", { query: q });
        return res.categories.map((c) => ({ id: c.id, label: c.label, hint: c.archived ? "Archived" : null }));
      }),
      attempt("document categories", async () => {
        if (!org.id) return [];
        const rows = (await listCategories({
          fields: ["id", "name"],
          filter: { organization: { _eq: org.id } },
          sort: ["sort", "name"],
        })) as { id: string; name: string | null }[];
        return (rows ?? []).map((c) => ({ id: String(c.id), label: c.name || "Untitled category" }));
      }),
      attempt("document folders", async () => {
        // The community's library tree, Records left out, read by the app
        // (GET /api/org/pages/folders): the caller's own folder read answers
        // top-level folders only.
        const { root, folders: all } = await $fetch<{ root: string; folders: { id: string; name: string; parent: string }[] }>("/api/org/pages/folders", { query: q });
        const byParent = new Map<string, typeof all>();
        for (const f of all) byParent.set(f.parent, [...(byParent.get(f.parent) ?? []), f]);
        // The root itself first (documents filed at the top), then its tree, each with its path.
        const out: PageBlockSource[] = [{ id: root, label: "Library (top level)", hint: null }];
        const walk = (parent: string, path: string[]) => {
          for (const f of [...(byParent.get(parent) ?? [])].sort((a, b) => a.name.localeCompare(b.name))) {
            out.push({ id: f.id, label: f.name, hint: path.length ? path.join(" › ") : null });
            walk(f.id, [...path, f.name]);
          }
        };
        walk(root, []);
        return out;
      }),
      attempt("maps", async () => {
        const res = await $fetch<{ maps: { id: string; title: string }[] }>("/api/org/spaces/maps", { query: q });
        return res.maps.map((m) => ({ id: m.id, label: m.title || "Untitled map" }));
      }),
    ]);
    sources.value = { polls, ideaCategories, documentCategories, documentFolders, maps, failed };
    loaded.value = true;
    loading.value = false;
  }

  return { sources, loaded, loading, load };
};
