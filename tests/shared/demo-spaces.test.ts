import { describe, expect, it } from "vitest";
import {
  DEMO_SPACES,
  DEMO_SPACE_MAPS,
  DEMO_VEHICLES,
  GARAGE_PLAN,
  demoSpaceId,
  demoSpaceMapId,
  demoSpaceTypeId,
  garageBayPin,
  garagePlanSvg,
  planDemoSpaces,
  purgeDemoSpaces,
  sameSpaceValue,
  seedDemoSpaces,
  type DemoUnitRef,
} from "../../core/shared/demo/spaces";
import { PERSONAS, personaEmail, type Persona } from "../../core/shared/demo/scenario";
import { spaceAssignmentId } from "../../core/server/utils/space-ids";
import { checkPlacement, cellClashes, placementOf, spaceLabelKey, MAX_SPACE_MEMBER_NOTE_LENGTH, MAX_SPACE_NOTES_LENGTH, MAX_ASSIGNMENT_NOTE_LENGTH } from "../../core/shared/spaces/records";
import { currentAssignments, hasOneCurrentAtMost } from "../../core/shared/spaces/assignments";
import { DEFAULT_SPACE_TYPES } from "../../core/shared/spaces/types";

const ORG = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-04T12:00:00Z");
const NUMBERS = ["101", "102", "103", "104", "201", "202", "203", "204", "301", "302", "303", "304"];
const UNITS: Record<string, DemoUnitRef> = Object.fromEntries(NUMBERS.map((n) => [n, { id: `unit-${n}`, unit_number: n }]));
/** As the demo houses them: Owen 104, Tessa (tenant) 204, Bea 103, Terry 203. */
const HOMES: Partial<Record<Persona["key"], string>> = { owner: "104", tenant: "204", board: "103", team: "203" };
const PERSONA_UNITS = Object.fromEntries(Object.entries(HOMES).map(([k, n]) => [k, UNITS[n!]!]));
const PERSONA_MEMBERS = Object.fromEntries(PERSONAS.map((p) => [p.key, `member-${p.key}`]));

const plan = () => planDemoSpaces({ orgId: ORG, adminUserId: "user-admin", units: UNITS, personaUnits: PERSONA_UNITS, personaMembers: PERSONA_MEMBERS });

