/**
 * Spaces (docs/spec-spaces.md, "The records"): the statuses, kinds and limits
 * the schema script, the routes and the pages share, the label and placement
 * rules of a space, and the names the deterministic row ids are made from.
 *
 * A space is something a community assigns to a unit: a parking space, a
 * storage locker, a bike rack slot. It has a label, a type, an optional place
 * on a map and at most one current assignment.
 *
 * Pure: no Directus, no H3, no clock. The UUIDv5 itself is made on the server
 * (core/server/utils/space-ids.ts, node:crypto); the NAME it hashes is here,
 * so a test can pin it without a database.
 */

export const SPACE_STATUSES = ["available", "assigned", "out_of_service"] as const;
export type SpaceStatus = (typeof SPACE_STATUSES)[number];

/** `assigned` is set by the assignment routes only: an edit may choose these. */
export const EDITABLE_SPACE_STATUSES = ["available", "out_of_service"] as const;

export const SPACE_MAP_KINDS = ["floor_plan", "grid"] as const;
export type SpaceMapKind = (typeof SPACE_MAP_KINDS)[number];

// ── Limits (route-checked; the columns only hold them) ──────────────────────

export const MAX_SPACE_LABEL_LENGTH = 40;
export const MAX_SPACE_NOTES_LENGTH = 1_000;
export const MAX_SPACE_MEMBER_NOTE_LENGTH = 200;
export const MAX_SPACE_TYPE_LABEL_LENGTH = 60;
export const MAX_ACTIVE_SPACE_TYPES = 20;
export const MAX_SPACE_MAP_TITLE_LENGTH = 120;
export const MAX_ASSIGNMENT_NOTE_LENGTH = 300;
export const MIN_GRID_SIZE = 1;
export const MAX_GRID_SIZE = 40;
/** A floor plan's stored image: its long edge, after the browser resizes it. */
export const MAX_MAP_IMAGE_EDGE = 2400;
/** Note on the history rows the parking-spot migration writes. */
export const MIGRATION_ASSIGNMENT_NOTE = "From the vehicle records";

// ── Row shapes ───────────────────────────────────────────────────────────────

/** The id of a relation, expanded or not. */
export function refId(ref: unknown): string | null {
  if (typeof ref === "string") return ref || null;
  if (ref && typeof ref === "object" && typeof (ref as { id?: unknown }).id === "string") {
    return (ref as { id: string }).id || null;
  }
  return null;
}

/** A space, as the pure rules read it. Relations may come back expanded. */
export interface SpaceRow {
  readonly id?: string | null;
  readonly label?: string | null;
  readonly type?: unknown;
  readonly map?: unknown;
  readonly pin_x?: number | string | null;
  readonly pin_y?: number | string | null;
  readonly grid_row?: number | null;
  readonly grid_column?: number | null;
  readonly status?: string | null;
  readonly current_unit?: unknown;
  readonly notes?: string | null;
  readonly member_note?: string | null;
  readonly sort?: number | null;
}

/** A map, as the placement rules read it. */
export interface SpaceMapRow {
  readonly id?: string | null;
  readonly kind?: string | null;
  readonly grid_rows?: number | null;
  readonly grid_columns?: number | null;
}

/** A status as stored, or null when the column holds something this build does not know. */
export function spaceStatusOf(value: unknown): SpaceStatus | null {
  return (SPACE_STATUSES as readonly string[]).includes(String(value)) ? (value as SpaceStatus) : null;
}

export function mapKindOf(value: unknown): SpaceMapKind | null {
  return (SPACE_MAP_KINDS as readonly string[]).includes(String(value)) ? (value as SpaceMapKind) : null;
}

// ── Labels ───────────────────────────────────────────────────────────────────

/** Trimmed, with runs of whitespace made one space. */
export function normalizeSpaceLabel(label: unknown): string {
  return typeof label === "string" ? label.replace(/\s+/g, " ").trim() : "";
}

/** The key two labels are compared by: normalized, case ignored. */
export function spaceLabelKey(label: unknown): string {
  return normalizeSpaceLabel(label).toLocaleLowerCase("en-US");
}

export type SpaceLabelRefusal = "empty" | "too_long" | "duplicate";

export type SpaceLabelCheck =
  | { readonly ok: true; readonly label: string }
  | { readonly ok: false; readonly reason: SpaceLabelRefusal };

