/**
 * The spaces routes (docs/spec-spaces.md, "Routes"): 401/403/404; a member
 * reads only the spaces of units they currently occupy, and NO member answer
 * (list, detail, errors, counts) says anything of another unit's spaces;
 * runners read everything, with filters and history; create, bulk, edit,
 * delete vs out of service; the types, seeded once.
 * Against the in-memory community (__fixtures__/spaces-db.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NEIGHBOUR_SECRETS, ORG, OTHER, WHO, ev, spacesDb, stringsIn, stubSpaceGlobals, type SpaceState } from "./__fixtures__/spaces-db";
import { DEFAULT_SPACE_TYPES } from "#core/shared/spaces/types";
import { typeSeedName } from "#core/shared/spaces/records";
import { spaceTypeSeedId } from "#core/server/utils/space-ids";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/spaces-db")).sdkMock());

type Handler = (e: any) => Promise<any>;
const state: SpaceState = { who: WHO.admin, db: spacesDb(), storage: {}, requests: [] };
let fixture: ReturnType<typeof stubSpaceGlobals>;
const h: Record<string, Handler> = {};

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T15:00:00.000Z"));
  fixture = stubSpaceGlobals(state);
  h.list = (await import("#core/server/api/org/spaces/index.get")).default as Handler;
  h.get = (await import("#core/server/api/org/spaces/[id].get")).default as Handler;
  h.create = (await import("#core/server/api/org/spaces/index.post")).default as Handler;
  h.patch = (await import("#core/server/api/org/spaces/[id].patch")).default as Handler;
  h.remove = (await import("#core/server/api/org/spaces/[id].delete")).default as Handler;
  h.bulk = (await import("#core/server/api/org/spaces/bulk.post")).default as Handler;
  h.types = (await import("#core/server/api/org/spaces/types/index.get")).default as Handler;
  h.addType = (await import("#core/server/api/org/spaces/types/index.post")).default as Handler;
  h.patchType = (await import("#core/server/api/org/spaces/types/[id].patch")).default as Handler;
  h.orderTypes = (await import("#core/server/api/org/spaces/types/order.put")).default as Handler;
  h.removeType = (await import("#core/server/api/org/spaces/types/[id].delete")).default as Handler;
});

afterAll(() => vi.useRealTimers());

beforeEach(() => {
  state.db = spacesDb();
  state.who = WHO.admin;
  state.requests = [];
  state.notices = [];
  fixture.resetRateLimit();
});

const q = (extra: Record<string, unknown> = {}) => ({ orgId: ORG, ...extra });
const list = (query: Record<string, unknown> = {}) => h.list!(ev({ query: q(query) }));
const one = (id: string) => h.get!(ev({ params: { id }, query: q() }));
const create = (body: Record<string, unknown>) => h.create!(ev({ body: q(body) }));
const patch = (id: string, body: Record<string, unknown>) => h.patch!(ev({ params: { id }, body: q(body) }));
const remove = (id: string) => h.remove!(ev({ params: { id }, query: q() }));
const bulk = (body: Record<string, unknown>) => h.bulk!(ev({ body: q(body) }));
const space = (id: string) => state.db.hoa_spaces!.find((s) => s.id === id);

/** No string in a member's answer names another unit's space, unit or status. */
function expectNothingOfOthers(answer: unknown, ownStrings: string[] = []) {
  const leaked = stringsIn(answer).filter((s) => !ownStrings.includes(s) && NEIGHBOUR_SECRETS.some((secret) => s === secret || (secret.length > 3 && s.includes(secret))));
  expect(leaked).toEqual([]);
}