describe("planDemoSpaces", () => {
  it("the three default types, a floor plan and a locker grid", () => {
    const p = plan();
    expect(p.types.map((t) => t.label)).toEqual(DEFAULT_SPACE_TYPES.map((t) => t.label));
    expect(p.types.map((t) => t.id)).toEqual(DEFAULT_SPACE_TYPES.map((t) => demoSpaceTypeId(ORG, t.key)));
    expect(p.maps.map((m) => m.kind)).toEqual(["floor_plan", "grid"]);
    expect(p.maps[0]).toMatchObject({ width: GARAGE_PLAN.width, height: GARAGE_PLAN.height, grid_rows: null });
    expect(p.maps[1]).toMatchObject({ grid_rows: 2, grid_columns: 6, width: null });
    expect(p.skipped).toEqual([]);
  });

  it("twenty parking spaces pinned on the plan, lockers in distinct cells, two bike spaces on no map", () => {
    const p = plan();
    const garage = p.maps.find((m) => m.kind === "floor_plan")!;
    const lockers = p.maps.find((m) => m.kind === "grid")!;
    const onGarage = p.spaces.filter((s) => s.map === garage.id);
    expect(onGarage).toHaveLength(20);
    for (const s of onGarage) expect(checkPlacement(garage as any, placementOf(s as any))).toEqual({ ok: true });
    expect(new Set(onGarage.map((s) => `${s.pin_x},${s.pin_y}`)).size).toBe(20);
    const onGrid = p.spaces.filter((s) => s.map === lockers.id);
    expect(onGrid.length).toBeGreaterThanOrEqual(6);
    for (const s of onGrid) expect(checkPlacement(lockers as any, placementOf(s as any))).toEqual({ ok: true });
    expect(cellClashes(onGrid.map((s) => ({ spaceId: s.id, row: s.grid_row, column: s.grid_column })))).toEqual([]);
    const bikes = p.spaces.filter((s) => s.type === demoSpaceTypeId(ORG, "bike"));
    expect(bikes).toHaveLength(2);
    expect(bikes.every((b) => b.map === null && b.pin_x === null && b.grid_row === null)).toBe(true);
  });

  it("labels are unique (case and spacing ignored) and every text is within its limit", () => {
    const p = plan();
    expect(new Set(p.spaces.map((s) => spaceLabelKey(s.label))).size).toBe(p.spaces.length);
    for (const s of p.spaces) {
      expect(String(s.notes ?? "").length).toBeLessThanOrEqual(MAX_SPACE_NOTES_LENGTH);
      expect(String(s.member_note ?? "").length).toBeLessThanOrEqual(MAX_SPACE_MEMBER_NOTE_LENGTH);
    }
    for (const a of p.assignments) expect(String(a.note ?? "").length).toBeLessThanOrEqual(MAX_ASSIGNMENT_NOTE_LENGTH);
    expect(p.spaces.filter((s) => s.member_note).length).toBeGreaterThanOrEqual(2);
  });

  it("assignments across units, the owner's and a tenant's included, with one earlier released row", () => {
    const p = plan();
    const held = new Set(p.spaces.filter((s) => s.current_unit).map((s) => s.current_unit));
    expect(held.size).toBeGreaterThanOrEqual(5);
    expect(held.has("unit-104")).toBe(true); // the demo owner
    expect(held.has("unit-204")).toBe(true); // the tenant login's unit
    const released = p.assignments.filter((a) => a.ends_on);
    expect(released).toHaveLength(1);
    expect(released[0]!.ended_by).toBe("user-admin");
    // The released space is free now; its unit holds another.
    const space = p.spaces.find((s) => s.id === released[0]!.space)!;
    expect(space).toMatchObject({ status: "available", current_unit: null });
    expect(held.has(released[0]!.unit)).toBe(true);
  });

  it("status and current_unit agree with the history; one current row at most per space; no date in the future", () => {
    const p = plan();
    for (const s of p.spaces) {
      const rows = p.assignments.filter((a) => a.space === s.id);
      expect(hasOneCurrentAtMost(rows as any)).toBe(true);
      const current = currentAssignments(rows as any)[0] as any;
      expect(s.current_unit).toBe(current?.unit ?? null);
      expect(s.status === "assigned").toBe(!!current);
      for (const a of rows) {
        expect(a.starts_on <= "2026-12-04").toBe(true);
        expect(a.unit_number).toBe(UNITS[a.unit_number]!.unit_number);
        if (a.ends_on) expect(a.ends_on >= a.starts_on).toBe(true);
        // The id the assign route would give it.
        expect(a.id).toBe(spaceAssignmentId(s.id, a.starts_on, 0));
      }
    }
  });

  it("one space out of service, none held", () => {
    const oos = plan().spaces.filter((s) => s.status === "out_of_service");
    expect(oos).toHaveLength(1);
    expect(oos[0]!.current_unit).toBeNull();
    expect(oos[0]!.notes).toBeTruthy();
  });

  it("two cars, each on a space its own unit holds", () => {
    const p = plan();
    expect(p.vehicles).toHaveLength(DEMO_VEHICLES.length);
    for (const v of p.vehicles) {
      const s = p.spaces.find((x) => x.id === v.space)!;
      expect(s.current_unit).toBe(v.unit_id);
    }
    expect(p.vehicles.map((v) => v.unit_id).sort()).toEqual(["unit-104", "unit-204"]);
  });

  it("a login with no home: its spaces stay free and its car is skipped, said in `skipped`", () => {
    const p = planDemoSpaces({ orgId: ORG, adminUserId: "user-admin", units: UNITS, personaUnits: { ...PERSONA_UNITS, tenant: undefined }, personaMembers: PERSONA_MEMBERS });
    expect(p.spaces.some((s) => s.current_unit === "unit-204")).toBe(false);
    expect(p.vehicles).toHaveLength(1);
    expect(p.skipped.some((s) => s.includes("tenant"))).toBe(true);
  });

  it("ids are per community and stable", () => {
    expect(demoSpaceId(ORG, "P-1")).toBe(plan().spaces.find((s) => s.label === "P-1")!.id);
    expect(demoSpaceId(ORG, "P-1")).not.toBe(demoSpaceId("22222222-2222-4222-8222-222222222222", "P-1"));
    expect(plan()).toEqual(plan());
  });
});

describe("the garage plan", () => {
  it("an SVG of the plan's size, with no text", () => {
    const svg = garagePlanSvg();
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain(`width="${GARAGE_PLAN.width}" height="${GARAGE_PLAN.height}"`);
    expect(svg).not.toMatch(/<text/);
    expect(GARAGE_PLAN.width).toBeLessThanOrEqual(2400);
  });

  it("bay pins sit inside the image, top row above the aisle and bottom row below", () => {
    for (let i = 0; i < 10; i++) {
      const top = garageBayPin("top", i);
      const bottom = garageBayPin("bottom", i);
      expect(top.x).toBeGreaterThan(0);
      expect(top.x).toBeLessThan(1);
      expect(top.y).toBeLessThan(0.4);
      expect(bottom.y).toBeGreaterThan(0.6);
      expect(bottom.x).toBe(top.x);
    }
  });
});

