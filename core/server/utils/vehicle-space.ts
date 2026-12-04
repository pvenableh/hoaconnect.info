/**
 * A vehicle's `space` on the write paths (docs/spec-spaces.md, "Vehicles move
 * to spaces"): the admin's unit records routes and a resident's change
 * request accept `space` only as null or a space of this community whose
 * `current_unit` is the vehicle's unit (core/shared/spaces/vehicles.ts
 * `checkVehicleSpace`). The space is read with the app's token: no policy
 * reads hoa_spaces.
 *
 * Also the fields a vehicle read adds so it can show the space's label
 * (`withVehicleSpace` turns them into {id, label} or null).
 */
import { readItems } from "@directus/sdk";
import { VEHICLE_SPACE_REFUSAL_TEXT, checkVehicleSpace, type VehicleSpaceRef } from "#core/shared/spaces/vehicles";

/** Dotted fields a vehicle read adds for its space's label (app token only). */
export const VEHICLE_SPACE_FIELDS = ["space.id", "space.label", "space.current_unit"] as const;

/**
 * The space a vehicle of `unitId` may point at, checked: undefined when the
 * write does not touch `space`, null for none, else {id, label}. Throws 400
 * with a sentence the person can act on.
 */
export async function assertVehicleSpace(orgId: string, unitId: string | null, requested: unknown): Promise<VehicleSpaceRef | null | undefined> {
  if (requested === undefined) return undefined;
  let space: any = null;
  if (typeof requested === "string" && requested) {
    const rows = (await getTypedDirectus().request(
      readItems("hoa_spaces" as never, {
        filter: { id: { _eq: requested }, organization: { _eq: orgId } },
        fields: ["id", "label", "current_unit"],
        limit: 1,
      } as never)
    )) as unknown as any[];
    space = rows?.[0] ?? null;
  }
  const check = checkVehicleSpace(requested, space, unitId);
  if (check.ok === false) {
    throw createError({ statusCode: 400, message: VEHICLE_SPACE_REFUSAL_TEXT[check.reason], data: { reason: check.reason } });
  }
  return check.space;
}
