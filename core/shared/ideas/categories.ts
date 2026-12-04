/**
 * A community's idea categories (docs/spec-ideas.md, "The records" ›
 * hoa_idea_categories; Decided 7).
 *
 *   seed     the first read that finds none writes DEFAULT_IDEA_CATEGORIES.
 *            Each row's id is a UUIDv5 of (organization, default key)
 *            (`categorySeedName`, hashed by core/server/utils/idea-ids.ts), so
 *            two first reads at once write one set.
 *   labels   trimmed, inner whitespace collapsed, 1–60 characters, unique in
 *            the community with case ignored, archived ones included (an
 *            archived "Parking" still shows on old ideas, so a new "parking"
 *            would read as the same category).
 *   active   at most 20 not archived. Adding or unarchiving past that is
 *            refused; archive one first.
 *   remove   a category no idea uses may be deleted; one in use is archived,
 *            never deleted: its ideas keep it and show it.
 *   offered  a new idea may take an active category of its own community. An
 *            idea already filed under an archived one keeps it.
 *
 * Pure: no Directus, no H3, no clock.
 */
import {
  MAX_ACTIVE_CATEGORIES,
  MAX_CATEGORY_LABEL_LENGTH,
  categorySeedName,
  refId,
  type IdeaCategoryRow,
} from "./records";

export interface DefaultIdeaCategory {
  /** Stable: the seed id is made from it. Never rename a key. */
  readonly key: string;
  readonly label: string;
}

export const DEFAULT_IDEA_CATEGORIES: readonly DefaultIdeaCategory[] = [
  { key: "amenities", label: "Amenities and shared spaces" },
  { key: "building", label: "Building and grounds" },
  { key: "safety", label: "Safety and security" },
  { key: "social", label: "Social and events" },
  { key: "sustainability", label: "Sustainability" },
  { key: "rules", label: "Rules and policies" },
  { key: "other", label: "Other" },
];

/** What an idea with no category shows. */
export const UNCATEGORIZED_LABEL = "Other";

export interface CategorySeedRow {
  /** Hash this with uuidV5 (core/server/utils/idea-ids.ts) for the row id. */
  readonly seedName: string;
  readonly organization: string;
  readonly label: string;
  readonly sort: number;
  readonly archived: false;
}

/**
 * The rows a first read writes for a community that has none, in order.
 * Empty when it already has any (archived ones count: a community that
 * archived every category chose that).
 */
export function planCategorySeed(orgId: string, existing: readonly unknown[]): CategorySeedRow[] {
  if (!orgId || existing.length > 0) return [];
  return DEFAULT_IDEA_CATEGORIES.map((c, i) => ({
    seedName: categorySeedName(orgId, c.key),
    organization: orgId,
    label: c.label,
    sort: i + 1,
    archived: false,
  }));
}

/** Trimmed, with runs of whitespace made one space. */
export function normalizeCategoryLabel(label: unknown): string {
  return typeof label === "string" ? label.replace(/\s+/g, " ").trim() : "";
}

const sameLabel = (a: string, b: string) =>
  normalizeCategoryLabel(a).toLocaleLowerCase("en-US") === normalizeCategoryLabel(b).toLocaleLowerCase("en-US");

export type CategoryRefusal = "empty" | "too_long" | "duplicate" | "too_many" | "in_use" | "not_found";

export type CategoryLabelCheck =
  | { readonly ok: true; readonly label: string }
  | { readonly ok: false; readonly reason: CategoryRefusal };

/**
 * Check a label for a new category (`selfId` null) or a rename (`selfId` the
 * category being renamed, so it does not clash with itself).
 */
export function checkCategoryLabel(
  label: unknown,
  existing: readonly IdeaCategoryRow[],
  selfId: string | null = null
): CategoryLabelCheck {
  const clean = normalizeCategoryLabel(label);
  if (!clean) return { ok: false, reason: "empty" };
  if (clean.length > MAX_CATEGORY_LABEL_LENGTH) return { ok: false, reason: "too_long" };
  if (existing.some((c) => c.id !== selfId && sameLabel(c.label ?? "", clean))) {
    return { ok: false, reason: "duplicate" };
  }
  return { ok: true, label: clean };
}

export function activeCategoryCount(existing: readonly IdeaCategoryRow[]): number {
  return existing.filter((c) => c.archived !== true).length;
}

/** May one more category become active (a new one, or one unarchived)? */
export function canActivateAnotherCategory(existing: readonly IdeaCategoryRow[]): boolean {
  return activeCategoryCount(existing) < MAX_ACTIVE_CATEGORIES;
}

/** Add a category: the label rules and the active limit together. */
export function decideCategoryAdd(label: unknown, existing: readonly IdeaCategoryRow[]): CategoryLabelCheck {
  const check = checkCategoryLabel(label, existing);
  if (!check.ok) return check;
  if (!canActivateAnotherCategory(existing)) return { ok: false, reason: "too_many" };
  return check;
}

/** Unarchive a category: refused when it would make one active too many. */
export function decideCategoryUnarchive(
  id: string,
  existing: readonly IdeaCategoryRow[]
): { readonly ok: true } | { readonly ok: false; readonly reason: CategoryRefusal } {
  const row = existing.find((c) => c.id === id);
  if (!row) return { ok: false, reason: "not_found" };
  if (row.archived !== true) return { ok: true };
  return canActivateAnotherCategory(existing) ? { ok: true } : { ok: false, reason: "too_many" };
}

/**
 * Delete a category: only when no idea uses it (`ideasUsing` counts every
 * idea of the community filed under it, hidden ones included). In use, the
 * route answers 409 and the page offers archive instead.
 */
export function decideCategoryDelete(
  ideasUsing: number
): { readonly ok: true } | { readonly ok: false; readonly reason: "in_use" } {
  return ideasUsing > 0 ? { ok: false, reason: "in_use" } : { ok: true };
}

/** The categories offered for a new idea: the active ones, in sort order. */
export function offeredCategories<T extends IdeaCategoryRow>(existing: readonly T[]): T[] {
  return existing
    .filter((c) => c.archived !== true)
    .slice()
    .sort((a, b) => (a.sort ?? Number.MAX_SAFE_INTEGER) - (b.sort ?? Number.MAX_SAFE_INTEGER));
}

/**
 * May an idea be filed under `categoryId`? `existing` is THIS community's
 * list, so another community's id is never in it. Null (no category) always
 * may. An archived category only when the idea already has it.
 */
export function categoryAllowedForIdea(
  categoryId: string | null | undefined,
  existing: readonly IdeaCategoryRow[],
  currentCategoryId: unknown = null
): boolean {
  if (!categoryId) return true;
  const row = existing.find((c) => c.id === categoryId);
  if (!row) return false;
  if (row.archived !== true) return true;
  return refId(currentCategoryId) === categoryId;
}

/** What an idea's category shows as. */
export function categoryLabelOf(category: { readonly label?: string | null } | null | undefined): string {
  return normalizeCategoryLabel(category?.label) || UNCATEGORIZED_LABEL;
}

/** The member-facing words for a refusal. */
export const CATEGORY_REFUSAL_TEXT: Record<CategoryRefusal, string> = {
  empty: "Give the category a name.",
  too_long: `A category name is at most ${MAX_CATEGORY_LABEL_LENGTH} characters.`,
  duplicate: "There is already a category with that name.",
  too_many: `At most ${MAX_ACTIVE_CATEGORIES} categories can be in use. Archive one first.`,
  in_use: "Ideas are filed under this category. Archive it instead.",
  not_found: "That category is not one of this community's.",
};
