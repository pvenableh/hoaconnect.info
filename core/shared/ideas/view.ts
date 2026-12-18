/**
 * What an idea looks like as it leaves the server, for one viewer
 * (docs/spec-ideas.md, "Who sees what" and "Routes").
 *
 * The routes read rows with the app's token and pass them through here; the
 * page never sees a raw row. The one rule that must never slip is
 * anonymity: on an anonymous idea, a viewer who is not its author and does
 * not run ideas receives no `user_created`, no `user_updated`, no author name
 * or avatar, and no actor on a history row the author made (the creation
 * row included). `ideaOut` and `ideaEventsOut` are the only shapers, so that
 * rule lives in one place.
 *
 * Pure: no Directus, no H3, no clock.
 */
import {
  ANONYMOUS_AUTHOR_LABEL,
  IDEA_STATUSES,
  refId,
  statusOf,
  type IdeaRow,
  type IdeaStatus,
} from "./records";
import { categoryLabelOf } from "./categories";
import { isModerationEvent } from "./moderation";
import { IDEA_STATUS_TEXT } from "./status";
import { ideaAuthorShown, isIdeaAuthor, mayKnowIdeaAuthor, type IdeaAuthorShown, type IdeaViewer } from "./access";

// ── Out shapes ───────────────────────────────────────────────────────────────

export interface IdeaAuthorOut {
  readonly id: string;
  readonly name: string;
  readonly avatar: string | null;
}

export interface IdeaImageOut {
  /** The file id: served through /api/directus/assets/:id. */
  readonly id: string;
  readonly type: string | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly sort: number;
  /** "light" or "dark", measured at upload; null when not measured. */
  readonly tone?: "light" | "dark" | null;
}

export interface IdeaLinkOut {
  readonly id: string;
  readonly title: string;
  readonly status: string | null;
  /** A decision's kind (poll or ballot); null for a project. */
  readonly kind?: string | null;
  /** A closed decision's outcome sentence, as the decision page gives it to the caller (GET /:id only). */
  readonly outcome?: string | null;
}

export interface IdeaCategoryOut {
  readonly id: string;
  readonly label: string;
  readonly archived: boolean;
}

export interface IdeaOut {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly category: IdeaCategoryOut | null;
  /** What the category shows as: its label, or "Other". */
  readonly categoryLabel: string;
  readonly status: IdeaStatus;
  /** The member-facing words ("Board is reviewing"). */
  readonly statusText: string;
  readonly statusNote: string | null;
  readonly statusChangedAt: string | null;
  readonly isAnonymous: boolean;
  readonly isHidden: boolean;
  /** Only ever sent to someone who sees a hidden idea: its author and whoever runs ideas. */
  readonly hiddenReason: string | null;
  readonly supportCount: number;
  readonly commentCount: number;
  /** The caller supports it. */
  readonly supported: boolean;
  /** The author, when the caller may know them; null otherwise (and on an author-less row). */
  readonly author: IdeaAuthorOut | null;
  /** The name to show: the author's, "A neighbour", or "A member". */
  readonly authorLabel: string;
  readonly authorShown: IdeaAuthorShown;
  /** The caller wrote it. */
  readonly mine: boolean;
  /** The linked decision, when the caller may see it (never a draft for a member). */
  readonly decision: IdeaLinkOut | null;
  /** The linked project, when the caller may see it (member_visible, or the caller runs ideas). */
  readonly project: IdeaLinkOut | null;
  /** The first image, for a card. The detail carries every image. */
  readonly cover: IdeaImageOut | null;
  readonly dateCreated: string | null;
  readonly dateUpdated: string | null;
}

export interface IdeaEventOut {
  readonly id: string;
  readonly from: IdeaStatus | null;
  readonly to: IdeaStatus;
  readonly note: string | null;
  readonly at: string | null;
  /** Who made the change; null when it was the decision opening, or the caller may not know (anonymity). */
  readonly actor: { readonly id: string; readonly name: string } | null;
}

// ── Inputs ───────────────────────────────────────────────────────────────────

/** A user relation, expanded: `user_created.{id,first_name,last_name,avatar}`. */
type UserRef = string | { id?: string | null; first_name?: string | null; last_name?: string | null; avatar?: unknown } | null | undefined;

