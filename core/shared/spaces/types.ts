/**
 * A community's space types (docs/spec-spaces.md, "The records" ›
 * hoa_space_types; Decided 5). Mirrors core/shared/ideas/categories.ts.
 *
 *   seed     the first read that finds none writes DEFAULT_SPACE_TYPES. Each
 *            row's id is a UUIDv5 of (organization, default key)
 *            (`typeSeedName`, hashed by core/server/utils/space-ids.ts), so
 *            two first reads at once write one set.
 *   labels   trimmed, inner whitespace collapsed, 1–60 characters, unique in
 *            the community with case ignored, archived ones included (an
 *            archived "Storage locker" still shows on its spaces).
 *   icons    one of SPACE_TYPE_ICONS (lucide names); none shows the default.
 *   active   at most 20 not archived.
 *   remove   a type no space uses may be deleted; one in use is archived,
 *            never deleted: its spaces keep it and show it.
 *   offered  a new space may take an active type of its own community. A space
 *            already of an archived type keeps it.
 *
 * Pure: no Directus, no H3, no clock.
 */
import {
  MAX_ACTIVE_SPACE_TYPES,
  MAX_SPACE_TYPE_LABEL_LENGTH,
  normalizeSpaceLabel,
  refId,
  typeSeedName,
} from "./records";

/** Icons a type may take: lucide names the pages render. */
export const SPACE_TYPE_ICONS = [
  "square-parking",
  "car",
  "bike",
  "archive",
  "package",
  "warehouse",
  "zap",
  "key-round",
  "map-pin",
] as const;
export type SpaceTypeIcon = (typeof SPACE_TYPE_ICONS)[number];

/** What a type with no icon (or one this build does not know) shows. */
export const DEFAULT_SPACE_TYPE_ICON: SpaceTypeIcon = "map-pin";

export interface DefaultSpaceType {
  /** Stable: the seed id is made from it. Never rename a key. */
  readonly key: string;
  readonly label: string;
  readonly icon: SpaceTypeIcon;
}

export const DEFAULT_SPACE_TYPES: readonly DefaultSpaceType[] = [
  { key: "parking", label: "Parking space", icon: "square-parking" },
  { key: "storage", label: "Storage locker", icon: "archive" },
  { key: "bike", label: "Bike storage", icon: "bike" },
];

/** The default the parking-spot migration files its spaces under. */
export const PARKING_TYPE_KEY = "parking";

/** What a space with no type shows. */
export const UNTYPED_SPACE_LABEL = "Space";

export interface SpaceTypeRow {
  readonly id: string;
  readonly label?: string | null;
  readonly icon?: string | null;
  readonly archived?: boolean | null;
  readonly sort?: number | null;
}

export interface SpaceTypeSeedRow {
  /** Hash this with spaceTypeSeedId (core/server/utils/space-ids.ts) for the row id. */
  readonly seedName: string;
  readonly key: string;
  readonly organization: string;
  readonly label: string;
  readonly icon: SpaceTypeIcon;
  readonly sort: number;
  readonly archived: false;
}

/**
 * The rows a first read writes for a community that has none, in order.
 * Empty when it already has any (archived ones count: a community that
 * archived every type chose that).
 */
export function planSpaceTypeSeed(orgId: string, existing: readonly unknown[]): SpaceTypeSeedRow[] {
  if (!orgId || existing.length > 0) return [];
  return DEFAULT_SPACE_TYPES.map((t, i) => ({
    seedName: typeSeedName(orgId, t.key),
    key: t.key,
    organization: orgId,
    label: t.label,
    icon: t.icon,
    sort: i + 1,
    archived: false,
  }));
}

const sameLabel = (a: unknown, b: unknown) =>
  normalizeSpaceLabel(a).toLocaleLowerCase("en-US") === normalizeSpaceLabel(b).toLocaleLowerCase("en-US");

export type SpaceTypeRefusal = "empty" | "too_long" | "duplicate" | "too_many" | "bad_icon" | "in_use" | "not_found";

export type SpaceTypeLabelCheck =
  | { readonly ok: true; readonly label: string }
  | { readonly ok: false; readonly reason: SpaceTypeRefusal };

/** Check a label for a new type (`selfId` null) or a rename (`selfId` the type renamed). */
export function checkSpaceTypeLabel(
  label: unknown,
  existing: readonly SpaceTypeRow[],
  selfId: string | null = null
): SpaceTypeLabelCheck {
  const clean = normalizeSpaceLabel(label);
  if (!clean) return { ok: false, reason: "empty" };
  if (clean.length > MAX_SPACE_TYPE_LABEL_LENGTH) return { ok: false, reason: "too_long" };
  if (existing.some((t) => t.id !== selfId && sameLabel(t.label, clean))) return { ok: false, reason: "duplicate" };
  return { ok: true, label: clean };
}

