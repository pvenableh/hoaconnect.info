/** Whether the homes carry a project evenly (core/shared/projects/home-owed.ts). Made-up figures. */
import { describe, expect, it } from "vitest";
import { sharesOf, standingOf } from "#core/shared/projects/home-owed";

const labels = new Map([["a", "Unit 1"], ["b", "Unit 2"], ["c", "Unit 3"], ["d", "Unit 10"]]);
const even = sharesOf([...labels.keys()].map((unitId) => ({ unitId, weight: null })));
const cost = (unitId: string, cents: number) => ({ unitId, label: labels.get(unitId)!, cents, pct: null });

describe("standingOf", () => {
  it("counts a home paying over time as even, and marks the one far off", () => {
    const got = standingOf([cost("a", 1000), cost("b", 400), cost("c", 1050), cost("d", 300)], [{ unitId: "b", owed: 600, on: "2024-01-01" }], [], labels, even, 4000);
    expect(got.map((h) => [h.label, h.total, h.pct, h.offBy, h.uneven])).toEqual([["Unit 1", 1000, 25, 0, false], ["Unit 2", 1000, 25, 0, false], ["Unit 3", 1050, 26.3, 50, false], ["Unit 10", 300, 7.5, -700, true]]);
  });
  it("lists a home that paid nothing, and marks it", () => {
    const got = standingOf([cost("a", 1000), cost("b", 1000), cost("c", 1000)], [], [], labels, even, 0);
    expect(got[3]).toMatchObject({ label: "Unit 10", total: 0, pct: null, uneven: true });
  });
  it("marks none with too few homes to compare", () => {
    expect(standingOf([cost("a", 1000), cost("b", 1)], [], [], labels, even, 0).every((h) => h.offBy === null && !h.uneven)).toBe(true);
  });
  it("never owes less than nothing", () => {
    const paid = [{ unitId: "a", date: "2024-02-01", cents: 900, past: true }];
    expect(standingOf([cost("a", 900)], [{ unitId: "a", owed: 500, on: "2024-01-01" }], paid, labels, even, 0)[0]).toMatchObject({ owed: 0, total: 900 });
  });
  it("goes by voting percentage once every home has one, and evenly until then", () => {
    const weights = (d: number | null) => sharesOf([["a", 30], ["b", 30], ["c", 30], ["d", d]].map(([unitId, weight]) => ({ unitId: unitId as string, weight: weight as number | null })));
    const costs = [cost("a", 300), cost("b", 300), cost("c", 300), cost("d", 100)];
    expect(standingOf(costs, [], [], labels, weights(10), 1000).map((h) => [h.sharePct, h.expected, h.uneven])).toEqual([[30, 300, false], [30, 300, false], [30, 300, false], [10, 100, false]]);
    expect(standingOf(costs, [], [], labels, weights(null), 1000)[3]).toMatchObject({ sharePct: 25, uneven: true });
  });
  it("does not mark every home when reserves paid part of the project", () => {
    const got = standingOf(["a", "b", "c", "d"].map((u) => cost(u, 1000)), [], [], labels, even, 90000);
    expect(got.every((h) => h.expected === 1000 && !h.uneven)).toBe(true);
  });
});