/** A raw idea row as idea-reads.ts reads it (IDEA_FIELDS). */
export interface IdeaRowIn extends IdeaRow {
  readonly id: string;
  readonly title?: string | null;
  readonly body?: string | null;
  readonly category?: unknown;
  readonly status_note?: string | null;
  readonly status_changed_at?: string | null;
  readonly hidden_reason?: string | null;
  readonly decision?: unknown;
  readonly project?: unknown;
  readonly support_count?: number | string | null;
  readonly comment_count?: number | string | null;
  readonly user_created?: UserRef;
  readonly user_updated?: unknown;
  readonly date_created?: string | null;
  readonly date_updated?: string | null;
}

export interface IdeaOutExtras {
  /** The caller supports this idea. */
  readonly supported?: boolean;
  /** Images of this idea (junction rows with the file expanded), in any order. */
  readonly images?: readonly any[];
  /** The community's categories, to resolve `category` when it came back unexpanded. */
  readonly categories?: readonly any[];
}

// ── Helpers ─────────────────────────────────────────────────────────────────

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** "Jane Ames", or null when the row carries no name. */
export function personName(u: { first_name?: string | null; last_name?: string | null } | null | undefined): string | null {
  const name = [u?.first_name, u?.last_name].map((s) => (s ?? "").trim()).filter(Boolean).join(" ");
  return name || null;
}

function authorOf(ref: UserRef): IdeaAuthorOut | null {
  if (!ref || typeof ref !== "object") return null;
  const id = refId(ref);
  if (!id) return null;
  return { id, name: personName(ref) ?? "A member", avatar: refId(ref.avatar) };
}

/** Images of one idea, ordered, as the page reads them. */
export function ideaImagesOut(rows: readonly any[] | undefined, ideaId?: string): IdeaImageOut[] {
  return (rows ?? [])
    .filter((j) => !ideaId || refId(j?.hoa_ideas_id) === ideaId)
    .map((j): IdeaImageOut | null => {
      const f = j?.directus_files_id;
      const id = refId(f);
      if (!id) return null;
      const file = typeof f === "object" && f ? f : {};
      return {
        id,
        type: (file as any).type ?? null,
        width: (file as any).width == null ? null : num((file as any).width),
        height: (file as any).height == null ? null : num((file as any).height),
        sort: num(j?.sort),
        tone: (file as any).tone === "light" || (file as any).tone === "dark" ? (file as any).tone : null,
      };
    })
    .filter((x): x is IdeaImageOut => !!x)
    .sort((a, b) => a.sort - b.sort);
}

function categoryOut(ref: unknown, categories: readonly any[] | undefined): IdeaCategoryOut | null {
  const id = refId(ref);
  if (!id) return null;
  const row = (ref && typeof ref === "object" ? ref : null) ?? (categories ?? []).find((c) => String(c?.id) === id);
  if (!row) return { id, label: categoryLabelOf(null), archived: false };
  return { id, label: categoryLabelOf(row as any), archived: (row as any).archived === true };
}

/**
 * A linked decision as the caller may have it: whoever runs ideas sees any;
 * anyone else only one that has opened (a draft is invisible to members).
 */
export function decisionLinkOut(ref: unknown, viewer: IdeaViewer): IdeaLinkOut | null {
  if (!ref || typeof ref !== "object") return null;
  const d = ref as { id?: string; title?: string | null; status?: string | null; kind?: string | null };
  if (!d.id) return null;
  if (!viewer.runs && (d.status ?? "draft") === "draft") return null;
  return { id: String(d.id), title: d.title ?? "", status: d.status ?? null, kind: d.kind ?? null };
}

/** A linked project as the caller may have it: whoever runs ideas sees any; anyone else one shown to members. */
export function projectLinkOut(ref: unknown, viewer: IdeaViewer): IdeaLinkOut | null {
  if (!ref || typeof ref !== "object") return null;
  const p = ref as { id?: string; title?: string | null; status?: string | null; member_visible?: boolean | null };
  if (!p.id) return null;
  if (!viewer.runs && p.member_visible !== true) return null;
  return { id: String(p.id), title: p.title ?? "", status: p.status ?? null, kind: null };
}

// ── The shapers ─────────────────────────────────────────────────────────────

