import { describe, expect, it } from "vitest";
import { suggestMatches, type MatchUnit } from "#core/shared/quickbooks/match";

const units: MatchUnit[] = [
  { id: "u12b", unitNumber: "12B", address: "12 Harbor Way Unit B", owners: [{ memberId: "m1", name: "Ada Lovelace" }] },
  { id: "u4", unitNumber: "Unit 4", address: "9 Harbor Way Unit 4", owners: [{ memberId: "m2", name: "Grace Hopper" }, { memberId: "m3", name: "Alan Turing" }] },
  { id: "u40", unitNumber: "40", address: "9 Harbor Way Unit 40", owners: [{ memberId: "m4", name: "Edsger Dijkstra" }] },
];

const one = (displayName: string, address?: string) => suggestMatches([{ id: "c", displayName, address }], units)[0]!;

describe("suggestMatches", () => {
  it("unit number in the name, with a sole owner as the member", () => {
    expect(one("Lovelace - 12B")).toMatchObject({ unitId: "u12b", memberId: "m1", reason: "unit_number", score: 90 });
    expect(one("Apt 12-B Lovelace")).toMatchObject({ unitId: "u12b", reason: "unit_number" });
  });
  it("matches whole numbers only: 4 is not 40", () => {
    expect(one("Unit 4 Hopper")).toMatchObject({ unitId: "u4", reason: "unit_number" });
    expect(one("Dijkstra #40")).toMatchObject({ unitId: "u40" });
  });
  it("several owners leave the member open", () => {
    expect(one("Unit 4")).toMatchObject({ unitId: "u4", memberId: null });
  });
  it("address: equal to the unit address, or a unit marker in it", () => {
    expect(one("Hopper Trust", "9 Harbor Way Unit 4")).toMatchObject({ unitId: "u4", reason: "address", score: 80 });
    expect(one("Hopper Trust", "500 Elm St, Apt 12B")).toMatchObject({ unitId: "u12b", reason: "address" });
  });
  it("a bare street number is not a unit number", () => {
    expect(one("Somebody", "40 Elm St")).toMatchObject({ unitId: null, reason: "none" });
  });
  it("owner name when nothing else fits", () => {
    expect(one("Edsger Dijkstra")).toMatchObject({ unitId: "u40", memberId: "m4", reason: "name", score: 60 });
    expect(one("Turing, Alan")).toMatchObject({ unitId: "u4", memberId: "m3", reason: "name" });
  });
  it("ties stay unmatched", () => {
    const twin: MatchUnit[] = [
      { id: "a", unitNumber: "1", address: "1 Main St", owners: [{ memberId: "x", name: "Pat Lee" }] },
      { id: "b", unitNumber: "2", address: "1 Main St", owners: [{ memberId: "y", name: "Pat Lee" }] },
    ];
    expect(suggestMatches([{ id: "c", displayName: "Pat Lee" }], twin)[0]).toMatchObject({ unitId: null, memberId: null, score: 0, reason: "none" });
    expect(suggestMatches([{ id: "c", displayName: "Lee", address: "1 Main St" }], twin)[0]).toMatchObject({ unitId: null, reason: "none" });
  });
  it("no match, and no units at all", () => {
    expect(one("Nobody Known")).toMatchObject({ unitId: null, reason: "none", score: 0 });
    expect(suggestMatches([{ id: "c", displayName: "Unit 4" }], [])[0]).toMatchObject({ unitId: null, reason: "none" });
  });
  it("keeps customer order and ids", () => {
    const r = suggestMatches([{ id: "x", displayName: "12B" }, { id: "y", displayName: "zzz" }], units);
    expect(r.map((s) => s.customerId)).toEqual(["x", "y"]);
  });
});
