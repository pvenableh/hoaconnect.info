/**
 * What the spaces routes send (docs/spec-spaces.md, "Routes"), built from
 * rows as read and the viewer's standing (access.ts). The routes call these
 * and nothing else shapes a space, so a member answer is made in one place:
 *
 *   runner   every field of the row, the type, the map, the current unit's
 *            number and the current assignment's start; in a list, how many
 *            of the unit's vehicles use it.
 *   own      a space of a unit the member currently occupies: label, type,
 *            member note, map, placement, its unit and since when, and the
 *            unit's vehicles on it. Never `notes`, `status` or history.
 *
 * Vehicles come from vehicles.ts `vehiclesBySpace`: a vehicle is on a space
 * only while its unit is the space's current unit, so an own space carries
 * that unit's cars and never another's.
 *   shape    another placed space on a map the member sees: its placement
 *            alone, no id. Shapes are listed in placement order, so not even
 *            the order of the labels comes through (Decided 2).
 *
 * Pure: no Directus, no H3.
 */
import { mapSpacesForViewer, spaceForViewer, type SpaceViewer } from "./access";
import { mapKindOf, placementOf, refId, spaceStatusOf, type Placement, type SpaceMapKind, type SpaceStatus } from "./records";
import { spaceTypeIconOf, spaceTypeLabelOf, type SpaceTypeIcon } from "./types";
import type { SpaceVehicleOut } from "./vehicles";

/** Vehicles on each space (vehicles.ts `vehiclesBySpace`). */
export type VehiclesBySpace = ReadonlyMap<string, readonly SpaceVehicleOut[]>;

export interface SpaceTypeOut {
  readonly id: string;
  readonly label: string;
  readonly icon: SpaceTypeIcon;
  readonly sort: number;
  readonly archived: boolean;
}

/** A type as a space carries it: no sort. */
export interface SpaceTypeRef {
  readonly id: string | null;
  readonly label: string;
  readonly icon: SpaceTypeIcon;
}

export interface SpaceMapRef {
  readonly id: string;
  readonly title: string;
}

export interface SpaceUnitRef {
  readonly id: string;
  readonly unit_number: string;
}

/** A space for whoever runs spaces. */
export interface RunnerSpaceOut {
  readonly kind: "full";
  readonly id: string;
  readonly label: string;
  readonly type: SpaceTypeRef;
  readonly map: SpaceMapRef | null;
  readonly placement: Placement;
  readonly status: SpaceStatus;
  readonly unit: SpaceUnitRef | null;
  /** The current assignment's start, or null. */
  readonly starts_on: string | null;
  readonly notes: string | null;
  readonly member_note: string | null;
  readonly sort: number;
  /** How many of the unit's vehicles use it: set when the route read the vehicles. */
  readonly vehicle_count?: number;
}

/** A space of the member's own unit. */
export interface OwnSpaceOut {
  readonly kind: "own";
  readonly id: string;
  readonly label: string;
  readonly type: SpaceTypeRef;
  readonly map: SpaceMapRef | null;
  readonly placement: Placement;
  readonly unit: SpaceUnitRef | null;
  readonly starts_on: string | null;
  readonly member_note: string | null;
  /** The unit's vehicles on it: set when the route read the vehicles. */
  readonly vehicles?: readonly SpaceVehicleOut[];
}

/** Another space on a map the member sees. */
export interface ShapeOut {
  readonly kind: "shape";
  readonly placement: Placement;
}

export type SpaceOut = RunnerSpaceOut | OwnSpaceOut;
export type MapSpaceOut = RunnerSpaceOut | OwnSpaceOut | ShapeOut;

export interface SpaceMapOut {
  readonly id: string;
  readonly title: string;
  readonly kind: SpaceMapKind;
  /** The floor plan's file, served by the asset proxy (`mayOpenSpaceMapFile`). */
  readonly image: string | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly grid_rows: number | null;
  readonly grid_columns: number | null;
  readonly sort: number;
  readonly spaces: MapSpaceOut[];
}

/** A history row (runners only). */
export interface SpaceAssignmentOut {
  readonly id: string;
  readonly unit: string | null;
  readonly unit_number: string;
  readonly starts_on: string | null;
  readonly ends_on: string | null;
  readonly note: string | null;
  readonly assigned_by: string | null;
  readonly ended_by: string | null;
  readonly date_created: string | null;
}

const str = (v: unknown) => (v == null ? "" : String(v));
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

export function typeOut(t: any): SpaceTypeOut {
  return { id: str(t?.id), label: str(t?.label), icon: spaceTypeIconOf(t), sort: Number(t?.sort) || 0, archived: t?.archived === true };
}

export function typeRef(t: unknown): SpaceTypeRef {
  const row = t && typeof t === "object" ? (t as any) : null;
  return { id: refId(t), label: spaceTypeLabelOf(row), icon: spaceTypeIconOf(row) };
}

function mapRef(m: unknown, titles?: ReadonlyMap<string, string>): SpaceMapRef | null {
  const id = refId(m);
  if (!id) return null;
  const title = m && typeof m === "object" ? str((m as any).title) : (titles?.get(id) ?? "");
  return { id, title };
}