/** One idea for one viewer. The caller has already decided the viewer may see it (`canSeeIdea`). */
export function ideaOut(row: IdeaRowIn, viewer: IdeaViewer, extras: IdeaOutExtras = {}): IdeaOut {
  const knows = mayKnowIdeaAuthor(row, viewer);
  const author = knows ? authorOf(row.user_created) : null;
  const shown = ideaAuthorShown(row, viewer);
  const status = statusOf(row.status) ?? "submitted";
  const category = categoryOut(row.category, extras.categories);
  const images = ideaImagesOut(extras.images, row.id);
  return {
    id: String(row.id),
    title: row.title ?? "",
    body: row.body ?? "",
    category,
    categoryLabel: category?.label ?? categoryLabelOf(null),
    status,
    statusText: IDEA_STATUS_TEXT[status],
    statusNote: row.status_note ?? null,
    statusChangedAt: row.status_changed_at ?? null,
    isAnonymous: row.is_anonymous === true,
    isHidden: row.is_hidden === true,
    hiddenReason: row.is_hidden === true ? (row.hidden_reason ?? null) : null,
    supportCount: Math.max(0, num(row.support_count)),
    commentCount: Math.max(0, num(row.comment_count)),
    supported: extras.supported === true,
    author,
    authorLabel: knows ? (author?.name ?? "A member") : ANONYMOUS_AUTHOR_LABEL,
    authorShown: shown,
    mine: isIdeaAuthor(row, viewer),
    decision: decisionLinkOut(row.decision, viewer),
    project: projectLinkOut(row.project, viewer),
    cover: images[0] ?? null,
    dateCreated: row.date_created ?? null,
    dateUpdated: row.date_updated ?? null,
  };
}

/**
 * An idea's history for one viewer, oldest first. On an anonymous idea a
 * viewer who may not know the author gets no actor on the creation row, nor
 * on any row the author made. Hide and unhide rows only reach the author and
 * whoever runs ideas.
 */
export function ideaEventsOut(events: readonly any[] | undefined, idea: IdeaRowIn, viewer: IdeaViewer): IdeaEventOut[] {
  const knows = mayKnowIdeaAuthor(idea, viewer);
  const authorId = refId(idea.user_created);
  // Hide and unhide rows (moderation.ts) are for the author and whoever runs ideas.
  const seesModeration = viewer.runs || isIdeaAuthor(idea, viewer);
  return (events ?? [])
    .filter((e) => seesModeration || !isModerationEvent(e))
    .map((e) => {
      const to = statusOf(e?.to_status);
      if (!to) return null;
      const from = statusOf(e?.from_status);
      const actorId = refId(e?.actor);
      const theAuthors = from === null || (!!authorId && actorId === authorId);
      const actor =
        actorId && (knows || !theAuthors)
          ? { id: actorId, name: personName(typeof e.actor === "object" ? e.actor : null) ?? "A member" }
          : null;
      return { id: String(e.id), from, to, note: e?.note ?? null, at: e?.at ?? null, actor };
    })
    .filter((x): x is IdeaEventOut => !!x)
    .sort((a, b) => String(a.at ?? "").localeCompare(String(b.at ?? "")));
}

// ── The list's query ────────────────────────────────────────────────────────

export const IDEA_SORTS = ["new", "supported", "updated"] as const;
export type IdeaSort = (typeof IDEA_SORTS)[number];

export interface IdeaListQuery {
  readonly status: IdeaStatus | null;
  /** A category id, "none" for ideas with no category, or null for all. */
  readonly category: string | null;
  readonly mine: boolean;
  readonly sort: IdeaSort;
}

/** `?status=&category=&mine=1&sort=` as the list reads them; anything unknown is ignored. */
export function parseIdeaListQuery(q: Record<string, unknown>): IdeaListQuery {
  const one = (v: unknown) => (Array.isArray(v) ? v[0] : v);
  const status = statusOf(one(q.status));
  const cat = String(one(q.category) ?? "").trim();
  const sort = String(one(q.sort) ?? "") as IdeaSort;
  const mine = ["1", "true", "yes"].includes(String(one(q.mine) ?? "").toLowerCase());
  return {
    status,
    category: cat || null,
    mine,
    sort: (IDEA_SORTS as readonly string[]).includes(sort) ? sort : "new",
  };
}

/** The Directus sort for a list sort: newest, most supported (then newest), recently updated. */
export function ideaListSort(sort: IdeaSort): string[] {
  if (sort === "supported") return ["-support_count", "-date_created"];
  if (sort === "updated") return ["-date_updated", "-date_created"];
  return ["-date_created"];
}

/** Every status, for a filter control. */
export const IDEA_STATUS_FILTERS: readonly IdeaStatus[] = IDEA_STATUSES;