describe("who may read", () => {
  it("401 without a session", async () => {
    state.who = WHO.nobody;
    await expect(list()).rejects.toMatchObject({ statusCode: 401 });
  });

  it("403 for an outsider, a pending member and a missing community", async () => {
    for (const who of [WHO.outsider, WHO.pending]) {
      state.who = who;
      await expect(list()).rejects.toMatchObject({ statusCode: 403 });
      await expect(one("s-p1")).rejects.toMatchObject({ statusCode: 403 });
    }
    state.who = WHO.owner;
    await expect(h.list!(ev({ query: { slug: "nowhere" } }))).rejects.toMatchObject({ statusCode: 400 });
  });

  it("the community by slug, and another community's space is a 404 even to a runner", async () => {
    const bySlug = await h.list!(ev({ query: { slug: "oak" } }));
    expect(bySlug.spaces).toHaveLength(9);
    await expect(one("s-foreign")).rejects.toMatchObject({ statusCode: 404 });
    await expect(patch("s-foreign", { label: "X" })).rejects.toMatchObject({ statusCode: 404 });
    await expect(remove("s-foreign")).rejects.toMatchObject({ statusCode: 404 });
  });

  it("writes are for whoever runs spaces", async () => {
    for (const who of [WHO.owner, WHO.tenant, WHO.plain]) {
      state.who = who;
      await expect(create({ label: "New" })).rejects.toMatchObject({ statusCode: 403 });
      await expect(patch("s-p1", { memberNote: "x" })).rejects.toMatchObject({ statusCode: 403 });
      await expect(remove("s-p10")).rejects.toMatchObject({ statusCode: 403 });
      await expect(bulk({ pattern: "Q-1 … Q-3" })).rejects.toMatchObject({ statusCode: 403 });
    }
    for (const who of [WHO.admin, WHO.board, WHO.helper]) {
      state.who = who;
      await expect(patch("s-p10", { memberNote: `by ${who.userId}` })).resolves.toBeTruthy();
    }
  });
});

describe("a member's spaces", () => {
  it("an owner of one unit gets that unit's space and nothing else, not even a count", async () => {
    state.who = WHO.owner;
    const answer = await list({ status: "assigned", map: "map-plan", unit: "u102", q: "P" });
    expect(answer.canRun).toBe(false);
    expect(answer.spaces).toEqual([
      {
        kind: "own",
        id: "s-p1",
        label: "P-1",
        type: { id: "t-park", label: "Parking space", icon: "square-parking" },
        map: { id: "map-plan", title: "Garage P1" },
        placement: { kind: "pin", x: 0.1, y: 0.2 },
        unit: { id: "u101", unit_number: "101" },
        starts_on: "2026-01-15",
        member_note: "Left gate",
        // Their Honda; never 102's Saab, whose stale link still names P-1.
        vehicles: [{ id: "v-o1", make: "Honda", model: "Fit", color: "Black", year: "2019", license_plate: "OWN-101", image: null, image_tone: null }],
      },
    ]);
    expect(answer).not.toHaveProperty("query");
    expectNothingOfOthers(answer);
    expect(JSON.stringify(answer)).not.toContain("EV charger");
  });

  it("the neighbour unit's owner and current tenant see its three spaces; a past tenant and a member with no unit see none", async () => {
    for (const who of [WHO.neighbour, WHO.tenant]) {
      state.who = who;
      const answer = await list();
      expect(answer.spaces.map((s: any) => s.label)).toEqual(["L-1", "P-2", "P-3"]);
      expect(answer.spaces.every((s: any) => s.kind === "own" && !("notes" in s) && !("status" in s))).toBe(true);
    }
    for (const who of [WHO.pastTenant, WHO.plain]) {
      state.who = who;
      expect((await list()).spaces).toEqual([]);
    }
  });

  it("one space: their own without notes, status or history; another unit's answers exactly as no space at all", async () => {
    state.who = WHO.owner;
    const own = await one("s-p1");
    expect(own.space).toMatchObject({ kind: "own", id: "s-p1", label: "P-1", starts_on: "2026-01-15" });
    expect(own).not.toHaveProperty("history");
    expectNothingOfOthers(own);

    const errors: any[] = [];
    for (const id of ["s-p2", "s-l1", "s-p9", "s-bike", "no-such-space", "s-foreign"]) {
      const e = await one(id).catch((x) => x);
      errors.push({ statusCode: e.statusCode, message: e.message, data: e.data });
    }
    expect(new Set(errors.map((e) => JSON.stringify(e))).size).toBe(1);
    expect(errors[0]).toMatchObject({ statusCode: 404 });
    expectNothingOfOthers(errors);
  });

  it("vehicles on their spaces are their unit's only: not archived ones, not another unit's stale link", async () => {
    state.who = WHO.tenant;
    const answer = await list();
    const byLabel = Object.fromEntries(answer.spaces.map((s: any) => [s.label, s.vehicles.map((v: any) => v.license_plate)]));
    expect(byLabel).toEqual({ "L-1": [], "P-2": ["NBR-102"], "P-3": [] });

    state.who = WHO.owner;
    const own = await one("s-p1");
    expect(own.space.vehicles.map((v: any) => v.id)).toEqual(["v-o1"]);
    expect(own).not.toHaveProperty("vehicles");
    expectNothingOfOthers(own);

    state.who = WHO.side;
    const side = await list();
    expect(side.spaces).toEqual([expect.objectContaining({ label: "P-20", vehicles: [] })]);
    expectNothingOfOthers(side, ["s-p20", "P-20"]);
    expect(JSON.stringify(side)).not.toMatch(/OWN-101|Honda/);
  });

  it("an ended tenancy sees nothing of the unit's spaces", async () => {
    state.who = WHO.pastTenant;
    await expect(one("s-p2")).rejects.toMatchObject({ statusCode: 404 });
  });

  it("the list is one request", async () => {
    state.who = WHO.owner;
    await list();
    expect(state.requests).toEqual(["batch+context"]);
  });
});

