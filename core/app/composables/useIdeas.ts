/**
 * useIdeas — the client side of /api/org/ideas (docs/spec-ideas.md, "Routes").
 *
 * Members share ideas, support them and talk them over; whoever runs ideas
 * (admin, a board seat, `feedback`) edits the categories and sees who
 * supports. **Everything goes through the routes**: no Directus policy reads
 * or writes the idea collections, and the routes keep an anonymous idea's
 * author away from every member who is not its author and does not run
 * ideas. What the caller may do comes from the route (`can`, `viewer`),
 * never inferred here.
 *
 * Thin by design: each function is one request and returns the route's
 * answer. The pages (build step 5) keep their own state. The thread goes
 * through `useComments("hoa_ideas", id)`, which routes it here.
 */
import type { IdeaEventOut, IdeaImageOut, IdeaListQuery, IdeaOut, IdeaSort } from "#core/shared/ideas/view";
import type { IdeaEditableField } from "#core/shared/ideas/access";
import type { IdeaStatus } from "#core/shared/ideas/records";

export type Idea = IdeaOut;
export type IdeaImage = IdeaImageOut;
export type IdeaEvent = IdeaEventOut;

export interface IdeaCategory {
  id: string;
  label: string;
  sort: number;
  archived: boolean;
}

export interface IdeaCategories {
  categories: IdeaCategory[];
  /** Ids a new idea may take: the active ones, in order. */
  offered: string[];
  canEdit: boolean;
}

export interface IdeaList {
  ideas: Idea[];
  query: IdeaListQuery;
  viewer: { canRun: boolean; canSubmit: boolean };
}

/** What the caller may do with one idea, as the route resolved it. */
export interface IdeaPermissions {
  canEdit: boolean;
  editableFields: IdeaEditableField[];
  canEditImages: boolean;
  canDelete: boolean;
  canSupport: boolean;
  canWithdraw: boolean;
  canReport: boolean;
  canComment: boolean;
  canRun: boolean;
  canStartProject: boolean;
}

export interface IdeaDetail {
  idea: Idea;
  images: IdeaImage[];
  history: IdeaEvent[];
  can: IdeaPermissions;
}

export interface IdeaSupporter {
  memberId: string | null;
  userId: string | null;
  name: string;
  at: string | null;
}

export interface IdeaListFilters {
  status?: IdeaStatus | null;
  /** A category id, or "none" for ideas with no category. */
  category?: string | null;
  mine?: boolean;
  sort?: IdeaSort;
}

export interface IdeaInput {
  title: string;
  body: string;
  category?: string | null;
  isAnonymous?: boolean;
}

export const useIdeas = () => {
  const selectedOrgId = useState<string | null>("selectedOrgId", () => null);
  const route = useRoute();

  /** The URL's community wins over the stored selection (as usePolls does). */
  const orgParam = (): Record<string, string> => {
    const slug = String(route.params?.slug ?? "").trim();
    if (slug) return { slug };
    return selectedOrgId.value ? { orgId: selectedOrgId.value } : {};
  };
  const base = "/api/org/ideas";
  const one = (id: string) => `${base}/${encodeURIComponent(id)}`;

  // ── Ideas ──────────────────────────────────────────────────────────────────

  const list = (filters: IdeaListFilters = {}) =>
    $fetch<IdeaList>(base, {
      query: {
        ...orgParam(),
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.category ? { category: filters.category } : {}),
        ...(filters.mine ? { mine: "1" } : {}),
        ...(filters.sort ? { sort: filters.sort } : {}),
      },
    });

  const get = (id: string) => $fetch<IdeaDetail>(one(id), { query: orgParam() });

  const create = (input: IdeaInput) => $fetch<{ idea: Idea }>(base, { method: "POST", body: { ...orgParam(), ...input } });

  const update = (id: string, patch: Partial<IdeaInput>) =>
    $fetch<{ idea: Idea }>(one(id), { method: "PATCH", body: { ...orgParam(), ...patch } });

  const remove = (id: string) => $fetch<{ deleted: string }>(one(id), { method: "DELETE", query: orgParam() });

  // ── Support ────────────────────────────────────────────────────────────────

  const support = (id: string) =>
    $fetch<{ supported: boolean; supportCount: number }>(`${one(id)}/support`, { method: "POST", body: orgParam() });

  const withdrawSupport = (id: string) =>
    $fetch<{ supported: boolean; supportCount: number }>(`${one(id)}/support`, { method: "DELETE", query: orgParam() });

  /** Whoever runs ideas only. */
  const supporters = (id: string) => $fetch<{ supporters: IdeaSupporter[] }>(`${one(id)}/supporters`, { query: orgParam() });

  // ── Images ─────────────────────────────────────────────────────────────────

  const addImage = (id: string, file: File) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(orgParam())) form.append(k, v);
    form.append("file", file, file.name);
    return $fetch<{ image: IdeaImage }>(`${one(id)}/images`, { method: "POST", body: form });
  };

  const removeImage = (id: string, fileId: string) =>
    $fetch<{ deleted: string }>(`${one(id)}/images/${encodeURIComponent(fileId)}`, { method: "DELETE", query: orgParam() });

  /** Where a photo is served: the asset proxy, which asks the idea's See rule. */
  const imageUrl = (fileId: string, params: Record<string, string | number> = {}) => {
    const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
    return `/api/directus/assets/${encodeURIComponent(fileId)}${q ? `?${q}` : ""}`;
  };

  // ── Categories ─────────────────────────────────────────────────────────────

  const categories = () => $fetch<IdeaCategories>(`${base}/categories`, { query: orgParam() });

  const addCategory = (label: string) =>
    $fetch<{ category: IdeaCategory }>(`${base}/categories`, { method: "POST", body: { ...orgParam(), label } });

  const updateCategory = (id: string, patch: { label?: string; archived?: boolean }) =>
    $fetch<{ category: IdeaCategory }>(`${base}/categories/${encodeURIComponent(id)}`, { method: "PATCH", body: { ...orgParam(), ...patch } });

  /** Refused with 409 `in_use` when an idea is filed under it: archive instead. */
  const deleteCategory = (id: string) =>
    $fetch<{ deleted: string }>(`${base}/categories/${encodeURIComponent(id)}`, { method: "DELETE", query: orgParam() });

  /** Every category of the community, in the new order. */
  const reorderCategories = (ids: string[]) =>
    $fetch<{ ids: string[] }>(`${base}/categories/order`, { method: "PUT", body: { ...orgParam(), ids } });

  return {
    list,
    get,
    create,
    update,
    remove,
    support,
    withdrawSupport,
    supporters,
    addImage,
    removeImage,
    imageUrl,
    categories,
    addCategory,
    updateCategory,
    deleteCategory,
    reorderCategories,
  };
};
