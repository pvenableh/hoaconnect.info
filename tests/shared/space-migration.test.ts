/**
 * The parking-spot plan (docs/spec-spaces.md, "Vehicles move to spaces" ›
 * Migration): new spaces, case and whitespace, one unit vs a conflict, and an
 * idempotent rerun.
 */
import { describe, expect, it } from "vitest";
import { csvField, matchSpotImport, parseSpotImport, planParkingSpots, type MigrationSpace, type MigrationVehicle } from "#core/shared/spaces/migration";
import { MIGRATION_ASSIGNMENT_NOTE } from "#core/shared/spaces/records";
import { migratedSpaceId, spaceAssignmentId } from "#core/server/utils/space-ids";

const v = (id: string, unit: string | null, spot: string | null, over: Partial<MigrationVehicle> = {}): MigrationVehicle => ({
  id,
  unit,
  spot,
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

describe("the script's ids and a whole run (scripts/migrate-parking-spots.ts)", () => {
  it("one space id per community and label, spelling and spacing ignored; another community gets another", () => {
    expect(migratedSpaceId("org-1", "P-14")).toBe(migratedSpaceId("org-1", "  p-14 "));
    expect(migratedSpaceId("org-1", "P-14")).not.toBe(migratedSpaceId("org-2", "P-14"));
    expect(migratedSpaceId("org-1", "P-14")).not.toBe(migratedSpaceId("org-1", "P-15"));
    // The history row is the first of its day: round 0, the id a later Assign would collide with.
    expect(spaceAssignmentId(migratedSpaceId("org-1", "P-14"), "2026-08-22", 0)).toBe(spaceAssignmentId(migratedSpaceId("org-1", "P-14"), "2026-08-22"));
  });

  it("applying the plan as the script writes it, then planning again, writes nothing", () => {
    const vehicles: MigrationVehicle[] = [
      { id: "a", unit: "u1", spot: "P-1", start_date: "2026-08-22T00:00:00Z" },
      { id: "b", unit: "u1", spot: " p-1", date_created: "2026-09-01T00:00:00Z" },
      { id: "c", unit: "u2", spot: "P-2" },
      { id: "d", unit: "u3", spot: "P-2" },
    ];
    const first = planParkingSpots(vehicles, []);
    expect(first.create.map((p) => [p.label, p.unitId, p.vehicleIds])).toEqual([
      ["P-1", "u1", ["a", "b"]],
      ["P-2", null, []],
    ]);
    // What the script writes: the spaces (assigned or not) and the vehicles' links.
    const spaces: MigrationSpace[] = first.create.map((p) => ({ id: migratedSpaceId("org-1", p.label), label: p.label, current_unit: p.unitId }));
    const linked = vehicles.map((v) => {
      const p = first.create.find((c) => c.vehicleIds.includes(v.id));
      return p ? { ...v, space: migratedSpaceId("org-1", p.label) } : v;
    });
    const again = planParkingSpots(linked, spaces);
    expect([again.create, again.link, again.conflicts]).toEqual([[], [], []]);
  });
});

describe("the spot import file", () => {
  it("reads CSV with a vehicle and spot header, quoted fields and other columns", () => {
    const csv = '\uFEFFplate note,Vehicle,SPOT\r\nx,v1,P-1\n"a, b",7ABC123,"Bay ""9"", north"\n\n,v3,\n,,P-4\n';
    expect(parseSpotImport(csv)).toEqual([
      { vehicle: "v1", spot: "P-1" },
      { vehicle: "7ABC123", spot: 'Bay "9", north' },
    ]);
  });

  it("reads JSON as an array of {vehicle, spot}", () => {
    expect(parseSpotImport('[{"vehicle":"v1","spot":" P-1 "},{"vehicle":"v2"},null]')).toEqual([{ vehicle: "v1", spot: "P-1" }]);
    expect(() => parseSpotImport("[]x")).toThrow();
  });

  it("refuses a CSV without the two columns; an empty file is no rows", () => {
    expect(() => parseSpotImport("id,parking\nv1,P-1")).toThrow(/vehicle.*spot/);
    expect(parseSpotImport("  ")).toEqual([]);
  });

  it("csvField quotes only when it must, and reads back the same", () => {
    expect(csvField("P-1")).toBe("P-1");
    expect(parseSpotImport(`vehicle,spot\nv1,${csvField('A, "b"')}`)).toEqual([{ vehicle: "v1", spot: 'A, "b"' }]);
  });

  it("matches rows by id, else by a plate one vehicle has; the rest are unmatched", () => {
    const vehicles = [
      { id: "v1", license_plate: "7ABC123" },
      { id: "v2", license_plate: "DUP 1" },
      { id: "v3", license_plate: "dup1" },
      { id: "v4", license_plate: null },
    ];
    const { spotByVehicle, unmatched } = matchSpotImport(
      [
        { vehicle: "v4", spot: "P-4" },
        { vehicle: "7abc 123", spot: "P-1" },
        { vehicle: "DUP1", spot: "P-2" },
        { vehicle: "nobody", spot: "P-9" },
      ],
      vehicles
    );
    expect([...spotByVehicle]).toEqual([["v4", "P-4"], ["v1", "P-1"]]);
    expect(unmatched.map((r) => r.vehicle)).toEqual(["DUP1", "nobody"]);
  });
});
