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
import { withPreset, type AssetPreset } from "#core/shared/asset-url";
import type { TrackFacts } from "#core/shared/track/stage";
import type { IdeaEventOut, IdeaImageOut, IdeaListQuery, IdeaOut, IdeaSort } from "#core/shared/ideas/view";
import type { IdeaEditableField } from "#core/shared/ideas/access";
import type { IdeaReportReason, IdeaStatus } from "#core/shared/ideas/records";
import type { IdeaReportOut } from "#core/shared/ideas/moderation";
import type { IdeaLedgerEventType } from "#core/shared/ideas/status";

export type Idea = IdeaOut;
export type IdeaImage = IdeaImageOut;
export type IdeaEvent = IdeaEventOut;
export type IdeaReport = IdeaReportOut;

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
  /** The caller already has an open report on this idea. */
  reported: boolean;
  canComment: boolean;
  canRun: boolean;
  canStartProject: boolean;
  /** The statuses whoever runs ideas may move it to (empty for anyone else). */
  nextStatuses: IdeaStatus[];
}

export interface IdeaStatusChange {
  idea: Idea;
  from: IdeaStatus;
  to: IdeaStatus;
  /** The ledger row this change wrote, if it is an outcome. */
  ledger: IdeaLedgerEventType | null;
  recorded: boolean;
  recordError: string | null;
  notified: number;
}

/** A draft decision made from an idea (POST /:id/decision): open its editor next. */
export interface IdeaPutToVote {
  id: string;
  kind: "poll" | "ballot";
  status: "draft";
  ideaId: string;
  /** The idea's first photo was copied as the decision's cover. */
  cover: boolean;
}

/** A project started from, or linked to, an idea (POST /:id/project). */
export interface IdeaProjectLink {
  ideaId: string;
  projectId: string;
  /** True when a new project was started; false when an existing one was linked. */
  created: boolean;
}

export interface IdeaDetail {
  idea: Idea;
  images: IdeaImage[];
  history: IdeaEvent[];
  can: IdeaPermissions;
  /** What the caller may know of the idea's track (core/shared/track/stage.ts). */
  track?: TrackFacts | null;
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

  /** A runner past review (or with a ledger outcome) gets a 409 `on_record`: hide instead. */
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

  /** Where a photo is served: the asset proxy, which asks the idea's See rule. At a named preset when given. */
  const imageUrl = (fileId: string, preset?: AssetPreset) => {
    const url = `/api/directus/assets/${encodeURIComponent(fileId)}`;
    return preset ? withPreset(url, preset) : url;
  };

  // ── Board: status and moderation (whoever runs ideas) ──────────────────────

  /** `note` is required for `declined`. A 409 `changed` means someone else just moved it: reload. */
  const setStatus = (id: string, status: IdeaStatus, note?: string | null) =>
    $fetch<IdeaStatusChange>(`${one(id)}/status`, { method: "POST", body: { ...orgParam(), status, ...(note ? { note } : {}) } });

  /** Hide from members, with a reason the author is told; resolves its open reports. */
  const hide = (id: string, reason: string) =>
    $fetch<{ idea: Idea; hidden: boolean; changed: boolean; reportsActioned: number }>(`${one(id)}/hide`, { method: "POST", body: { ...orgParam(), reason } });

  const unhide = (id: string) =>
    $fetch<{ idea: Idea; hidden: boolean; changed: boolean }>(`${one(id)}/unhide`, { method: "POST", body: orgParam() });

  /** Any active member, on an idea they see that is not theirs. A second report while one is open answers the same. */
  const report = (id: string, reason: IdeaReportReason, details?: string | null) =>
    $fetch<{ reported: boolean; reportId: string; created: boolean }>(`${one(id)}/report`, {
      method: "POST",
      body: { ...orgParam(), reason, ...(details ? { details } : {}) },
    });

  /** The Moderation page's "Reported ideas": open first. */
  const reports = (opts: { openOnly?: boolean } = {}) =>
    $fetch<{ reports: IdeaReport[]; open: number }>(`${base}/reports`, { query: { ...orgParam(), ...(opts.openOnly ? { status: "open" } : {}) } });

  const dismissReport = (reportId: string, note?: string | null) =>
    $fetch<{ report: IdeaReport }>(`${base}/reports/${encodeURIComponent(reportId)}/dismiss`, {
      method: "POST",
      body: { ...orgParam(), ...(note ? { note } : {}) },
    });

  // ── The loop: a decision and a project (whoever runs ideas) ────────────────

  /**
   * Put an idea to a vote: makes a DRAFT poll (or ballot) from it with no
   * options, and links it. The idea moves to voting when the decision opens.
   * 409 `already_linked` when its decision still exists; 409 `hidden`.
   */
  const putToVote = (id: string, kind: "poll" | "ballot" = "poll") =>
    $fetch<IdeaPutToVote>(`${one(id)}/decision`, { method: "POST", body: { ...orgParam(), kind } });

  /**
   * With `projectId`, link an existing project of this community (an approved
   * or done idea). Without, start one (an approved idea; needs project
   * access: 403 `project_write` otherwise). 409 `already_linked`, `not_approved`, `hidden`.
   */
  const linkProject = (id: string, projectId?: string | null) =>
    $fetch<IdeaProjectLink>(`${one(id)}/project`, { method: "POST", body: { ...orgParam(), ...(projectId ? { projectId } : {}) } });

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
    setStatus,
    hide,
    unhide,
    report,
    reports,
    dismissReport,
    putToVote,
    linkProject,
    categories,
    addCategory,
    updateCategory,
    deleteCategory,
    reorderCategories,
  };
};
