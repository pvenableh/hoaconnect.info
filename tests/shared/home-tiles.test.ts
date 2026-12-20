import { describe, expect, it } from "vitest";
import {
  ROLE_TILES,
  TILE_CAP,
  TILE_CATALOG,
  cleanTiles,
  defaultTiles,
  mergeLayout,
  tilesFor,
} from "../../core/shared/home/tiles";
import { HOME_ROLE_ORDER } from "../../core/shared/home/roles";

describe("catalog", () => {
  it("every role's catalog and defaults name real tiles; defaults are in the catalog", () => {
    for (const r of HOME_ROLE_ORDER) {
      for (const k of ROLE_TILES[r].catalog) expect(TILE_CATALOG[k]).toBeDefined();
      for (const k of ROLE_TILES[r].defaults) expect(ROLE_TILES[r].catalog).toContain(k);
    }
  });

  it("matches the plan's sizes and the admin's defaults", () => {
    expect(ROLE_TILES.admin.catalog).toHaveLength(16);
    expect(ROLE_TILES.admin.defaults).toEqual(["past-due", "open-requests", "members"]);
    expect(ROLE_TILES.manager.catalog).toHaveLength(6);
    expect(ROLE_TILES.board.catalog).toHaveLength(10);
    expect(ROLE_TILES.team.catalog).toHaveLength(4);
    expect(ROLE_TILES.owner.catalog).toHaveLength(8);
    expect(ROLE_TILES.tenant.catalog).toHaveLength(5);
  });
});

describe("defaultTiles", () => {
  it("one hat: its own defaults", () => {
    expect(defaultTiles(["admin"])).toEqual(["past-due", "open-requests", "members"]);
    expect(defaultTiles(["tenant"])).toEqual(["my-requests", "next-in-building"]);
  });

  it("several hats: round-robin in role order, up to 4", () => {
    expect(defaultTiles(["owner", "board"])).toEqual(["past-due", "balance", "collected", "my-requests"]);
    expect(defaultTiles(["admin", "board", "team", "owner"])).toHaveLength(4);
  });

  it("skips defaults that are not allowed", () => {
    expect(defaultTiles(["owner"], new Set(["my-requests"]))).toEqual(["my-requests"]);
  });
});

describe("tilesFor", () => {
  it("an admin sees locked rows with what unlocks them; they are not allowed", () => {
    const offer = tilesFor(["admin"], { modules: { payments: false }, features: { forms: false, ai: false } });
    const locked = offer.catalog.filter((c) => c.locked).map((c) => c.def.key);
    expect(locked).toEqual(["forms-outstanding", "ai-briefing", "payments"]);
    expect(offer.allowed.has("payments")).toBe(false);
    expect(offer.catalog.find((c) => c.def.key === "payments")!.def.unlock!.action).toBe("Turn on payments");
  });

  it("residents and the board never see a locked row", () => {
    const board = tilesFor(["board", "owner"], { modules: { funds: false }, features: { forms: false } });
    expect(board.catalog.some((c) => c.locked)).toBe(false);
    expect(board.allowed.has("budget-used")).toBe(false);
    expect(board.allowed.has("signatures")).toBe(false);
    const tenant = tilesFor(["tenant"], { features: { forms: false, ai: false } });
    expect(tenant.catalog.some((c) => c.locked)).toBe(false);
  });

  it("the multi-hat catalog is the union, deduped", () => {
    const offer = tilesFor(["board", "owner"]);
    const keys = offer.catalog.map((c) => c.def.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.filter((k) => k === "next-meeting")).toHaveLength(1);
    expect(keys).toContain("balance");
    expect(keys).toContain("contracts-ending");
  });
});

describe("mergeLayout", () => {
  const offer = tilesFor(["board", "owner"]);

  it("nothing saved: the defaults", () => {
    expect(mergeLayout(null, offer, ["board", "owner"])).toEqual(offer.defaults);
  });

  it("keeps the saved order", () => {
    expect(mergeLayout({ tiles: ["balance", "past-due"], roles: ["board", "owner"] }, offer, ["board", "owner"])).toEqual(["balance", "past-due"]);
  });

  it("hides keys not allowed today without dropping the rest", () => {
    const off = tilesFor(["board"], { modules: { funds: false } });
    expect(mergeLayout({ tiles: ["budget-used", "past-due", "retired-tile"], roles: ["board"] }, off, ["board"])).toEqual(["past-due"]);
  });

  it("never adds a new catalog tile on its own", () => {
    const out = mergeLayout({ tiles: ["past-due"], roles: ["board", "owner"] }, offer, ["board", "owner"]);
    expect(out).toEqual(["past-due"]);
  });

  it("a new hat appends that hat's first default, under the cap", () => {
    expect(mergeLayout({ tiles: ["past-due"], roles: ["board"] }, offer, ["board", "owner"])).toEqual(["past-due", "balance"]);
    const full = { tiles: ["past-due", "collected", "contracts-ending", "members", "next-meeting", "signatures"], roles: ["board" as const] };
    expect(mergeLayout(full, offer, ["board", "owner"])).toHaveLength(TILE_CAP);
    expect(mergeLayout(full, offer, ["board", "owner"])).not.toContain("balance");
  });

  it("truncates to six on read", () => {
    const admin = tilesFor(["admin"]);
    const many = ROLE_TILES.admin.catalog.slice(0, 9) as string[];
    expect(mergeLayout({ tiles: many, roles: ["admin"] }, admin, ["admin"])).toHaveLength(TILE_CAP);
  });
});

describe("cleanTiles", () => {
  it("known keys, once each, at most six, allowed only", () => {
    expect(cleanTiles(["balance", "balance", "nope", 3, "my-requests"])).toEqual(["balance", "my-requests"]);
    expect(cleanTiles(ROLE_TILES.admin.catalog)).toHaveLength(TILE_CAP);
    expect(cleanTiles(["balance", "past-due"], new Set(["balance"] as const))).toEqual(["balance"]);
  });
});
