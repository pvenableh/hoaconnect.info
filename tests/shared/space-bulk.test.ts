/**
 * The bulk-add grammar for spaces (core/shared/spaces/bulk.ts): a pattern
 * "P-1 … P-28" (several separators, padding from the first number, a
 * number-only end), pasted labels, and the all-or-nothing checks.
 */
import { describe, expect, it } from "vitest";
import { labelsFromPattern, labelsFromText, planBulkSpaces, MAX_BULK_SPACES } from "#core/shared/spaces/bulk";

const labels = (p: string) => {
  const r = labelsFromPattern(p);
  return r.ok ? r.labels : r.reason;
};

describe("labelsFromPattern", () => {
  it("reads every separator", () => {
    for (const p of ["P-1 … P-3", "P-1…P-3", "P-1...P-3", "P-1..P-3", "P-1 – P-3", "P-1 — P-3", "P-1 to P-3", "P-1 - P-3", "P-1 … p-3"]) {
      expect(labels(p), p).toEqual(["P-1", "P-2", "P-3"]);
    }
    // The first label's spelling is kept.
    expect(labels("p-1 … P-2")).toEqual(["p-1", "p-2"]);
  });

  it("keeps text after the number, pads from a leading zero, takes a number-only end", () => {
    expect(labels("B1-north … B3-north")).toEqual(["B1-north", "B2-north", "B3-north"]);
    expect(labels("L08 … L11")).toEqual(["L08", "L09", "L10", "L11"]);
    expect(labels("Locker 9 to 11")).toEqual(["Locker 9", "Locker 10", "Locker 11"]);
    expect(labels("7…9")).toEqual(["7", "8", "9"]);
  });

  it("refuses what it cannot read", () => {
    expect(labels("P-1")).toBe("bad_pattern");
    expect(labels("P-1-P-3")).toBe("bad_pattern");
    expect(labels("P-1 … L-3")).toBe("bad_pattern");
    expect(labels("P-a … P-c")).toBe("bad_pattern");
    expect(labels("P-3 … P-1")).toBe("backwards");
    expect(labels(`P-1 … P-${MAX_BULK_SPACES + 1}`)).toBe("too_many");
    expect(labels(`P-1 … P-${MAX_BULK_SPACES}`)).toHaveLength(MAX_BULK_SPACES);
  });
});

describe("labelsFromText and planBulkSpaces", () => {
  it("splits lines, commas and tabs, trims and drops blanks", () => {
    expect(labelsFromText("A 1\n\n  B  2 ,C\tD\r\n")).toEqual(["A 1", "B 2", "C", "D"]);
    expect(labelsFromText(["X", " Y "])).toEqual(["X", "Y"]);
  });

  it("lists duplicates within the list and against the community, case and spacing ignored, once each", () => {
    const plan = planBulkSpaces({ pattern: "P-1 … P-3", labels: "Q, q, Q " }, [{ label: "p-2" }]);
    expect(plan).toEqual({ ok: false, reason: "duplicate", labels: ["P-2", "q"] });
  });

  it("refuses nothing given, too long, too many; passes a clean plan in order", () => {
    expect(planBulkSpaces({}, [])).toMatchObject({ ok: false, reason: "empty" });
    expect(planBulkSpaces({ labels: "x".repeat(41) }, [])).toMatchObject({ ok: false, reason: "too_long", labels: ["x".repeat(41)] });
    expect(planBulkSpaces({ pattern: "P-1 … P-500", labels: "Extra" }, [])).toMatchObject({ ok: false, reason: "too_many" });
    expect(planBulkSpaces({ pattern: "P-1 … P-2", labels: "Bike 1" }, [{ label: "P-3" }])).toEqual({ ok: true, labels: ["P-1", "P-2", "Bike 1"] });
  });
});
