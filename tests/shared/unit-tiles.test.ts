import { describe, expect, it } from "vitest";
import { unitTiles, unitsSummary, type TileLink } from "#core/shared/units/unit-tiles";

const TODAY = "2026-12-01";
const member = (id: string, first: string, last: string, bal = 0, type = "owner") => ({
  id, first_name: first, last_name: last, outstanding_balance: bal, member_type: type,
});
const link = (unit: string, m: ReturnType<typeof member>, extra: Partial<TileLink> = {}): TileLink => ({
  unit_id: unit, member_id: m, is_primary_unit: true, ...extra,
});
const units = [
  { id: "u1", unit_number: "1A", status: "active" },
  { id: "u2", unit_number: "2A", status: "active" },
  { id: "u3", unit_number: "3A", status: "inactive" },
];

describe("unitTiles", () => {
  it("names the occupant, the role and a green dot", () => {
    const [t] = unitTiles(units, [link("u1", member("m1", "Maya", "Chen"))], TODAY);
    expect(t).toMatchObject({ occupant: "Maya Chen", role: "Owner", balance: 0, status: "ok" });
  });
  it("a unit with no current occupant is vacant, a warn dot", () => {
    const t = unitTiles(units, [], TODAY)[1]!;
    expect(t).toMatchObject({ occupant: null, role: null, status: "warn", statusLabel: "Vacant" });
  });
  it("a link that ended before today is not an occupant", () => {
    const ended = link("u1", member("m1", "Old", "Tenant"), { end_date: "2026-01-01" });
    expect(unitTiles(units, [ended], TODAY)[0]!.occupant).toBeNull();
  });
  it("a balance owed turns the dot red and is shown", () => {
    const t = unitTiles(units, [link("u1", member("m1", "Tom", "Becker", 412))], TODAY)[0]!;
    expect(t).toMatchObject({ balance: 412, status: "bad" });
  });
  it("the unit link's residency beats the member's own", () => {
    const t = unitTiles(units, [link("u1", member("m1", "P", "R", 0, "owner"), { member_type: "tenant" })], TODAY)[0]!;
    expect(t.role).toBe("Tenant");
  });
  it("two occupants read as the primary plus a count", () => {
    const ls = [
      link("u1", member("m2", "Zed", "Zane"), { is_primary_unit: false }),
      link("u1", member("m1", "Amy", "Ames")),
    ];
    expect(unitTiles(units, ls, TODAY)[0]!.occupant).toBe("Amy Ames +1");
  });
  it("a member's balance counts once, on their primary unit", () => {
    const m = member("m1", "Tom", "Becker", 100);
    const ls = [link("u1", m), link("u2", m, { is_primary_unit: false })];
    const t = unitTiles(units, ls, TODAY);
    expect([t[0]!.balance, t[1]!.balance]).toEqual([100, 0]);
  });
  it("an inactive unit is grey whatever it owes", () => {
    const t = unitTiles(units, [link("u3", member("m1", "A", "B", 50))], TODAY)[2]!;
    expect(t.status).toBe("neutral");
  });
  it("a unit id given as an expanded object still joins", () => {
    const l = { ...link("u1", member("m1", "A", "B")), unit_id: { id: "u1" } };
    expect(unitTiles(units, [l], TODAY)[0]!.occupant).toBe("A B");
  });
});

describe("unitsSummary", () => {
  it("counts units, occupied, vacant, owing and owed", () => {
    const tiles = unitTiles(units, [link("u1", member("m1", "A", "B", 412))], TODAY);
    expect(unitsSummary(tiles)).toEqual({ units: 3, occupied: 1, vacant: 1, owing: 1, owed: 412 });
  });
});