it("sameSpaceValue: ids, decimals as strings, dates", () => {
  expect(sameSpaceValue("0.123400", 0.1234)).toBe(true);
  expect(sameSpaceValue({ id: "a" }, "a")).toBe(true);
  expect(sameSpaceValue("2025-09-15T00:00:00", "2025-09-15")).toBe(true);
  expect(sameSpaceValue(null, undefined)).toBe(true);
  expect(sameSpaceValue(null, 0)).toBe(false);
  expect(sameSpaceValue("P-1", "P-2")).toBe(false);
});

// ── The writer, against an in-memory Directus ────────────────────────────────

type Row = Record<string, any>;
function fakeDirectus() {
  const t: Record<string, Row[]> = {
    hoa_organizations: [{ id: ORG, is_demo: true, folder: "root", storage_used_bytes: 1000 }],
    hoa_units: NUMBERS.map((n) => ({ id: `unit-${n}`, organization: ORG, unit_number: n, status: "active" })),
    hoa_members: PERSONAS.map((p) => ({ id: `member-${p.key}`, organization: ORG, email: personaEmail(p) })),
    hoa_member_units: [
      ...Object.entries(HOMES).map(([k, n]) => ({ id: `link-${k}`, member_id: `member-${k}`, unit_id: `unit-${n}`, end_date: null })),
      // Tessa's earlier home, ended: not where her spaces go.
      { id: "link-old", member_id: "member-tenant", unit_id: "unit-301", end_date: "2025-01-01" },
    ],
    folders: [{ id: "root", name: "Harborview Lofts", parent: null }],
    files: [],
  };
  const writes: { method: string; path: string; body: any }[] = [];
  let n = 0;
  const tab = (name: string) => (t[name] ??= []);
  const match = (row: Row, f: Row): boolean =>
    Object.entries(f ?? {}).every(([k, c]: [string, any]) =>
      "_eq" in c ? (row[k] ?? null) === c._eq : "_in" in c ? c._in.includes(row[k]) : "_nnull" in c ? row[k] != null : "_null" in c ? row[k] == null : true
    );
  /** `image` comes back as its file row when the fields ask into it, as Directus answers. */
  const shape = (name: string, row: Row, fields: string) =>
    name === "hoa_space_maps" && fields.includes("image.") && row.image ? { ...row, image: tab("files").find((f) => f.id === row.image) ?? null } : row;
  const dx = async (endpoint: string, options: RequestInit = {}): Promise<any> => {
    const url = new URL(`https://x${endpoint}`);
    const method = (options.method || "GET").toUpperCase();
    const seg = url.pathname.split("/").filter(Boolean);
    if (seg[0] === "fields") return { data: {} };
    const name = seg[0] === "items" ? seg[1]! : seg[0]!;
    const id = seg[0] === "items" ? seg[2] : seg[1];
    const rows = tab(name);
    if (method !== "GET") writes.push({ method, path: url.pathname, body: options.body instanceof FormData ? "form" : options.body ? JSON.parse(String(options.body)) : null });
    if (method === "GET") {
      const fields = url.searchParams.get("fields") || "";
      if (id) {
        const row = rows.find((r) => r.id === id);
        return { data: row ? shape(name, row, fields) : null };
      }
      const filter = JSON.parse(url.searchParams.get("filter") || "{}");
      return { data: rows.filter((r) => match(r, filter)).map((r) => shape(name, r, fields)) };
    }
    if (method === "POST") {
      if (options.body instanceof FormData) {
        const file = options.body.get("file") as Blob;
        const row = { id: `file-${++n}`, folder: options.body.get("folder"), description: options.body.get("description"), filesize: file.size };
        rows.push(row);
        return { data: row };
      }
      const body = JSON.parse(String(options.body));
      const list = (Array.isArray(body) ? body : [body]).map((r: Row) => ({ id: r.id ?? `id-${++n}`, ...r }));
      rows.push(...list);
      return { data: Array.isArray(body) ? list : list[0] };
    }
    if (method === "PATCH") {
      const body = JSON.parse(String(options.body));
      if (!id && body.keys) {
        for (const r of rows) if (body.keys.includes(r.id)) Object.assign(r, body.data);
        return { data: null };
      }
      const row = rows.find((r) => r.id === id);
      if (!row) throw new Error(`fake: PATCH ${endpoint}: no row`);
      Object.assign(row, body);
      return { data: row };
    }
    if (method === "DELETE") {
      const ids = JSON.parse(String(options.body));
      t[name] = rows.filter((r) => !ids.includes(r.id));
      return null;
    }
    throw new Error(`fake: ${method} ${endpoint}`);
  };
  const findOne = async (collection: string, filter: any) => tab(collection).find((r) => match(r, filter)) ?? null;
  const renderPlan = async (svg: string) => new Uint8Array(svg.length > 0 ? 4096 : 0);
  return { t, writes, ctx: (dry = false, now = NOW) => ({ dx, findOne, dry, log: () => {}, now, renderPlan }) };
}

