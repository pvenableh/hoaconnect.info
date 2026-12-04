/**
 * The parking-spot plan (docs/spec-spaces.md, "Vehicles move to spaces" ›
 * Migration): what `scripts/migrate-parking-spots.ts` does for ONE community,
 * worked out from its vehicles and the spaces it already has.
 *
 *   distinct   each non-empty `hoa_vehicles.parking_spot`, trimmed, inner
 *              whitespace collapsed, case ignored, is one spot. Its label is
 *              the earliest vehicle's spelling.
 *   one unit   when every vehicle naming the spot belongs to one unit, the
 *              space is assigned to it (history row from the earliest
 *              vehicle's `start_date`, else its `date_created`, note
 *              MIGRATION_ASSIGNMENT_NOTE) and the vehicles get `space`.
 *   conflict   vehicles of two or more units name the spot: the space is
 *              created unassigned and the conflict is listed for the board.
 *   existing   a spot whose label a space already has is not created again.
 *              Its vehicles of the space's current unit that have no `space`
 *              yet are linked; nothing else changes (a space the board
 *              released or reassigned stays as the board left it). So a rerun
 *              writes nothing.
 *   skipped    a vehicle with no unit, and a spot longer than a label may be,
 *              are listed and left alone.
 *
 * Pure: no Directus, no H3, no clock.
 */
import {
  MAX_SPACE_LABEL_LENGTH,
  MIGRATION_ASSIGNMENT_NOTE,
  normalizeSpaceLabel,
  refId,
  spaceLabelKey,
} from "./records";
import { isoDate } from "./assignments";

export interface MigrationVehicle {
  readonly id: string;
  readonly unit?: unknown;
  readonly parking_spot?: string | null;
  readonly start_date?: string | null;
  readonly date_created?: string | null;
  /** Already on a space (a rerun, or the board linked it). */
  readonly space?: unknown;
}

export interface MigrationSpace {
  readonly id: string;
  readonly label?: string | null;
  readonly current_unit?: unknown;
}

export interface PlannedSpace {
  readonly label: string;
  /** The key the space's deterministic id is made from (`migratedSpaceName`). */
  readonly labelKey: string;
  /** The unit it is assigned to, or null (a conflict). */
  readonly unitId: string | null;
  /** The history row's start: earliest start_date, else date_created; null when unassigned. */
  readonly startsOn: string | null;
  readonly note: string | null;
  /** Vehicles that get this space (none for a conflict). */
  readonly vehicleIds: readonly string[];
}

export interface SpotConflict {
  readonly label: string;
  readonly unitIds: readonly string[];
  readonly vehicleIds: readonly string[];
}

export interface VehicleLink {
  readonly spaceId: string;
  readonly vehicleIds: readonly string[];
}

export interface ParkingSpotPlan {
  readonly create: readonly PlannedSpace[];
  readonly conflicts: readonly SpotConflict[];
  /** Vehicles to point at a space that already exists. */
  readonly link: readonly VehicleLink[];
  readonly skipped: {
    readonly noUnit: readonly string[];
    readonly tooLong: readonly string[];
  };
}

/** The day a vehicle's spot started: its start_date, else when it was recorded. */
function vehicleStart(v: MigrationVehicle): string | null {
  return isoDate(v.start_date) ?? isoDate(v.date_created);
}

/** Oldest first; ties by id, so the plan never depends on read order. */
function byAge(a: MigrationVehicle, b: MigrationVehicle): number {
  const sa = vehicleStart(a) ?? "9999-12-31";
  const sb = vehicleStart(b) ?? "9999-12-31";
  return sa === sb ? a.id.localeCompare(b.id) : sa.localeCompare(sb);
}

export function planParkingSpots(
  vehicles: readonly MigrationVehicle[],
  existing: readonly MigrationSpace[]
): ParkingSpotPlan {
  const spaceByKey = new Map<string, MigrationSpace>();
  for (const s of existing) {
    const key = spaceLabelKey(s.label);
    if (key && !spaceByKey.has(key)) spaceByKey.set(key, s);
  }

  const noUnit: string[] = [];
  const tooLong: string[] = [];
  const groups = new Map<string, MigrationVehicle[]>();
  for (const v of vehicles.slice().sort(byAge)) {
    const label = normalizeSpaceLabel(v.parking_spot);
    if (!label) continue;
    if (!refId(v.unit)) {
      noUnit.push(v.id);
      continue;
    }
    if (label.length > MAX_SPACE_LABEL_LENGTH) {
      if (!tooLong.includes(label)) tooLong.push(label);
      continue;
    }
    const key = spaceLabelKey(label);
    const list = groups.get(key) ?? [];
    list.push(v);
    groups.set(key, list);
  }

  const create: PlannedSpace[] = [];
  const conflicts: SpotConflict[] = [];
  const link: VehicleLink[] = [];

  for (const [key, list] of groups) {
    const label = normalizeSpaceLabel(list[0]!.parking_spot);
    const units = [...new Set(list.map((v) => refId(v.unit)!))];
    const space = spaceByKey.get(key);

    if (space) {
      const holder = refId(space.current_unit);
      const ids = list.filter((v) => holder && refId(v.unit) === holder && !refId(v.space)).map((v) => v.id);
      if (ids.length) link.push({ spaceId: space.id, vehicleIds: ids });
      continue;
    }

    if (units.length > 1) {
      conflicts.push({ label, unitIds: units, vehicleIds: list.map((v) => v.id) });
      create.push({ label, labelKey: key, unitId: null, startsOn: null, note: null, vehicleIds: [] });
      continue;
    }

    const startsOn = list.map(vehicleStart).find((d): d is string => !!d) ?? null;
    create.push({
      label,
      labelKey: key,
      unitId: units[0]!,
      startsOn,
      note: MIGRATION_ASSIGNMENT_NOTE,
      vehicleIds: list.map((v) => v.id),
    });
  }

  const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label, "en-US", { numeric: true });
  return {
    create: create.sort(byLabel),
    conflicts: conflicts.sort(byLabel),
    link,
    skipped: { noUnit, tooLong },
  };
}
