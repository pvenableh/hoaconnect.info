/**
 * What dropping `hoa_vehicles.parking_spot` would lose
 * (scripts/drop-vehicle-parking-spot.ts): a vehicle whose free-text spot is
 * set but which is on no space. A vehicle on a space keeps its spot as the
 * space; one with an empty or blank spot loses nothing.
 *
 * Pure: no Directus.
 */
export interface SpotDropVehicle {
  readonly id: string;
  readonly parking_spot?: string | null;
  readonly space?: unknown;
  readonly organization?: unknown;
  readonly unit_id?: unknown;
  readonly license_plate?: string | null;
  readonly make?: string | null;
  readonly model?: string | null;
  readonly status?: string | null;
}

export interface SpotDropPlan {
  /** Vehicles with a spot set. */
  readonly withSpot: number;
  /** Of those, the ones on a space. */
  readonly onSpace: number;
  /** Spot set, no space: the text is lost when the field goes. */
  readonly blocked: readonly SpotDropVehicle[];
}

const ref = (v: unknown): string | null =>
  v == null || v === "" ? null : typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : String(v);

export function planSpotFieldDrop(vehicles: readonly SpotDropVehicle[]): SpotDropPlan {
  const withSpot = vehicles.filter((v) => typeof v.parking_spot === "string" && v.parking_spot.trim());
  const blocked = withSpot.filter((v) => !ref(v.space));
  return { withSpot: withSpot.length, onSpace: withSpot.length - blocked.length, blocked };
}
