/**
 * Vehicles on spaces (docs/spec-spaces.md, "Vehicles move to spaces"):
 * `hoa_vehicles.space` points at one of its unit's current spaces, or at
 * nothing. It replaced the free-text spot, which is gone.
 *
 *   on a space   a vehicle counts as on a space only while the space's
 *                `current_unit` is the vehicle's unit. Release and replace
 *                clear the link, but a read never trusts that alone: a stale
 *                link shows nothing, so no answer carries another unit's
 *                vehicle on a space, or a space through another unit's car.
 *   a write      `space` is null, or a space of the community whose
 *                `current_unit` is the vehicle's unit. Anything else is
 *                refused with a sentence a resident or an admin can act on.
 *
 * Pure: no Directus, no H3.
 */
import { refId } from "./records";

/** A vehicle as a space carries it: the unit's own car, for the unit's own eyes or a runner's. */
export interface SpaceVehicleOut {
  readonly id: string;
  readonly make: string | null;
  readonly model: string | null;
  readonly color: string | null;
  readonly year: string | null;
  readonly license_plate: string | null;
  /** The photo's file id, served by the asset proxy. */
  readonly image: string | null;
  /** The photo's measured tone (P3), so floating controls adapt over it. */
  readonly image_tone: "light" | "dark" | null;
}

/** The space a vehicle shows: its id and label. */
export interface VehicleSpaceRef {
  readonly id: string;
  readonly label: string;
}

const text = (v: unknown): string | null => (v == null || v === "" ? null : String(v));

/** A vehicle row's unit, whichever field the read named it by. */
export function vehicleUnitId(v: { unit_id?: unknown; unit?: unknown } | null | undefined): string | null {
  return refId(v?.unit_id) ?? refId(v?.unit);
}

/**
 * The space a vehicle row is on, read with `space.id`, `space.label` and
 * `space.current_unit`: only while that space is still its unit's. `units`,
 * when given, are the units the viewer may see spaces of (a member's current
 * units); a vehicle of any other unit shows no space.
 */
export function vehicleSpaceOf(
  v: { space?: unknown; unit_id?: unknown; unit?: unknown } | null | undefined,
  units?: readonly string[]
): VehicleSpaceRef | null {
  const space = v?.space && typeof v.space === "object" ? (v.space as Record<string, unknown>) : null;
  const id = refId(space);
  const unit = vehicleUnitId(v);
  if (!space || !id || !unit) return null;
  if (refId(space.current_unit) !== unit) return null;
  if (units && !units.includes(unit)) return null;
  const label = text(space.label);
  return label ? { id, label } : null;
}

/**
 * What a read sends for a vehicle's spot: `space` as {id, label} or null, in
 * place of the expanded relation. Every other field is passed through as read.
 */
export function withVehicleSpace<T extends Record<string, any>>(v: T, units?: readonly string[]): Omit<T, "space"> & { space: VehicleSpaceRef | null } {
  return { ...withImageTone(v), space: vehicleSpaceOf(v, units) };
}

/**
 * A row read with `image.id` and `image.tone` sent on as `image` (the file id,
 * as before) and `image_tone` (P3). A row whose image is already an id passes through.
 */
export function withImageTone<T extends Record<string, any>>(row: T): T {
  const f = row?.image;
  if (!f || typeof f !== "object") return row;
  return { ...row, image: refId(f), image_tone: f.tone === "light" || f.tone === "dark" ? f.tone : null };
}

/** The spot a vehicle shows: its space's label, else null. */
export function vehicleSpotLabel(v: { space?: unknown } | null | undefined): string | null {
  return v?.space && typeof v.space === "object" ? text((v.space as Record<string, unknown>).label) : null;
}

/** "2015 Black Volvo XC70": whatever of it is on file, else "". */
export function vehicleName(v: { year?: unknown; color?: unknown; make?: unknown; model?: unknown } | null | undefined): string {
  return [v?.year, v?.color, v?.make, v?.model].filter(Boolean).join(" ");
}