const target = { orgId: ORG, adminUserId: "user-admin" };

describe("seedDemoSpaces", () => {
  it("writes the plan: types, maps, spaces, history and the two cars", async () => {
    const d = fakeDirectus();
    await seedDemoSpaces(d.ctx(), target);
    const p = plan();
    expect(d.t.hoa_space_types).toHaveLength(3);
    expect(d.t.hoa_space_maps).toHaveLength(Object.keys(DEMO_SPACE_MAPS).length);
    expect(d.t.hoa_spaces).toHaveLength(DEMO_SPACES.length);
    expect(d.t.hoa_space_assignments).toHaveLength(p.assignments.length);
    expect(d.t.hoa_vehicles).toHaveLength(2);
    // The tenant's spaces follow her current home, not the ended one.
    expect(d.t.hoa_spaces!.filter((s) => s.current_unit === "unit-301")).toEqual([]);
    expect(d.t.hoa_spaces!.find((s) => s.label === "P-5")!.current_unit).toBe("unit-204");
  });

  it("stores the garage plan as a space-map record file in Records › Spaces, counted in storage", async () => {
    const d = fakeDirectus();
    await seedDemoSpaces(d.ctx(), target);
    const garage = d.t.hoa_space_maps!.find((m) => m.id === demoSpaceMapId(ORG, "garage"))!;
    const file = d.t.files!.find((f) => f.id === garage.image)!;
    expect(file.description).toBe("record-space-map");
    const folder = d.t.folders!.find((f) => f.id === file.folder)!;
    expect(folder.name).toBe("Spaces");
    expect(d.t.folders!.find((f) => f.id === folder.parent)?.name).toBe("Records");
    expect(d.t.hoa_organizations![0]!.storage_used_bytes).toBe(1000 + 4096);
    expect(d.t.hoa_space_maps!.find((m) => m.kind === "grid")!.image ?? null).toBeNull();
  });

  it("a second run writes nothing", async () => {
    const d = fakeDirectus();
    await seedDemoSpaces(d.ctx(), target);
    d.writes.length = 0;
    await seedDemoSpaces(d.ctx(false, new Date(NOW.getTime() + 3 * 86_400_000)), target);
    expect(d.writes).toEqual([]);
  });

  it("replaces what the step-4 walk left: other spaces, maps (their image given back), history and types", async () => {
    const d = fakeDirectus();
    d.t.files!.push({ id: "old-png", description: "record-space-map", filesize: 300 });
    d.t.hoa_space_types = [{ id: "ev", organization: ORG, label: "EV charging bay", icon: "map-pin", sort: 4, archived: false }];
    d.t.hoa_space_maps = [
      { id: "old-garage", organization: ORG, title: "Garage level P1", kind: "floor_plan", image: "old-png", width: 1600, height: 900 },
      { id: "old-lockers", organization: ORG, title: "Locker wall", kind: "grid", grid_rows: 2, grid_columns: 4 },
    ];
    d.t.hoa_spaces = [
      { id: "old-p1", organization: ORG, label: "P-1", map: "old-garage", status: "available" },
      { id: "old-p2", organization: ORG, label: "P-2", map: "old-garage", status: "assigned", current_unit: "unit-104" },
    ];
    d.t.hoa_space_assignments = [
      { id: "a1", organization: ORG, space: "old-p2", unit: "unit-104", starts_on: "2026-12-04", ends_on: null },
      { id: "a2", organization: ORG, space: "old-p1", unit: "unit-102", starts_on: "2026-12-04", ends_on: "2026-12-04" },
    ];
    // A visitor's car on the old P-2, and one on a seeded space its unit does not hold.
    d.t.hoa_vehicles = [
      { id: "v-old", organization: ORG, unit_id: "unit-104", space: "old-p2" },
      { id: "v-stray", organization: ORG, unit_id: "unit-301", space: demoSpaceId(ORG, "P-4") },
    ];
    await seedDemoSpaces(d.ctx(), target);
    const p = plan();
    expect(d.t.hoa_spaces!.map((s) => s.id).sort()).toEqual(p.spaces.map((s) => s.id).sort());
    expect(d.t.hoa_space_maps!.map((m) => m.id).sort()).toEqual(p.maps.map((m) => m.id).sort());
    expect(d.t.hoa_space_types!.map((x) => x.id).sort()).toEqual(p.types.map((x) => x.id).sort());
    expect(d.t.hoa_space_assignments!.map((a) => a.id).sort()).toEqual(p.assignments.map((a) => a.id).sort());
    expect(d.t.files!.some((f) => f.id === "old-png")).toBe(false);
    expect(d.t.hoa_organizations![0]!.storage_used_bytes).toBe(1000 - 300 + 4096);
    expect(d.t.hoa_vehicles!.find((v) => v.id === "v-old")!.space).toBeNull();
    expect(d.t.hoa_vehicles!.find((v) => v.id === "v-stray")!.space).toBeNull();
  });

  it("puts back what a visitor changed on a seeded row", async () => {
    const d = fakeDirectus();
    await seedDemoSpaces(d.ctx(), target);
    const p2 = d.t.hoa_spaces!.find((s) => s.label === "P-2")!;
    Object.assign(p2, { status: "available", current_unit: null, member_note: "x", pin_x: "0.5" });
    const row = d.t.hoa_space_assignments!.find((a) => a.space === p2.id)!;
    row.ends_on = "2026-12-04";
    d.t.hoa_vehicles!.find((v) => v.unit_id === "unit-104")!.space = null;
    d.t.hoa_space_assignments!.push({ id: "visitor", organization: ORG, space: p2.id, unit: "unit-301", starts_on: "2026-12-04", ends_on: null });
    await seedDemoSpaces(d.ctx(), target);
    const want = plan().spaces.find((s) => s.label === "P-2")!;
    expect(p2).toMatchObject({ status: "assigned", current_unit: "unit-104", member_note: want.member_note, pin_x: want.pin_x });
    expect(row.ends_on).toBeNull();
    expect(d.t.hoa_space_assignments!.some((a) => a.id === "visitor")).toBe(false);
    expect(d.t.hoa_vehicles!.find((v) => v.unit_id === "unit-104")!.space).toBe(p2.id);
  });

  it("a dry run writes nothing", async () => {
    const d = fakeDirectus();
    await seedDemoSpaces(d.ctx(true), target);
    expect(d.writes).toEqual([]);
  });

  it("refuses a community that is not a demo", async () => {
    const d = fakeDirectus();
    d.t.hoa_organizations![0]!.is_demo = false;
    await expect(seedDemoSpaces(d.ctx(), target)).rejects.toThrow(/not a demo/);
    expect(d.writes).toEqual([]);
  });
});

