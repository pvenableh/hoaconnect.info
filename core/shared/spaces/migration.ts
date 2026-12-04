/**
 * The parking-spot plan (docs/spec-spaces.md, "Vehicles move to spaces" ›
 * Migration): what `scripts/migrate-parking-spots.ts` does for ONE community,
 * worked out from its vehicles, each with the spot an import names for it,
 * and the spaces it already has. The free-text field the first run read
 * (1033 Lenox, 2026-12-04) is gone; spots now come from an import file
 * (`parseSpotImport`), such as the one `scripts/migrate-1033.ts` writes.
 *
 *   distinct   each non-empty spot, trimmed, inner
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
  /** The spot the import names for this vehicle (free text). */
  readonly spot?: string | null;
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
    const label = normalizeSpaceLabel(v.spot);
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
    const label = normalizeSpaceLabel(list[0]!.spot);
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

/** One row of a spot import: a vehicle (its id, or its licence plate) and the spot it had. */
export interface SpotImportRow {
  readonly vehicle: string;
  readonly spot: string;
}

/**
 * The rows of a spot import file: JSON (an array of {vehicle, spot}) or CSV
 * with a header naming `vehicle` and `spot` columns (other columns ignored;
 * fields may be double-quoted). Rows missing either are left out. Throws
 * with a sentence when the file has neither shape.
 */
export function parseSpotImport(text: string): SpotImportRow[] {
  const body = text.replace(/^\uFEFF/, "").trim();
  if (!body) return [];
  const row = (vehicle: unknown, spot: unknown): SpotImportRow | null => {
    const v = vehicle == null ? "" : String(vehicle).trim();
    const s = spot == null ? "" : String(spot).trim();
    return v && s ? { vehicle: v, spot: s } : null;
  };
  if (body.startsWith("[")) {
    const list = JSON.parse(body) as unknown;
    if (!Array.isArray(list)) throw new Error("A JSON spot import is an array of {vehicle, spot}.");
    return list.map((r) => (r && typeof r === "object" ? row((r as any).vehicle, (r as any).spot) : null)).filter((r): r is SpotImportRow => !!r);
  }
  const lines = body.split(/\r?\n/).filter((l) => l.trim());
  const header = csvFields(lines[0]!).map((h) => h.trim().toLowerCase());
  const vi = header.indexOf("vehicle");
  const si = header.indexOf("spot");
  if (vi < 0 || si < 0) throw new Error("A CSV spot import needs a header with `vehicle` and `spot` columns.");
  return lines
    .slice(1)
    .map((l) => {
      const f = csvFields(l);
      return row(f[vi], f[si]);
    })
    .filter((r): r is SpotImportRow => !!r);
}

/** One CSV line's fields; a double-quoted field may hold commas and "" for a quote. */
function csvFields(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out;
}

/** A CSV field, quoted when it must be. */
export function csvField(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/**
 * Each import row matched to one of the community's vehicles: by id, else by
 * licence plate (spacing and case ignored, and only when one vehicle has it).
 * Returns the spot per vehicle id, and the rows that matched none.
 */
export function matchSpotImport(
  rows: readonly SpotImportRow[],
  vehicles: readonly { id: string; license_plate?: string | null }[]
): { spotByVehicle: Map<string, string>; unmatched: SpotImportRow[] } {
  const plateKey = (p: unknown) => String(p ?? "").replace(/\s+/g, "").toUpperCase();
  const byId = new Map(vehicles.map((v) => [v.id, v.id]));
  const byPlate = new Map<string, string | null>();
  for (const v of vehicles) {
    const k = plateKey(v.license_plate);
    if (k) byPlate.set(k, byPlate.has(k) ? null : v.id);
  }
  const spotByVehicle = new Map<string, string>();
  const unmatched: SpotImportRow[] = [];
  for (const r of rows) {
    const id = byId.get(r.vehicle) ?? byPlate.get(plateKey(r.vehicle)) ?? null;
    if (id) spotByVehicle.set(id, r.spot);
    else unmatched.push(r);
  }
  return { spotByVehicle, unmatched };
}
