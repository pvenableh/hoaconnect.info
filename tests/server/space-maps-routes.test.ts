/**
 * Maps (docs/spec-spaces.md, "Maps"; Decided 1, 2): a member opens only the
 * maps holding one of their spaces, sees their own spaces in full and every
 * other placed space as a blank shape (no id, label, status or unit, and in
 * placement order); runners see and edit everything: create, rename, resize
 * (never under a placed cell), change kind (never with spaces placed),
 * delete (spaces stay, on no map), and every pin at once.
 * Against the in-memory community (__fixtures__/spaces-db.ts).
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NEIGHBOUR_SECRETS, ORG, WHO, FILE, ev, spacesDb, stringsIn, stubSpaceGlobals, type SpaceState } from "./__fixtures__/spaces-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/spaces-db")).sdkMock());

type Handler = (e: any) => Promise<any>;
const state: SpaceState = { who: WHO.admin, db: spacesDb(), storage: {}, requests: [] };
const h: Record<string, Handler> = {};

beforeAll(async () => {
  stubSpaceGlobals(state);
  h.list = (await import("#core/server/api/org/spaces/maps/index.get")).default as Handler;
  h.get = (await import("#core/server/api/org/spaces/maps/[id].get")).default as Handler;
  h.create = (await import("#core/server/api/org/spaces/maps/index.post")).default as Handler;
  h.patch = (await import("#core/server/api/org/spaces/maps/[id].patch")).default as Handler;
  h.remove = (await import("#core/server/api/org/spaces/maps/[id].delete")).default as Handler;
  h.pins = (await import("#core/server/api/org/spaces/maps/[id]/pins.put")).default as Handler;
});

beforeEach(() => {
  state.db = spacesDb();
  state.who = WHO.admin;
  state.requests = [];
  state.storage = {};
});

const list = () => h.list!(ev({ query: { orgId: ORG } }));
const one = (id: string) => h.get!(ev({ params: { id }, query: { orgId: ORG } }));
const create = (body: Record<string, unknown>) => h.create!(ev({ body: { orgId: ORG, ...body } }));
const patch = (id: string, body: Record<string, unknown>) => h.patch!(ev({ params: { id }, body: { orgId: ORG, ...body } }));
const remove = (id: string) => h.remove!(ev({ params: { id }, query: { orgId: ORG } }));
const pins = (id: string, placements: unknown) => h.pins!(ev({ params: { id }, body: { orgId: ORG, placements } }));
const space = (id: string) => state.db.hoa_spaces!.find((s) => s.id === id);

function expectNothingOfOthers(answer: unknown) {
  const leaked = stringsIn(answer).filter((s) => NEIGHBOUR_SECRETS.some((secret) => s === secret || (secret.length > 3 && s.includes(secret))));
  expect(leaked).toEqual([]);
}

describe("a member's maps", () => {
  it("only the map holding their space; their pin in full, every other placed space a bare shape", async () => {
    state.who = WHO.owner;
    const { maps, canRun } = await list();
    expect(canRun).toBe(false);
    expect(maps.map((m: any) => m.id)).toEqual(["map-plan"]);
    const [plan] = maps;
    expect(plan).toMatchObject({ title: "Garage P1", kind: "floor_plan", image: FILE.plan, width: 2400, height: 1200 });
    expect(plan.spaces[0]).toMatchObject({ kind: "own", id: "s-p1", label: "P-1", member_note: "Left gate", placement: { kind: "pin", x: 0.1, y: 0.2 } });
    // P-2, P-3 (the neighbour's) and P-9 (free) are drawn; P-10 (not placed) is not.
    expect(plan.spaces.slice(1)).toEqual([
      { kind: "shape", placement: { kind: "pin", x: 0.3, y: 0.2 } },
      { kind: "shape", placement: { kind: "pin", x: 0.5, y: 0.2 } },
      { kind: "shape", placement: { kind: "pin", x: 0.7, y: 0.8 } },
    ]);
    expectNothingOfOthers(maps);
  });

  it("shapes come in placement order, not label order", async () => {
    state.db.hoa_spaces!.find((s) => s.id === "s-p2")!.pin_y = "0.9";
    state.who = WHO.owner;
    const [plan] = (await list()).maps;
    expect(plan.spaces.slice(1).map((s: any) => s.placement.y)).toEqual([0.2, 0.8, 0.9]);
  });

  it("a unit with several spaces sees both maps they sit on; the grid's free locker is a bare cell", async () => {
    state.who = WHO.tenant;
    const { maps } = await list();
    expect(maps.map((m: any) => m.id)).toEqual(["map-plan", "map-grid"]);
    const grid = maps[1];
    expect(grid.spaces).toEqual([
      expect.objectContaining({ kind: "own", id: "s-l1", label: "L-1", placement: { kind: "cell", row: 1, column: 1 } }),
      { kind: "shape", placement: { kind: "cell", row: 1, column: 2 } },
    ]);
    expect(maps[0].spaces.filter((s: any) => s.kind === "own").map((s: any) => s.label)).toEqual(["P-2", "P-3"]);
  });

  it("another map answers as no map; a past tenant and a member with no unit see none", async () => {
    state.who = WHO.owner;
    const errors = [];
    for (const id of ["map-grid", "map-side", "map-foreign", "no-such-map"]) {
      const e = await one(id).catch((x) => x);
      errors.push(JSON.stringify({ s: e.statusCode, m: e.message, d: e.data }));
    }
    expect(new Set(errors).size).toBe(1);
    expect(JSON.parse(errors[0]!)).toMatchObject({ s: 404 });
    await expect(one("map-plan")).resolves.toMatchObject({ map: { id: "map-plan" } });
    for (const who of [WHO.pastTenant, WHO.plain]) {
      state.who = who;
      expect((await list()).maps).toEqual([]);
    }
    state.who = WHO.pending;
    await expect(list()).rejects.toMatchObject({ statusCode: 403 });
  });

  it("a member on a map alone with their own space sees no shapes", async () => {
    state.who = WHO.side;
    const { maps } = await list();
    expect(maps.map((m: any) => [m.id, m.spaces.length])).toEqual([["map-side", 1]]);
  });
});

describe("a runner's maps", () => {
  it("every map with every space on it, in full", async () => {
    const { maps, canRun } = await list();
    expect(canRun).toBe(true);
    expect(maps.map((m: any) => m.id)).toEqual(["map-plan", "map-grid", "map-side"]);
    expect(maps[0].spaces.map((s: any) => [s.kind, s.label])).toEqual([
      ["full", "P-1"], ["full", "P-2"], ["full", "P-3"], ["full", "P-9"], ["full", "P-10"],
    ]);
    await expect(one("map-foreign")).rejects.toMatchObject({ statusCode: 404 });
  });

  it("creates a floor plan or a grid; a grid needs its size", async () => {
    await expect(create({ title: "Bikes", kind: "grid", gridRows: 3, gridColumns: 5 })).resolves.toMatchObject({ map: { kind: "grid", grid_rows: 3, grid_columns: 5, sort: 4, spaces: [] } });
    await expect(create({ title: "Lot B", kind: "floor_plan" })).resolves.toMatchObject({ map: { kind: "floor_plan", image: null, grid_rows: null } });
    await expect(create({ title: "Bad", kind: "grid", gridRows: 41, gridColumns: 2 })).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_grid" } });
    await expect(create({ title: "", kind: "grid" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(create({ title: "Bad", kind: "map" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_kind" } });
    state.who = WHO.owner;
    await expect(create({ title: "Mine", kind: "floor_plan" })).rejects.toMatchObject({ statusCode: 403 });
  });

  it("renames and resizes; never under a placed cell, never a new kind while spaces are placed", async () => {
    await expect(patch("map-grid", { title: "Locker wall" })).resolves.toMatchObject({ map: { title: "Locker wall" } });
    await expect(patch("map-grid", { gridRows: 1, gridColumns: 2 })).resolves.toMatchObject({ map: { grid_rows: 1, grid_columns: 2 } });
    const e = await patch("map-grid", { gridColumns: 1 }).catch((x) => x);
    expect(e).toMatchObject({ statusCode: 409, data: { reason: "cells_outside", labels: ["L-2"] } });
    await expect(patch("map-grid", { kind: "floor_plan" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "placed" } });
    await expect(patch("map-foreign", { title: "x" })).rejects.toMatchObject({ statusCode: 404 });
  });

  it("deleting a map keeps its spaces, on no map, places cleared, and gives the image's bytes back", async () => {
    const answer = await remove("map-plan");
    expect(answer).toEqual({ deleted: "map-plan", spacesMoved: 5 });
    expect(space("s-p1")).toMatchObject({ map: null, pin_x: null, pin_y: null, status: "assigned", current_unit: "u101" });
    expect(state.db.hoa_space_maps!.some((m) => m.id === "map-plan")).toBe(false);
    expect(state.db.directus_files!.some((f) => f.id === FILE.plan)).toBe(false);
    expect(state.storage[ORG]).toBe(-5000);
  });
});

describe("PUT /maps/:id/pins", () => {
  it("saves every place at once, in one write; a space left out stays on the map unplaced", async () => {
    state.requests = [];
    const answer = await pins("map-plan", [
      { spaceId: "s-p1", placement: { kind: "pin", x: 0.15, y: 0.25 } },
      { spaceId: "s-p2", placement: { kind: "pin", x: 0.3, y: 0.2 } },
      { spaceId: "s-p10", placement: { kind: "pin", x: 0.9, y: 0.9 } },
      { spaceId: "s-bike", placement: { kind: "pin", x: 0.5, y: 0.5 } },
    ]);
    expect(state.requests).toEqual(["batch+context", "updateBatch:hoa_spaces"]);
    expect(answer.changed).toBe(5); // P-1, P-10, Bike 1 placed; P-3 and P-9 unplaced; P-2 unchanged
    expect(space("s-p1")).toMatchObject({ pin_x: 0.15, pin_y: 0.25 });
    expect(space("s-bike")).toMatchObject({ map: "map-plan", pin_x: 0.5 });
    expect(space("s-p3")).toMatchObject({ map: "map-plan", pin_x: null, pin_y: null });
    expect(answer.map.spaces.map((s: any) => s.label)).toContain("Bike 1");
  });

  it("validated together: a shared cell, a wrong kind, a foreign space or a space twice refuses all", async () => {
    const before = JSON.stringify(state.db.hoa_spaces);
    await expect(pins("map-grid", [
      { spaceId: "s-l1", placement: { kind: "cell", row: 2, column: 2 } },
      { spaceId: "s-l2", placement: { kind: "cell", row: 2, column: 2 } },
    ])).rejects.toMatchObject({ statusCode: 409, data: { reason: "clash", labels: ["L-1", "L-2"] } });
    await expect(pins("map-grid", [{ spaceId: "s-l1", placement: { kind: "pin", x: 0.1, y: 0.1 } }])).rejects.toMatchObject({ statusCode: 400, data: { reason: "wrong_kind" } });
    await expect(pins("map-grid", [{ spaceId: "s-l1", placement: { kind: "cell", row: 3, column: 1 } }])).rejects.toMatchObject({ statusCode: 400, data: { reason: "out_of_grid" } });
    await expect(pins("map-grid", [{ spaceId: "s-foreign", placement: { kind: "cell", row: 2, column: 1 } }])).rejects.toMatchObject({ statusCode: 400, data: { reason: "unknown_space" } });
    await expect(pins("map-grid", [
      { spaceId: "s-l1", placement: { kind: "cell", row: 2, column: 1 } },
      { spaceId: "s-l1", placement: { kind: "cell", row: 2, column: 2 } },
    ])).rejects.toMatchObject({ statusCode: 400, data: { reason: "listed_twice" } });
    await expect(pins("map-grid", "nope")).rejects.toMatchObject({ statusCode: 400 });
    expect(JSON.stringify(state.db.hoa_spaces)).toBe(before);
  });

  it("swapping two cells in one save is fine", async () => {
    await pins("map-grid", [
      { spaceId: "s-l1", placement: { kind: "cell", row: 1, column: 2 } },
      { spaceId: "s-l2", placement: { kind: "cell", row: 1, column: 1 } },
    ]);
    expect([space("s-l1")!.grid_column, space("s-l2")!.grid_column]).toEqual([2, 1]);
  });

  it("for whoever runs spaces only", async () => {
    state.who = WHO.neighbour;
    await expect(pins("map-plan", [])).rejects.toMatchObject({ statusCode: 403 });
  });
});