describe("purgeDemoSpaces", () => {
  it("removes every space row and map image of a demo, clears the cars' links, gives the bytes back", async () => {
    const d = fakeDirectus();
    await seedDemoSpaces(d.ctx(), target);
    const { dx } = d.ctx();
    const out = await purgeDemoSpaces(dx, ORG);
    expect(out).toMatchObject({ hoa_spaces: DEMO_SPACES.length, hoa_space_maps: 2, hoa_space_types: 3, "hoa_vehicles.space": 2 });
    for (const c of ["hoa_spaces", "hoa_space_maps", "hoa_space_types", "hoa_space_assignments"]) expect(d.t[c], c).toEqual([]);
    expect(d.t.hoa_vehicles!.every((v) => v.space === null)).toBe(true);
    expect(d.t.files).toEqual([]);
    expect(d.t.hoa_organizations![0]!.storage_used_bytes).toBe(1000);
    // And the seed puts it all back.
    await seedDemoSpaces(d.ctx(), target);
    expect(d.t.hoa_spaces).toHaveLength(DEMO_SPACES.length);
  });

  it("a dry purge counts and writes nothing; a non-demo community is refused", async () => {
    const d = fakeDirectus();
    await seedDemoSpaces(d.ctx(), target);
    d.writes.length = 0;
    const { dx } = d.ctx();
    expect((await purgeDemoSpaces(dx, ORG, true)).hoa_spaces).toBe(DEMO_SPACES.length);
    expect(d.writes).toEqual([]);
    d.t.hoa_organizations![0]!.is_demo = false;
    await expect(purgeDemoSpaces(dx, ORG)).rejects.toThrow(/not a demo/);
    expect(d.t.hoa_spaces).toHaveLength(DEMO_SPACES.length);
  });
});
