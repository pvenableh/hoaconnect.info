import { describe, expect, it } from "vitest";
import { DEMO_UNITS, planHomes } from "#core/shared/demo/seed";

const units = [
  { id: "u1", unit_number: "101" },
  { id: "u2", unit_number: "102" },
  { id: "u3", unit_number: "103" },
];
const m = (id: string, last: string, type: string | null = "owner", user: string | null = null) => ({
  id, first_name: "A", last_name: last, member_type: type, user,
});

describe("planHomes", () => {
  it("houses owners and tenants by name in the free units, in order", () => {
    const plan = planHomes(units, [m("m2", "Zane", "tenant"), m("m1", "Ames")], new Set(), new Set(), "admin");
    expect(plan).toEqual([
      { memberId: "m1", unitId: "u1", memberType: "owner" },
      { memberId: "m2", unitId: "u2", memberType: "tenant" },
    ]);
  });
  it("skips the demo admin, managers and anyone already housed, and fills only free units", () => {
    const plan = planHomes(
      units,
      [m("admin-m", "Admin", "owner", "admin"), m("mgr", "Manager", null), m("m1", "Ames"), m("m2", "Bell")],
      new Set(["m1"]),
      new Set(["u1"]),
      "admin",
    );
    expect(plan).toEqual([{ memberId: "m2", unitId: "u2", memberType: "owner" }]);
  });
  it("leaves residents unhoused when the units run out", () => {
    const plan = planHomes(units.slice(0, 1), [m("m1", "Ames"), m("m2", "Bell")], new Set(), new Set(), "admin");
    expect(plan.map((p) => p.memberId)).toEqual(["m1"]);
  });
  it("each demo has more units than residents, so some read vacant", () => {
    expect(DEMO_UNITS.demo!.length).toBe(12);
    expect(DEMO_UNITS["demo-classic"]!.length).toBe(6);
  });
});
