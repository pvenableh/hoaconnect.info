/**
 * core/shared/finance/vendors.ts — the vendor field's search, near matches,
 * Vendors to tidy, and the merge refusals (docs/plan-finance-dashboard.md §4a).
 */
import { describe, expect, it } from "vitest";
import { VENDOR_RELATIONS, mergeRefusal, nearMatches, searchVendors, tidyGroups } from "#core/shared/finance/vendors";
import layout from "#core/server/generated/directus-layout.json";

const vendors = [
  { id: "fpl", company: "Florida Power & Light", status: "active", default_category: "utilities" },
  { id: "acme", company: "Acme Roofing LLC", status: "active" },
  { id: "green", company: "Green Thumb Lawn Care", name: "Gina", status: "active" },
  { id: "old", company: "Florida Water", status: "archived" },
];
const names = [
  { vendor: "fpl", name: "FPL" },
  { vendor: "fpl", name: "FPL DIRECT DEBIT", end_date: "2026-01-01" },
  { vendor: "green", name: "GREEN THUMB" },
];

describe("searchVendors", () => {
  it('typing "FPL" selects Florida Power & Light, by its other name', () => {
    const [hit, ...rest] = searchVendors(vendors, names, "FPL");
    expect(hit).toMatchObject({ id: "fpl", label: "Florida Power & Light", matchedName: "FPL", default_category: "utilities" });
    expect(rest).toEqual([]);
  });

  it("matches the vendor's own name by word start, and never an archived vendor", () => {
    expect(searchVendors(vendors, names, "flor").map((h) => h.id)).toEqual(["fpl"]);
    expect(searchVendors(vendors, names, "roof").map((h) => h.id)).toEqual(["acme"]);
    expect(searchVendors(vendors, names, "water")).toEqual([]);
  });

  it("does not match an ended name, or one shared word of another name", () => {
    expect(searchVendors(vendors, names, "FPL DIRECT")).toEqual([]);
    expect(searchVendors(vendors, names, "thumb lawn").map((h) => h.id)).toEqual(["green"]);
  });

  it("an empty search lists the directory A to Z", () => {
    expect(searchVendors(vendors, names, "").map((h) => h.id)).toEqual(["acme", "fpl", "green"]);
  });
});

describe("nearMatches", () => {
  it("offers Acme Roofing LLC for Acme Roofing before adding it as a second vendor", () => {
    expect(nearMatches(vendors, names, "Acme Roofing").map((h) => h.id)).toEqual(["acme"]);
    expect(nearMatches(vendors, names, "Acme Rofing").map((h) => h.id)).toEqual(["acme"]);
  });
  it("offers nothing for a name like no vendor", () => {
    expect(nearMatches(vendors, names, "Zebra Plumbing")).toEqual([]);
    expect(nearMatches(vendors, names, "ab")).toEqual([]);
  });
});

describe("tidyGroups", () => {
  it("one row per distinct typed name, with its count and total; directory vendors and drafts are left", () => {
    const rows = [
      { id: "1", vendor: "FPL", amount: "100.50", status: "paid" },
      { id: "2", vendor: "fpl ", amount: 25, status: "approved" },
      { id: "2b", vendor: "FPL", amount: 25, status: "approved" },
      { id: "3", vendor: "Acme", amount: 900, status: "paid" },
      { id: "4", vendor: "Acme", amount: 5, status: "draft" },
      { id: "5", vendor: "Done Co", vendor_ref: "v1", amount: 5, status: "paid" },
      { id: "6", vendor: "  ", amount: 5, status: "paid" },
    ];
    expect(tidyGroups(rows).map(({ expenseIds: _e, ...g }) => g)).toEqual([
      { name: "Acme", key: "acme", count: 1, total: 900 },
      { name: "FPL", key: "fpl", count: 3, total: 150.5 },
    ]);
  });
});

describe("merge", () => {
  it("refuses the same vendor, a missing one, and a vendor of another community", () => {
    const a = { id: "a", organization: "o1" };
    expect(mergeRefusal(a, { id: "b", organization: "o1" }, "o1")).toBeNull();
    expect(mergeRefusal(a, a, "o1")?.reason).toBe("same");
    expect(mergeRefusal(a, null, "o1")?.reason).toBe("missing");
    expect(mergeRefusal(a, { id: "b", organization: "o2" }, "o1")?.reason).toBe("other_community");
  });

  it("names every relation to hoa_vendors in the layout, so none is left behind", () => {
    const m2o = (layout as { m2o: Record<string, string> }).m2o;
    const pointing = Object.entries(m2o).filter(([, to]) => to === "hoa_vendors").map(([k]) => k).sort();
    const named = VENDOR_RELATIONS.map((r) => `${r.collection}.${r.field}`).sort();
    expect(named).toEqual(pointing);
  });
});