/** An icon for a type: one of SPACE_TYPE_ICONS, or null (none chosen). */
export function checkSpaceTypeIcon(
  icon: unknown
): { readonly ok: true; readonly icon: SpaceTypeIcon | null } | { readonly ok: false; readonly reason: "bad_icon" } {
  if (icon == null || icon === "") return { ok: true, icon: null };
  return (SPACE_TYPE_ICONS as readonly string[]).includes(String(icon))
    ? { ok: true, icon: icon as SpaceTypeIcon }
    : { ok: false, reason: "bad_icon" };
}

/** The icon a type shows. */
export function spaceTypeIconOf(type: { readonly icon?: string | null } | null | undefined): SpaceTypeIcon {
  const check = checkSpaceTypeIcon(type?.icon);
  return check.ok && check.icon ? check.icon : DEFAULT_SPACE_TYPE_ICON;
}

export function activeSpaceTypeCount(existing: readonly SpaceTypeRow[]): number {
  return existing.filter((t) => t.archived !== true).length;
}

export function canActivateAnotherSpaceType(existing: readonly SpaceTypeRow[]): boolean {
  return activeSpaceTypeCount(existing) < MAX_ACTIVE_SPACE_TYPES;
}

/** Add a type: the label and icon rules and the active limit together. */
export function decideSpaceTypeAdd(
  input: { readonly label: unknown; readonly icon?: unknown },
  existing: readonly SpaceTypeRow[]
): { readonly ok: true; readonly label: string; readonly icon: SpaceTypeIcon | null } | { readonly ok: false; readonly reason: SpaceTypeRefusal } {
  const label = checkSpaceTypeLabel(input.label, existing);
  if (label.ok === false) return { ok: false, reason: label.reason };
  const icon = checkSpaceTypeIcon(input.icon);
  if (icon.ok === false) return { ok: false, reason: icon.reason };
  if (!canActivateAnotherSpaceType(existing)) return { ok: false, reason: "too_many" };
  return { ok: true, label: label.label, icon: icon.icon };
}

/** Unarchive a type: refused when it would make one active too many. */
export function decideSpaceTypeUnarchive(
  id: string,
  existing: readonly SpaceTypeRow[]
): { readonly ok: true } | { readonly ok: false; readonly reason: SpaceTypeRefusal } {
  const row = existing.find((t) => t.id === id);
  if (!row) return { ok: false, reason: "not_found" };
  if (row.archived !== true) return { ok: true };
  return canActivateAnotherSpaceType(existing) ? { ok: true } : { ok: false, reason: "too_many" };
}

/**
 * Archive or delete: a type no space uses (`spacesUsing`, every space of the
 * community of that type) may be deleted. In use, the route answers 409 and
 * the page offers archive instead.
 */
export function decideSpaceTypeDelete(
  spacesUsing: number
): { readonly ok: true } | { readonly ok: false; readonly reason: "in_use" } {
  return spacesUsing > 0 ? { ok: false, reason: "in_use" } : { ok: true };
}

/** The types offered for a new space: the active ones, in sort order. */
export function offeredSpaceTypes<T extends SpaceTypeRow>(existing: readonly T[]): T[] {
  return existing
    .filter((t) => t.archived !== true)
    .slice()
    .sort((a, b) => (a.sort ?? Number.MAX_SAFE_INTEGER) - (b.sort ?? Number.MAX_SAFE_INTEGER));
}

/**
 * May a space be of type `typeId`? `existing` is THIS community's list, so
 * another community's id is never in it. Null always may. An archived type
 * only when the space already has it.
 */
export function spaceTypeAllowed(
  typeId: string | null | undefined,
  existing: readonly SpaceTypeRow[],
  currentTypeId: unknown = null
): boolean {
  if (!typeId) return true;
  const row = existing.find((t) => t.id === typeId);
  if (!row) return false;
  if (row.archived !== true) return true;
  return refId(currentTypeId) === typeId;
}

/** What a space's type shows as. */
export function spaceTypeLabelOf(type: { readonly label?: string | null } | null | undefined): string {
  return normalizeSpaceLabel(type?.label) || UNTYPED_SPACE_LABEL;
}

export const SPACE_TYPE_REFUSAL_TEXT: Record<SpaceTypeRefusal, string> = {
  empty: "Give the type a name.",
  too_long: `A type's name is at most ${MAX_SPACE_TYPE_LABEL_LENGTH} characters.`,
  duplicate: "There is already a type with that name.",
  too_many: `At most ${MAX_ACTIVE_SPACE_TYPES} types can be in use. Archive one first.`,
  bad_icon: "Pick one of the offered icons.",
  in_use: "Spaces are of this type. Archive it instead.",
  not_found: "That type is not one of this community's.",
};
