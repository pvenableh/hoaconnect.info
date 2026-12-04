/**
 * Reading what the spaces routes are sent (docs/spec-spaces.md, "Routes"): a
 * placement as a body gives it, and the columns a placement is stored in.
 *
 *   { kind: "pin", x, y }            a floor plan's pin, shares 0–1
 *   { kind: "cell", row, column }    a grid's cell, from 1
 *   { kind: "none" } or null         on the map, not placed yet
 *
 * Pure: no Directus, no H3.
 */
import { cellClashes, checkPlacement, refId, type Placement, type PlacementRefusal, type SpaceMapRow } from "./records";

/** A placement from a body, or null when it is not one of the three shapes. */
export function placementInput(raw: unknown): Placement | null {
  if (raw == null) return { kind: "none" };
  if (typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  if (p.kind === "none") return { kind: "none" };
  if (p.kind === "pin") {
    const x = typeof p.x === "number" ? p.x : Number.NaN;
    const y = typeof p.y === "number" ? p.y : Number.NaN;
    return { kind: "pin", x, y };
  }
  if (p.kind === "cell") {
    const row = typeof p.row === "number" ? p.row : Number.NaN;
    const column = typeof p.column === "number" ? p.column : Number.NaN;
    return { kind: "cell", row, column };
  }
  return null;
}

/** The four placement columns for a placement: the other kind's always cleared. */
export function placementColumns(p: Placement): { pin_x: number | null; pin_y: number | null; grid_row: number | null; grid_column: number | null } {
  if (p.kind === "pin") return { pin_x: p.x, pin_y: p.y, grid_row: null, grid_column: null };
  if (p.kind === "cell") return { pin_x: null, pin_y: null, grid_row: p.row, grid_column: p.column };
  return { pin_x: null, pin_y: null, grid_row: null, grid_column: null };
}

export function samePlacement(a: Placement, b: Placement): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "pin" && b.kind === "pin") return a.x === b.x && a.y === b.y;
  if (a.kind === "cell" && b.kind === "cell") return a.row === b.row && a.column === b.column;
  return true;
}

export const PLACEMENT_REFUSAL_TEXT = {
  bad_pin: "A pin sits on the plan: both shares between 0 and 1.",
  bad_cell: "A cell is a whole row and column, from 1.",
  out_of_grid: "That cell is outside the grid.",
  wrong_kind: "A floor plan takes pins and a grid takes cells.",
  bad_map: "That map has no size yet.",
  bad_placement: "Give the place as a pin, a cell, or none.",
  clash: "Two spaces cannot share one cell.",
  no_map: "Put the space on a map before placing it.",
} as const;

export type PlaceRefusal = PlacementRefusal | "clash" | "no_map";

/**
 * May `selfId` take `placement` on `map` (null: on no map), given the
 * community's spaces as stored? A grid cell another space of that map holds
 * is a clash; a pin may sit anywhere.
 */
export function checkPlace(
  map: SpaceMapRow | null,
  placement: Placement,
  spaces: readonly { readonly id?: string | null; readonly map?: unknown; readonly grid_row?: number | null; readonly grid_column?: number | null }[],
  selfId: string | null
): { readonly ok: true } | { readonly ok: false; readonly reason: PlaceRefusal } {
  if (!map) return placement.kind === "none" ? { ok: true } : { ok: false, reason: "no_map" };
  const check = checkPlacement(map, placement);
  if (check.ok === false) return check;
  if (placement.kind !== "cell") return { ok: true };
  const self = selfId ?? "(new)";
  const cells = spaces
    .filter((s) => (s.id ?? null) !== selfId && refId(s.map) === (map.id ?? null) && typeof s.grid_row === "number" && typeof s.grid_column === "number")
    .map((s) => ({ spaceId: String(s.id), row: s.grid_row as number, column: s.grid_column as number }));
  return cellClashes([...cells, { spaceId: self, row: placement.row, column: placement.column }]).includes(self)
    ? { ok: false, reason: "clash" }
    : { ok: true };
}

/** A stored row with its type and map expanded from the lists the route read, as SPACE_FIELDS reads them. */
export function withRefs(row: Record<string, any>, types: readonly any[], maps: readonly any[]): Record<string, any> {
  const typeId = refId(row.type);
  const mapId = refId(row.map);
  const type = typeId ? (types.find((t) => String(t.id) === typeId) ?? { id: typeId }) : null;
  const map = mapId ? (maps.find((m) => String(m.id) === mapId) ?? { id: mapId }) : null;
  return { ...row, type, map };
}
