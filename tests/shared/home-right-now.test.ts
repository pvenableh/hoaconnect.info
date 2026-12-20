import { describe, expect, it } from "vitest";
import { hatsFor, rankRows, rightNowKeys, rightNowSummary, rightNowTone, showsLens, tileFits, RIGHT_NOW_CAP } from "#core/shared/home/right-now";
import { ALL_TILE_KEYS, TILE_CATALOG } from "#core/shared/home/tiles";

describe("Show (the lens)", () => {
  it("shows only for hats on both sides", () => {
    expect(showsLens(["admin", "board", "owner"])).toBe(true);
    expect(showsLens(["admin", "board"])).toBe(false);
    expect(showsLens(["owner"])).toBe(false);
    expect(showsLens(["team", "tenant"])).toBe(true);
  });
  it("keeps one side's hats, or every hat when it does not show", () => {
    expect(hatsFor(["admin", "board", "owner"], "building")).toEqual(["admin", "board"]);
    expect(hatsFor(["admin", "board", "owner"], "home")).toEqual(["owner"]);
    expect(hatsFor(["admin", "board", "owner"], "all")).toEqual(["admin", "board", "owner"]);
    expect(hatsFor(["owner"], "building")).toEqual(["owner"]);
  });
  it("every tile has a side and a next step; both-side tiles fit either lens", () => {
    for (const k of ALL_TILE_KEYS) {
      expect(["building", "home", "both"]).toContain(TILE_CATALOG[k].side);
      expect(TILE_CATALOG[k].action.length).toBeGreaterThan(0);
    }
    expect(tileFits("next-meeting", "home")).toBe(true);
    expect(tileFits("past-due", "home")).toBe(false);
    expect(tileFits("balance", "building")).toBe(false);
  });
});

describe("Right now", () => {
  it("dedupes rows across hats, the widest hat's first, and drops what is not allowed", () => {
    // my-votes folds into votes-open: one row for one fact.
    expect(rightNowKeys(["board", "owner"])).toEqual(["past-due", "votes-open", "funds", "contracts-ending", "next-meeting", "balance", "my-notices", "my-requests"]);
    expect(rightNowKeys(["owner"])).toContain("my-votes");
    expect(rightNowKeys(["tenant"], (k) => k !== "next-in-building")).toEqual(["my-notices", "my-requests"]);
  });
  it("ranks urgent, attention, info, then calm; calm rows have no button", () => {
    const rows = rankRows([
      { key: "next-meeting", say: "Board meeting" },
      { key: "open-requests", say: "No requests", calm: true },
      { key: "contracts-ending", say: "1 contract ends", tone: "warn" },
      { key: "past-due", say: "3 past due", tone: "bad" },
    ]);
    expect(rows.map((r) => r.level)).toEqual(["urgent", "attention", "info", "calm"]);
    expect(rows[0]!.action).toEqual({ label: "Follow up", route: "/admin/receivables" });
    expect(rows[3]!.action).toBeNull();
    expect(rightNowSummary(rows)).toBe("3 things for you");
    expect(rightNowSummary(rows.slice(2))).toBe("1 thing for you");
    expect(rightNowSummary(rows.slice(3))).toBe("All clear");
    expect(rightNowTone(rows)).toBe("warn");
    expect(rightNowTone(rows.slice(2))).toBe("plain");
    expect(rightNowTone(rows.slice(3))).toBe("clear");
  });
  it("a read's own next step wins over the tile's", () => {
    const [row] = rankRows([{ key: "balance", tone: "bad", say: "You owe $50 now", action: { label: "Pay now", route: "/payments" } }]);
    expect(row!.action).toEqual({ label: "Pay now", route: "/payments" });
  });
  it("caps the rows that ask for something and keeps every calm row", () => {
    const facts = ALL_TILE_KEYS.slice(0, 12).map((key, i) => ({ key, say: key, calm: i >= 9 }));
    const rows = rankRows(facts);
    expect(rows.filter((r) => r.level !== "calm")).toHaveLength(RIGHT_NOW_CAP);
    expect(rows.filter((r) => r.level === "calm")).toHaveLength(3);
  });
});