describe("a runner's spaces", () => {
  it("every space, sorted as people read labels, with the unit number and the current start", async () => {
    const { spaces, canRun } = await list();
    expect(canRun).toBe(true);
    expect(spaces.map((s: any) => s.label)).toEqual(["Bike 1", "L-1", "L-2", "P-1", "P-2", "P-3", "P-9", "P-10", "P-20"]);
    expect(spaces.find((s: any) => s.id === "s-p2")).toMatchObject({
      kind: "full", status: "assigned", unit: { id: "u102", unit_number: "102" }, starts_on: "2025-06-01", notes: "Low clearance",
    });
    expect(spaces.find((s: any) => s.id === "s-bike")).toMatchObject({ status: "out_of_service", type: { id: "t-old", label: "Carport" }, map: null, unit: null, starts_on: null });
  });

  it("mine=1: only their own unit's spaces, as a member reads them", async () => {
    state.who = WHO.owner;
    const asMember = await list();
    expect(asMember.spaces.length).toBeGreaterThan(0);

    const link = state.db.hoa_member_units!.find((l) => l.unit_id === "u101")!;
    const boardMember = state.db.hoa_members!.find((m) => m.user === WHO.board.userId)!;
    state.db.hoa_member_units!.push({ ...link, id: "l-board", member_id: boardMember.id });
    state.who = WHO.board;
    expect((await list()).spaces).toHaveLength(9);
    expect(await list({ mine: "1" })).toEqual(asMember);

    state.who = WHO.admin;
    expect((await list({ mine: "1" })).spaces).toEqual([]);
  });

  it("a vehicle count per space: the holding unit's live vehicles only", async () => {
    const { spaces } = await list();
    const counts = Object.fromEntries(spaces.map((s: any) => [s.label, s.vehicle_count]));
    expect(counts).toMatchObject({ "P-1": 1, "P-2": 1, "P-3": 0, "P-9": 0, "P-20": 0, "L-1": 0 });
  });

  it("one space's vehicles, for a runner", async () => {
    const { vehicles } = await one("s-p1");
    expect(vehicles).toEqual([{ id: "v-o1", make: "Honda", model: "Fit", color: "Black", year: "2019", license_plate: "OWN-101", image: null, image_tone: null }]);
    expect((await one("s-p9")).vehicles).toEqual([]);
  });

  it("filters: type, map, status, unit and q (label or unit number)", async () => {
    const labels = async (query: Record<string, unknown>) => (await list(query)).spaces.map((s: any) => s.label);
    expect(await labels({ type: "t-store" })).toEqual(["L-1", "L-2"]);
    expect(await labels({ map: "map-grid" })).toEqual(["L-1", "L-2"]);
    expect(await labels({ map: "none" })).toEqual(["Bike 1"]);
    expect(await labels({ status: "available" })).toEqual(["L-2", "P-9", "P-10"]);
    expect(await labels({ unit: "u102" })).toEqual(["L-1", "P-2", "P-3"]);
    expect(await labels({ q: "p-2" })).toEqual(["P-2", "P-20"]);
    expect(await labels({ q: "103" })).toEqual(["P-20"]);
    await expect(list({ status: "taken" })).rejects.toMatchObject({ statusCode: 400 });
  });

  it("one space with its whole history, newest first", async () => {
    const { space: s, history } = await one("s-bike");
    expect(s).toMatchObject({ id: "s-bike", status: "out_of_service" });
    expect(history).toEqual([
      expect.objectContaining({ id: "a-bike", unit: "u102", unit_number: "102", starts_on: "2024-01-01", ends_on: "2024-12-31", note: "Old rack", assigned_by: "Al Admin", ended_by: "Bea Board" }),
    ]);
  });
});