/**
 * Check a label for a new space (`selfId` null) or a rename (`selfId` the
 * space being renamed). `existing` is every space of THIS community: a label
 * is unique per community, case ignored ("P-14" and "p-14" are one space).
 */
export function checkSpaceLabel(
  label: unknown,
  existing: readonly Pick<SpaceRow, "id" | "label">[],
  selfId: string | null = null
): SpaceLabelCheck {
  const clean = normalizeSpaceLabel(label);
  if (!clean) return { ok: false, reason: "empty" };
  if (clean.length > MAX_SPACE_LABEL_LENGTH) return { ok: false, reason: "too_long" };
  const key = spaceLabelKey(clean);
  if (existing.some((s) => (s.id ?? null) !== selfId && spaceLabelKey(s.label) === key)) {
    return { ok: false, reason: "duplicate" };
  }
  return { ok: true, label: clean };
}

export const SPACE_LABEL_REFUSAL_TEXT: Record<SpaceLabelRefusal, string> = {
  empty: "Give the space a label.",
  too_long: `A space's label is at most ${MAX_SPACE_LABEL_LENGTH} characters.`,
  duplicate: "There is already a space with that label.",
};

// ── Text fields ──────────────────────────────────────────────────────────────

export type TextCheck =
  | { readonly ok: true; readonly value: string | null }
  | { readonly ok: false; readonly reason: "too_long" };

/** An optional text field: trimmed, blank as null, at most `max` characters. */
export function checkOptionalText(value: unknown, max: number): TextCheck {
  if (value == null) return { ok: true, value: null };
  const clean = String(value).replace(/\r\n/g, "\n").trim();
  if (!clean) return { ok: true, value: null };
  return clean.length > max ? { ok: false, reason: "too_long" } : { ok: true, value: clean };
}

export const checkSpaceNotes = (v: unknown) => checkOptionalText(v, MAX_SPACE_NOTES_LENGTH);
export const checkSpaceMemberNote = (v: unknown) => checkOptionalText(v, MAX_SPACE_MEMBER_NOTE_LENGTH);
export const checkAssignmentNote = (v: unknown) => checkOptionalText(v, MAX_ASSIGNMENT_NOTE_LENGTH);

/** A map's title: required, at most 120 characters. */
export function checkMapTitle(value: unknown): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly reason: "empty" | "too_long" } {
  const clean = normalizeSpaceLabel(value);
  if (!clean) return { ok: false, reason: "empty" };
  return clean.length > MAX_SPACE_MAP_TITLE_LENGTH ? { ok: false, reason: "too_long" } : { ok: true, value: clean };
}

// ── Maps and placement ───────────────────────────────────────────────────────

/** A grid's rows or columns: a whole number 1–40. */
export function isGridSize(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= MIN_GRID_SIZE && n <= MAX_GRID_SIZE;
}

/** A pin coordinate: a share of the image, 0–1 inclusive. */
export function isPinShare(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1;
}

/** Where a space sits on its map: a pin on a floor plan, a cell on a grid, or nowhere yet. */
export type Placement =
  | { readonly kind: "pin"; readonly x: number; readonly y: number }
  | { readonly kind: "cell"; readonly row: number; readonly column: number }
  | { readonly kind: "none" };

export type PlacementRefusal = "bad_pin" | "bad_cell" | "out_of_grid" | "wrong_kind" | "bad_map";

/**
 * May a space take this place on this map? A floor plan takes pins only, a
 * grid cells only (1-based row and column inside the grid). `none` (on the map
 * but not placed yet) is always allowed.
 */
export function checkPlacement(
  map: SpaceMapRow,
  placement: Placement
): { readonly ok: true } | { readonly ok: false; readonly reason: PlacementRefusal } {
  const kind = mapKindOf(map.kind);
  if (!kind) return { ok: false, reason: "bad_map" };
  if (placement.kind === "none") return { ok: true };
  if (placement.kind === "pin") {
    if (kind !== "floor_plan") return { ok: false, reason: "wrong_kind" };
    return isPinShare(placement.x) && isPinShare(placement.y) ? { ok: true } : { ok: false, reason: "bad_pin" };
  }
  if (kind !== "grid") return { ok: false, reason: "wrong_kind" };
  const { row, column } = placement;
  if (!Number.isInteger(row) || !Number.isInteger(column) || row < 1 || column < 1) return { ok: false, reason: "bad_cell" };
  if (!isGridSize(map.grid_rows) || !isGridSize(map.grid_columns)) return { ok: false, reason: "bad_map" };
  return row <= map.grid_rows && column <= map.grid_columns ? { ok: true } : { ok: false, reason: "out_of_grid" };
}

