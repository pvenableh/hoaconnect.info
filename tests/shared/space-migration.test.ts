/**
 * The parking-spot plan (docs/spec-spaces.md, "Vehicles move to spaces" ›
 * Migration): new spaces, case and whitespace, one unit vs a conflict, and an
 * idempotent rerun.
 */
import { describe, expect, it } from "vitest";
import { planParkingSpots, type MigrationSpace, type MigrationVehicle } from "#core/shared/spaces/migration";
import { MIGRATION_ASSIGNMENT_NOTE } from "#core/shared/spaces/records";

const v = (id: string, unit: string | null, parking_spot: string | null, over: Partial<MigrationVehicle> = {}): MigrationVehicle => ({
  id,
  unit,
  parking_spot,
  date_created: "2025-03-01T12:00:00Z",
  ...over,
});

describe("new spaces", () => {
  it("makes one space per distinct spot, trimmed and case ignored", () => {
    const plan = planParkingSpots(
      [
        v("v1", "u1", "P-14", { start_date: "2024-05-01" }),
        v("v2", "u1", "  p-14 "),
        v("v3", "u2", "P-2"),
        v("v4", "u3", ""),
        v("v5", "u3", null),
        v("v6", "u4", "Bay   9"),
      ],
      []
    );
    expect(plan.create).toEqual([
      { label: "Bay 9", labelKey: "bay 9", unitId: "u4", startsOn: "2025-03-01", note: MIGRATION_ASSIGNMENT_NOTE, vehicleIds: ["v6"] },
      { label: "P-2", labelKey: "p-2", unitId: "u2", startsOn: "2025-03-01", note: MIGRATION_ASSIGNMENT_NOTE, vehicleIds: ["v3"] },
      { label: "P-14", labelKey: "p-14", unitId: "u1", startsOn: "2024-05-01", note: MIGRATION_ASSIGNMENT_NOTE, vehicleIds: ["v1", "v2"] },
    ]);
    expect(plan.conflicts).toEqual([]);
    expect(plan.link).toEqual([]);
  });

  it("starts the history on the earliest vehicle, start_date before date_created, and takes its spelling", () => {
    const plan = planParkingSpots(
      [
        v("late", "u1", "p-14", { start_date: "2025-09-01" }),
        v("early", "u1", "P-14", { date_created: "2023-02-02T00:00:00Z" }),
      ],
      []
    );
    expect(plan.create[0]).toMatchObject({ label: "P-14", startsOn: "2023-02-02", vehicleIds: ["early", "late"] });
  });
});

describe("one unit vs a conflict", () => {
  it("creates a spot two units name unassigned, and lists it", () => {
    const plan = planParkingSpots([v("v1", "u1", "P-3"), v("v2", "u2", "p-3"), v("v3", "u1", "P-4")], []);
    expect(plan.create.find((c) => c.label === "P-3")).toEqual({ label: "P-3", labelKey: "p-3", unitId: null, startsOn: null, note: null, vehicleIds: [] });
    expect(plan.create.find((c) => c.label === "P-4")?.unitId).toBe("u1");
    expect(plan.conflicts).toEqual([{ label: "P-3", unitIds: ["u1", "u2"], vehicleIds: ["v1", "v2"] }]);
  });

  it("skips a vehicle with no unit and a spot too long to be a label", () => {
    const plan = planParkingSpots([v("v1", null, "P-1"), v("v2", "u1", "x".repeat(41))], []);
    expect(plan.create).toEqual([]);
    expect(plan.skipped).toEqual({ noUnit: ["v1"], tooLong: ["x".repeat(41)] });
  });
});

describe("rerun", () => {
  const vehicles = [v("v1", "u1", "P-14"), v("v2", "u1", "p-14"), v("v3", "u2", "P-3"), v("v4", "u3", "P-3")];

  it("creates nothing a space already has, case ignored", () => {
    const existing: MigrationSpace[] = [
      { id: "s14", label: "P-14", current_unit: "u1" },
      { id: "s3", label: "p-3", current_unit: null },
    ];
    const plan = planParkingSpots(vehicles, existing);
    expect(plan.create).toEqual([]);
    expect(plan.conflicts).toEqual([]);
    expect(plan.link).toEqual([{ spaceId: "s14", vehicleIds: ["v1", "v2"] }]);
  });

  it("writes nothing once the vehicles are on their space", () => {
    const linked = vehicles.map((x) => (x.unit === "u1" ? { ...x, space: "s14" } : x));
    const plan = planParkingSpots(linked, [
      { id: "s14", label: "P-14", current_unit: { id: "u1" } },
      { id: "s3", label: "P-3", current_unit: null },
    ]);
    expect(plan).toEqual({ create: [], conflicts: [], link: [], skipped: { noUnit: [], tooLong: [] } });
  });

  it("leaves a space the board reassigned alone", () => {
    const plan = planParkingSpots(vehicles, [{ id: "s14", label: "P-14", current_unit: "u9" }, { id: "s3", label: "P-3" }]);
    expect(plan.link).toEqual([]);
  });
});