describe("create, edit, delete", () => {
  it("creates an available space at the end, with its place checked", async () => {
    state.who = WHO.helper;
    const { space: s } = await create({ label: "  P-30 ", typeId: "t-park", mapId: "map-plan", placement: { kind: "pin", x: 0.9, y: 0.1 }, notes: "Near the ramp", memberNote: "Use the ramp" });
    expect(s).toMatchObject({ label: "P-30", status: "available", type: { id: "t-park", label: "Parking space" }, map: { id: "map-plan", title: "Garage P1" }, placement: { kind: "pin", x: 0.9, y: 0.1 }, notes: "Near the ramp", member_note: "Use the ramp" });
    expect(space(s.id)).toMatchObject({ organization: ORG, sort: 10, pin_x: 0.9, grid_row: null });
  });

  it("refuses a duplicate label (case and spacing ignored), a bad type, a foreign map, a wrong place and a taken cell", async () => {
    await expect(create({ label: "p-1" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "duplicate" } });
    await expect(create({ label: "X", typeId: "t-old" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_type" } });
    await expect(create({ label: "X", typeId: "t-foreign" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_type" } });
    await expect(create({ label: "X", mapId: "map-foreign" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_map" } });
    await expect(create({ label: "X", mapId: "map-grid", placement: { kind: "pin", x: 0.1, y: 0.1 } })).rejects.toMatchObject({ statusCode: 400, data: { reason: "wrong_kind" } });
    await expect(create({ label: "X", mapId: "map-grid", placement: { kind: "cell", row: 3, column: 1 } })).rejects.toMatchObject({ statusCode: 400, data: { reason: "out_of_grid" } });
    await expect(create({ label: "X", mapId: "map-grid", placement: { kind: "cell", row: 1, column: 1 } })).rejects.toMatchObject({ statusCode: 409, data: { reason: "clash" } });
    await expect(create({ label: "X", placement: { kind: "pin", x: 0.1, y: 0.1 } })).rejects.toMatchObject({ statusCode: 400, data: { reason: "no_map" } });
    await expect(create({ label: "X".repeat(41) })).rejects.toMatchObject({ statusCode: 400, data: { reason: "too_long" } });
    await expect(create({ label: "X", memberNote: "n".repeat(201) })).rejects.toMatchObject({ statusCode: 400 });
    await expect(create({ label: "L-3", mapId: "map-grid", placement: { kind: "cell", row: 2, column: 4 } })).resolves.toBeTruthy();
  });

  it("edits the label, type, notes and place; moving to another map clears the place", async () => {
    const { space: renamed } = await patch("s-p9", { label: "p-9", typeId: "t-store", notes: "Wide", memberNote: "" });
    expect(renamed).toMatchObject({ label: "p-9", type: { id: "t-store" }, notes: "Wide", member_note: null, placement: { kind: "pin", x: 0.7, y: 0.8 } });
    await expect(patch("s-p9", { label: "P-1" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "duplicate" } });

    const { space: moved } = await patch("s-p9", { mapId: "map-grid" });
    expect(moved).toMatchObject({ map: { id: "map-grid", title: "Lockers" }, placement: { kind: "none" } });
    expect(space("s-p9")).toMatchObject({ map: "map-grid", pin_x: null, pin_y: null });
    await expect(patch("s-p9", { placement: { kind: "cell", row: 1, column: 2 } })).rejects.toMatchObject({ statusCode: 409, data: { reason: "clash" } });
    const { space: placed } = await patch("s-p9", { placement: { kind: "cell", row: 2, column: 1 } });
    expect(placed.placement).toEqual({ kind: "cell", row: 2, column: 1 });
    const { space: off } = await patch("s-p9", { mapId: null });
    expect(off).toMatchObject({ map: null, placement: { kind: "none" } });
    // An archived type stays on a space that has it, and is not given to another.
    await expect(patch("s-bike", { label: "Bike rack 1" })).resolves.toMatchObject({ space: { type: { id: "t-old" } } });
    await expect(patch("s-p10", { typeId: "t-old" })).rejects.toMatchObject({ statusCode: 400 });
  });

  it("status: out of service only once released; assigned is the assign route's", async () => {
    await expect(patch("s-p1", { status: "out_of_service" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "release_first" } });
    await expect(patch("s-p9", { status: "assigned" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "assign_route" } });
    await expect(patch("s-p9", { status: "out_of_service" })).resolves.toMatchObject({ space: { status: "out_of_service" } });
    await expect(patch("s-bike", { status: "available" })).resolves.toMatchObject({ space: { status: "available" } });
  });

  it("deletes a space never assigned; one with history is refused with 'mark it out of service'", async () => {
    await expect(remove("s-p10")).resolves.toEqual({ deleted: "s-p10" });
    expect(space("s-p10")).toBeUndefined();
    const e = await remove("s-bike").catch((x) => x);
    expect(e).toMatchObject({ statusCode: 409, data: { reason: "has_history" } });
    expect(e.message).toMatch(/out of service/);
    expect(space("s-bike")).toBeTruthy();
  });
});

describe("POST /bulk", () => {
  it("a pattern makes every label, one type and map, in one write", async () => {
    state.requests = [];
    const answer = await bulk({ pattern: "P-11 … P-14", typeId: "t-park", mapId: "map-plan" });
    expect(answer.created).toBe(4);
    expect(answer.spaces.map((s: any) => s.label)).toEqual(["P-11", "P-12", "P-13", "P-14"]);
    expect(answer.spaces.every((s: any) => s.map?.id === "map-plan" && s.type.id === "t-park" && s.status === "available" && s.id)).toBe(true);
    expect(state.requests).toEqual(["batch+context", "createMany:hoa_spaces"]);
  });

  it("pads like the first number, takes pasted labels with it, and a number-only end", async () => {
    const padded = await bulk({ pattern: "L01...L03" });
    expect(padded.spaces.map((s: any) => s.label)).toEqual(["L01", "L02", "L03"]);
    const mixed = await bulk({ pattern: "Q-1 to 2", labels: "Locker 7\nLocker 8, Locker 9" });
    expect(mixed.spaces.map((s: any) => s.label)).toEqual(["Locker 7", "Locker 8", "Locker 9", "Q-1", "Q-2"]);
  });

  it("refuses duplicates, listing them, and creates none", async () => {
    const before = state.db.hoa_spaces!.length;
    const e = await bulk({ pattern: "P-1 … P-4", labels: ["New 1", "new 1"] }).catch((x) => x);
    expect(e).toMatchObject({ statusCode: 409, data: { reason: "duplicate", labels: ["P-1", "P-2", "P-3", "new 1"] } });
    expect(e.message).toContain("P-1, P-2, P-3, new 1");
    expect(state.db.hoa_spaces).toHaveLength(before);
  });

  it("refuses an unreadable or empty request and more than 500", async () => {
    await expect(bulk({})).rejects.toMatchObject({ statusCode: 400, data: { reason: "empty" } });
    await expect(bulk({ pattern: "P-1 P-9" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_pattern" } });
    await expect(bulk({ pattern: "P-1 … L-9" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_pattern" } });
    await expect(bulk({ pattern: "P-9 … P-2" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "backwards" } });
    await expect(bulk({ pattern: "Z-1 … Z-501" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "too_many" } });
    await expect(bulk({ pattern: "Z-1 … Z-2", mapId: "map-foreign" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_map" } });
  });
});

describe("types", () => {
  const types = () => h.types!(ev({ query: q() }));
  const mine = () => state.db.hoa_space_types!.filter((t) => t.organization === ORG);
  const empty = () => {
    state.db.hoa_space_types = state.db.hoa_space_types!.filter((t) => t.organization !== ORG);
    for (const s of state.db.hoa_spaces!) if (s.organization === ORG) s.type = null;
  };

  it("a community with none is seeded with the three defaults, deterministic ids, in order; a member may read them", async () => {
    empty();
    state.who = WHO.tenant;
    const answer = await types();
    expect(answer.canEdit).toBe(false);
    expect(answer.types.map((t: any) => [t.label, t.icon])).toEqual(DEFAULT_SPACE_TYPES.map((t) => [t.label, t.icon]));
    expect(answer.types.map((t: any) => t.id)).toEqual(DEFAULT_SPACE_TYPES.map((t) => spaceTypeSeedId(typeSeedName(ORG, t.key))));
    expect(answer.offered).toHaveLength(3);
    expect(answer.icons).toContain("square-parking");
  });

  it("two first reads at once write one set", async () => {
    empty();
    const [a, b] = await Promise.all([types(), types()]);
    expect(mine()).toHaveLength(3);
    expect(a.types.map((t: any) => t.id)).toEqual(b.types.map((t: any) => t.id));
  });

  it("a community with types is not seeded; archived ones are listed and not offered", async () => {
    const answer = await types();
    expect(answer.types.map((t: any) => t.id)).toEqual(["t-park", "t-store", "t-old"]);
    expect(answer.offered).toEqual(["t-park", "t-store"]);
    expect(mine()).toHaveLength(3);
  });

  it("add, rename, re-icon, archive, reorder", async () => {
    const add = (body: Record<string, unknown>) => h.addType!(ev({ body: q(body) }));
    const { type } = await add({ label: " EV  bay ", icon: "zap" });
    expect(type).toMatchObject({ label: "EV bay", icon: "zap", sort: 4, archived: false });
    await expect(add({ label: "ev bay" })).rejects.toMatchObject({ statusCode: 409, data: { reason: "duplicate" } });
    await expect(add({ label: "X", icon: "rocket" })).rejects.toMatchObject({ statusCode: 400, data: { reason: "bad_icon" } });

    const edit = (id: string, body: Record<string, unknown>) => h.patchType!(ev({ params: { id }, body: q(body) }));
    await expect(edit("t-park", { label: "Garage space", icon: "car" })).resolves.toMatchObject({ type: { label: "Garage space", icon: "car" } });
    await expect(edit("t-store", { archived: true })).resolves.toMatchObject({ type: { archived: true } });
    await expect(edit("t-foreign", { label: "Mine now" })).rejects.toMatchObject({ statusCode: 404 });

    const order = (ids: string[]) => h.orderTypes!(ev({ body: q({ ids }) }));
    await expect(order(["t-old", "t-park"])).rejects.toMatchObject({ statusCode: 400 });
    await order(["t-old", type.id, "t-park", "t-store"]);
    expect(mine().sort((a, b) => a.sort - b.sort).map((t) => t.id)).toEqual(["t-old", type.id, "t-park", "t-store"]);

    state.who = WHO.owner;
    await expect(add({ label: "Mine" })).rejects.toMatchObject({ statusCode: 403 });
  });

  it("a type in use is refused with 409 (archive instead); an unused one is deleted", async () => {
    const del = (id: string) => h.removeType!(ev({ params: { id }, query: q() }));
    await expect(del("t-old")).rejects.toMatchObject({ statusCode: 409, data: { reason: "in_use" } });
    state.db.hoa_space_types!.push({ id: "t-unused", organization: ORG, label: "Kayak", icon: null, sort: 4, archived: false });
    await expect(del("t-unused")).resolves.toEqual({ deleted: "t-unused" });
    await expect(del("t-foreign")).rejects.toMatchObject({ statusCode: 404 });
  });

  it("another community's types never show", async () => {
    const answer = await types();
    expect(answer.types.map((t: any) => t.id)).not.toContain("t-foreign");
    expect(OTHER).toBe("org-2");
  });
});