/** A grid's placements: the space ids that share a cell with another (one space per cell). */
export function cellClashes(cells: readonly { readonly spaceId: string; readonly row: number; readonly column: number }[]): string[] {
  const seen = new Map<string, string>();
  const clash = new Set<string>();
  for (const c of cells) {
    const key = `${c.row}:${c.column}`;
    const first = seen.get(key);
    if (first && first !== c.spaceId) {
      clash.add(first);
      clash.add(c.spaceId);
    } else if (!first) seen.set(key, c.spaceId);
  }
  return [...clash];
}

/** A stored decimal as a number (Directus returns decimals as strings). */
export function pinNumber(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Where a stored space sits on its map. */
export function placementOf(space: SpaceRow): Placement {
  const x = pinNumber(space.pin_x);
  const y = pinNumber(space.pin_y);
  if (x != null && y != null) return { kind: "pin", x, y };
  if (typeof space.grid_row === "number" && typeof space.grid_column === "number") {
    return { kind: "cell", row: space.grid_row, column: space.grid_column };
  }
  return { kind: "none" };
}

// ── Delete or out of service ─────────────────────────────────────────────────

/**
 * Delete a space: only when it has no assignment history. With history, it is
 * the community's record of who had it: the route marks it out of service
 * instead (and the page offers that).
 */
export function decideSpaceDelete(
  historyRows: number
): { readonly ok: true } | { readonly ok: false; readonly reason: "has_history" } {
  return historyRows > 0 ? { ok: false, reason: "has_history" } : { ok: true };
}

/**
 * What a runner's space sheet offers besides editing: out of service while
 * free, back in service while out, and Delete only for a space that is not
 * held and has no history (decideSpaceDelete), so the sheet never offers a
 * delete the route would refuse.
 */
export function spaceSheetActions(
  status: unknown,
  historyRows: number
): { readonly outOfService: boolean; readonly backInService: boolean; readonly delete: boolean } {
  const s = spaceStatusOf(status);
  return {
    outOfService: s === "available",
    backInService: s === "out_of_service",
    delete: s !== "assigned" && decideSpaceDelete(historyRows).ok,
  };
}

/**
 * May an edit set this status? `assigned` is the assignment routes' alone, and
 * an assigned space is released before it goes out of service.
 */
export function decideStatusEdit(
  space: Pick<SpaceRow, "status" | "current_unit">,
  to: unknown
): { readonly ok: true; readonly status: SpaceStatus } | { readonly ok: false; readonly reason: "bad_status" | "assign_route" | "release_first" } {
  const status = spaceStatusOf(to);
  if (!status) return { ok: false, reason: "bad_status" };
  if (status === "assigned") return { ok: false, reason: "assign_route" };
  if (refId(space.current_unit) || spaceStatusOf(space.status) === "assigned") return { ok: false, reason: "release_first" };
  return { ok: true, status };
}

// ── Names for the UUIDv5 row ids (core/server/utils/space-ids.ts) ───────────
// Never change one: ids already written depend on it.

/** A community's default space type: two first reads at once write one set. */
export function typeSeedName(orgId: string, key: string): string {
  return `space-type:${orgId}:${key}`;
}

/**
 * An assignment's history row: (space, starts_on). A double click on Assign
 * makes the same id twice, so the second write fails as a duplicate. `round`
 * counts the space's earlier rows with the same `starts_on` (0 for the first),
 * so a same-day correction (assigned, released, assigned to another unit the
 * same day) still gets a row of its own.
 */
export function assignmentName(spaceId: string, startsOn: string, round = 0): string {
  return round > 0 ? `space-assignment:${spaceId}:${startsOn}:${round}` : `space-assignment:${spaceId}:${startsOn}`;
}

/** A space the parking-spot migration creates: (community, label key), so a rerun makes none twice. */
export function migratedSpaceName(orgId: string, label: string): string {
  return `space-migrated:${orgId}:${spaceLabelKey(label)}`;
}