function unitRef(u: unknown): SpaceUnitRef | null {
  const id = refId(u);
  if (!id) return null;
  return { id, unit_number: u && typeof u === "object" ? str((u as any).unit_number) : "" };
}

/** The current assignment's start of each space, from its open rows. */
export function startsOnBySpace(openRows: readonly any[] | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of openRows ?? []) {
    const space = refId(r?.space);
    const start = r?.starts_on ? String(r.starts_on).slice(0, 10) : "";
    if (space && start && (!out.has(space) || start > out.get(space)!)) out.set(space, start);
  }
  return out;
}

export function runnerSpaceOut(row: any, startsOn: ReadonlyMap<string, string>, vehicles?: VehiclesBySpace): RunnerSpaceOut {
  const id = str(row?.id);
  return {
    kind: "full",
    id,
    label: str(row?.label),
    type: typeRef(row?.type),
    map: mapRef(row?.map),
    placement: placementOf(row ?? {}),
    status: spaceStatusOf(row?.status) ?? "available",
    unit: unitRef(row?.current_unit),
    starts_on: startsOn.get(id) ?? null,
    notes: row?.notes ?? null,
    member_note: row?.member_note ?? null,
    sort: Number(row?.sort) || 0,
    ...(vehicles ? { vehicle_count: vehicles.get(id)?.length ?? 0 } : {}),
  };
}

/**
 * One space for the viewer, or null when they may not see it: the runner's
 * row, a member's own space, and nothing else (a list never carries shapes).
 */
export function spaceOutFor(row: any, viewer: SpaceViewer, startsOn: ReadonlyMap<string, string>, vehicles?: VehiclesBySpace): SpaceOut | null {
  const view = spaceForViewer(row ?? {}, viewer);
  if (!view) return null;
  if (view.kind === "full") return runnerSpaceOut(row, startsOn, vehicles);
  if (view.kind !== "own") return null;
  const id = str(view.id);
  return {
    kind: "own",
    id,
    label: str(view.label),
    type: typeRef(row?.type),
    map: mapRef(row?.map),
    placement: view.placement,
    unit: unitRef(row?.current_unit),
    starts_on: startsOn.get(id) ?? null,
    member_note: view.member_note,
    ...(vehicles ? { vehicles: [...(vehicles.get(id) ?? [])] } : {}),
  };
}

const placementKey = (p: Placement): [number, number] =>
  p.kind === "pin" ? [p.y, p.x] : p.kind === "cell" ? [p.row, p.column] : [Number.MAX_SAFE_INTEGER, 0];

/**
 * A map's spaces for the viewer (`spaces` are that map's): a runner every
 * one; a member their own in full and every other placed one as a shape.
 * Call only for a map the viewer may see (`canSeeMap`).
 */
export function mapSpacesOut(spaces: readonly any[], viewer: SpaceViewer, startsOn: ReadonlyMap<string, string>): MapSpaceOut[] {
  const own: MapSpaceOut[] = [];
  const shapes: ShapeOut[] = [];
  const byId = new Map(spaces.map((s) => [str(s?.id), s]));
  for (const view of mapSpacesForViewer(spaces, viewer)) {
    if (view.kind === "shape") shapes.push({ kind: "shape", placement: view.placement });
    else {
      const row = view.kind === "full" ? view.space : byId.get(str(view.id));
      const out = row ? spaceOutFor(row, viewer, startsOn) : null;
      if (out) own.push(out);
    }
  }
  shapes.sort((a, b) => {
    const [a1, a2] = placementKey(a.placement);
    const [b1, b2] = placementKey(b.placement);
    return a1 - b1 || a2 - b2;
  });
  return [...own, ...shapes];
}

export function mapOut(m: any, spaces: MapSpaceOut[]): SpaceMapOut {
  return {
    id: str(m?.id),
    title: str(m?.title),
    kind: mapKindOf(m?.kind) ?? "floor_plan",
    image: refId(m?.image),
    width: num(m?.width),
    height: num(m?.height),
    grid_rows: num(m?.grid_rows),
    grid_columns: num(m?.grid_columns),
    sort: Number(m?.sort) || 0,
    spaces,
  };
}

export function assignmentOut(r: any): SpaceAssignmentOut {
  const who = (u: unknown) => {
    if (!u || typeof u !== "object") return refId(u);
    const name = [str((u as any).first_name), str((u as any).last_name)].filter(Boolean).join(" ");
    return name || refId(u);
  };
  return {
    id: str(r?.id),
    unit: refId(r?.unit),
    unit_number: str(r?.unit_number),
    starts_on: r?.starts_on ? String(r.starts_on).slice(0, 10) : null,
    ends_on: r?.ends_on ? String(r.ends_on).slice(0, 10) : null,
    note: r?.note ?? null,
    assigned_by: who(r?.assigned_by),
    ended_by: who(r?.ended_by),
    date_created: r?.date_created ?? null,
  };
}

/** Labels sort as people read them: "P-2" before "P-10". */
export function byLabel<T extends { readonly label: string }>(a: T, b: T): number {
  return a.label.localeCompare(b.label, "en-US", { numeric: true, sensitivity: "base" });
}