export function spaceVehicleOut(v: any): SpaceVehicleOut {
  return {
    id: String(v?.id ?? ""),
    make: text(v?.make),
    model: text(v?.model),
    color: text(v?.color),
    year: text(v?.year),
    license_plate: text(v?.license_plate),
    image: refId(v?.image),
    image_tone: v?.image && typeof v.image === "object" && (v.image.tone === "light" || v.image.tone === "dark") ? v.image.tone : null,
  };
}

const vehicleOrder = (a: SpaceVehicleOut, b: SpaceVehicleOut) =>
  [a.make, a.model, a.license_plate, a.id].join(" ").localeCompare([b.make, b.model, b.license_plate, b.id].join(" "), "en-US", { sensitivity: "base" });

/**
 * The vehicles on each space, from vehicle rows read with `space` and
 * `unit_id` and the spaces as read (with `current_unit`): a vehicle is on a
 * space only when it is not archived and its unit is the space's current unit.
 */
export function vehiclesBySpace(vehicles: readonly any[] | undefined, spaces: readonly any[] | undefined): Map<string, SpaceVehicleOut[]> {
  const holder = new Map<string, string | null>();
  for (const s of spaces ?? []) {
    const id = refId(s);
    if (id) holder.set(id, refId(s?.current_unit));
  }
  const out = new Map<string, SpaceVehicleOut[]>();
  for (const v of vehicles ?? []) {
    if (v?.status === "archived") continue;
    const space = refId(v?.space);
    const unit = vehicleUnitId(v);
    if (!space || !unit || !holder.has(space) || holder.get(space) !== unit) continue;
    const list = out.get(space) ?? [];
    list.push(spaceVehicleOut(v));
    out.set(space, list);
  }
  for (const list of out.values()) list.sort(vehicleOrder);
  return out;
}

/**
 * The vehicles whose `space` an assignment clears: every one on the space
 * whose unit is not the unit it now goes to (`keepUnit`; null on a release,
 * so all of them).
 */
export function vehiclesToClear(vehicles: readonly any[] | undefined, spaceId: string, keepUnit: string | null): string[] {
  return (vehicles ?? [])
    .filter((v) => refId(v?.space) === spaceId && (!keepUnit || vehicleUnitId(v) !== keepUnit))
    .map((v) => String(v.id));
}

export type VehicleSpaceRefusal = "bad_space" | "not_found" | "no_unit" | "not_units";

export type VehicleSpaceCheck =
  | { readonly ok: true; readonly space: VehicleSpaceRef | null }
  | { readonly ok: false; readonly reason: VehicleSpaceRefusal };

export const VEHICLE_SPACE_REFUSAL_TEXT: Record<VehicleSpaceRefusal, string> = {
  bad_space: "That isn't a valid space.",
  not_found: "That space isn't one of this community's.",
  no_unit: "Choose the vehicle's unit before its space.",
  not_units: "That space isn't assigned to this vehicle's unit. Choose one of the unit's spaces, or none.",
};

/**
 * Whether a vehicle of `unitId` may point at `requested` (a space id, or null
 * for none). `space` is that space as read for this community (id, label,
 * current_unit), or null when no such space was found.
 */
export function checkVehicleSpace(requested: unknown, space: any | null, unitId: string | null): VehicleSpaceCheck {
  if (requested === null || requested === "") return { ok: true, space: null };
  if (typeof requested !== "string") return { ok: false, reason: "bad_space" };
  if (!space || refId(space) !== requested) return { ok: false, reason: "not_found" };
  if (!unitId) return { ok: false, reason: "no_unit" };
  if (refId(space.current_unit) !== unitId) return { ok: false, reason: "not_units" };
  return { ok: true, space: { id: requested, label: text(space.label) ?? "" } };
}
