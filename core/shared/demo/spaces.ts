/**
 * The demo community's Spaces (docs/spec-spaces.md, Build order 5): a garage
 * floor plan with twenty pinned bays, a wall of storage lockers, two bike
 * spaces on no map, assignments across Harborview Lofts' units (the demo
 * owner's, a tenant's, the board seat's) with one earlier released assignment,
 * a bay out of service, two residents' cars on their spaces, and a few notes.
 *
 * Three parts, as ./ideas.ts:
 *
 *   planDemoSpaces()  — pure. Every row, with fixed ids (UUIDv5 in the spaces
 *                       namespace), so a re-run finds what it wrote. Dates are
 *                       fixed days in the past, so an assignment's id
 *                       (spaceAssignmentId, as the assign route makes it) is
 *                       the same every night.
 *   seedDemoSpaces()  — makes the demo community's spaces exactly the plan:
 *                       removes every space, map, type and assignment the plan
 *                       does not name (visitors' rows, and the ones the step-4
 *                       walk left), puts back what was changed, writes what
 *                       is missing. The garage plan image is drawn here
 *                       (garagePlanSvg), rendered by the caller and stored as
 *                       the image route stores one: a `record-space-map` file
 *                       in Records › Spaces, uploaded as the demo admin, counted
 *                       toward the community's storage.
 *   purgeDemoSpaces() — the nightly reset: every space row of a demo community,
 *                       its map images (bytes given back), and the vehicle links
 *                       to its spaces. The seed then writes them again.
 *
 * Refuses a community that is not a demo. Nothing here notifies anyone.
 */
import { DEFAULT_SPACE_TYPES } from "../spaces/types";
import { typeSeedName, type Placement } from "../spaces/records";
import { placementColumns } from "../spaces/input";
import { RECORD_FILE_MARKS } from "../records/files";
import { spaceAssignmentId, spaceTypeSeedId, spaceUuid } from "../../server/utils/space-ids";
import { personaEmail, PERSONAS, type Persona, type ScenarioCtx } from "./scenario";

// ── The garage plan (pure SVG) ───────────────────────────────────────────────

/** The plan's pixels. The stored image is exactly this size (under the 2400 cap). */
export const GARAGE_PLAN = { width: 2000, height: 1000 } as const;

const BAYS_PER_ROW = 10;
const BAY = { left: 160, width: 168, top: { y0: 60, y1: 400 }, bottom: { y0: 600, y1: 940 } } as const;

/** The centre of bay `i` (0–9) in a row, as shares of the image: where its pin goes. */
export function garageBayPin(row: "top" | "bottom", i: number): { x: number; y: number } {
  const x = (BAY.left + BAY.width * i + BAY.width / 2) / GARAGE_PLAN.width;
  const r = BAY[row];
  const y = (r.y0 + r.y1) / 2 / GARAGE_PLAN.height;
  return { x: Math.round(x * 10_000) / 10_000, y: Math.round(y * 10_000) / 10_000 };
}

/**
 * A clean plan of one garage level: two rows of ten bays either side of a
 * drive aisle, the ramp on the left, the stair and lift core on the right. No
 * text (a server may have no fonts), and nothing that names a bay: the pins do.
 */
export function garagePlanSvg(): string {
  const { width: W, height: H } = GARAGE_PLAN;
  const stripes: string[] = [];
  for (const row of ["top", "bottom"] as const) {
    const { y0, y1 } = BAY[row];
    for (let i = 0; i <= BAYS_PER_ROW; i++) {
      const x = BAY.left + BAY.width * i;
      stripes.push(`<line x1="${x}" y1="${y0}" x2="${x}" y2="${y1}" />`);
    }
    // Wheel stops, near the wall end of each bay.
    for (let i = 0; i < BAYS_PER_ROW; i++) {
      const cx = BAY.left + BAY.width * i + BAY.width / 2;
      const y = row === "top" ? y0 + 34 : y1 - 46;
      stripes.push(`<rect class="stop" x="${cx - 40}" y="${y}" width="80" height="12" rx="4" />`);
    }
  }
  const arrows: string[] = [];
  for (const x of [520, 1000, 1480]) {
    arrows.push(`<polygon class="arrow" points="${x - 50},${436} ${x + 10},${436} ${x + 10},${418} ${x + 60},${450} ${x + 10},${482} ${x + 10},${464} ${x - 50},${464}" />`);
  }
  const chevrons = [440, 480, 520, 560].map((y) => `<polyline class="chevron" points="70,${y} 100,${y - 18} 130,${y}" />`).join("");
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`,
    `<style>`,
    `.wall{fill:none;stroke:#3f3f46;stroke-width:16}`,
    `.bays line{stroke:#71717a;stroke-width:6}`,
    `.stop{fill:#a1a1aa}`,
    `.aisle{fill:#e4e4e7}`,
    `.centre{stroke:#eab308;stroke-width:6;stroke-dasharray:40 28}`,
    `.arrow{fill:#a1a1aa}`,
    `.ramp{fill:#d4d4d8;stroke:#71717a;stroke-width:4}`,
    `.chevron{fill:none;stroke:#52525b;stroke-width:6}`,
    `.core{fill:#d4d4d8;stroke:#3f3f46;stroke-width:6}`,
    `.cross{stroke:#71717a;stroke-width:4}`,
    `.column{fill:#52525b}`,
    `</style>`,
    `<rect width="${W}" height="${H}" fill="#f4f4f5" />`,
    `<rect class="aisle" x="40" y="400" width="${W - 80}" height="200" />`,
    `<line class="centre" x1="180" y1="500" x2="1820" y2="500" />`,
    arrows.join(""),
    `<g class="bays">`,
    `<line x1="${BAY.left}" y1="${BAY.top.y1}" x2="${BAY.left + BAY.width * BAYS_PER_ROW}" y2="${BAY.top.y1}" />`,
    `<line x1="${BAY.left}" y1="${BAY.bottom.y0}" x2="${BAY.left + BAY.width * BAYS_PER_ROW}" y2="${BAY.bottom.y0}" />`,
    stripes.join(""),
    `</g>`,
    // Columns between every second bay, on the aisle edge.
    [2, 4, 6, 8].map((i) => `<rect class="column" x="${BAY.left + BAY.width * i - 14}" y="386" width="28" height="28" /><rect class="column" x="${BAY.left + BAY.width * i - 14}" y="586" width="28" height="28" />`).join(""),
    // The ramp down, on the left; the stair and lift core on the right.
    `<rect class="ramp" x="52" y="412" width="96" height="176" rx="6" />`,
    chevrons,
    `<rect class="core" x="1852" y="120" width="96" height="260" rx="6" />`,
    `<line class="cross" x1="1852" y1="120" x2="1948" y2="380" /><line class="cross" x1="1948" y1="120" x2="1852" y2="380" />`,
    `<rect class="core" x="1852" y="620" width="96" height="260" rx="6" />`,
    `<rect class="core" x="1872" y="700" width="56" height="100" rx="4" />`,
    `<rect class="wall" x="40" y="40" width="${W - 80}" height="${H - 80}" />`,
    `</svg>`,
  ].join("");
}

// ── What the demo holds ──────────────────────────────────────────────────────

/** Who holds a space: a persona's current unit, or a unit by number. */
export type DemoSpaceHolder = { readonly persona: Persona["key"] } | { readonly unit: string };

export interface DemoAssignmentDef {
  readonly holder: DemoSpaceHolder;
  readonly startsOn: string;
  /** Set: an earlier assignment, released on this day. */
  readonly endsOn?: string;
  readonly note?: string;
}

export interface DemoSpaceDef {
  /** Unique in the community, and the id is made from it. Never rename one. */
  readonly label: string;
  /** A DEFAULT_SPACE_TYPES key. */
  readonly type: string;
  readonly map: DemoMapKey | null;
  readonly placement: Placement;
  readonly notes?: string;
  readonly memberNote?: string;
  readonly outOfService?: boolean;
  /** Oldest first; at most the last is current. */
  readonly assignments?: readonly DemoAssignmentDef[];
}

export type DemoMapKey = "garage" | "lockers";

export const DEMO_SPACE_MAPS: Readonly<Record<DemoMapKey, { title: string; kind: "floor_plan" | "grid"; rows?: number; columns?: number; sort: number }>> = {
  garage: { title: "Garage level P1", kind: "floor_plan", sort: 1 },
  lockers: { title: "Storage lockers, level P1", kind: "grid", rows: 2, columns: 6, sort: 2 },
};

const pin = (row: "top" | "bottom", i: number): Placement => ({ kind: "pin", ...garageBayPin(row, i) });
const cell = (row: number, column: number): Placement => ({ kind: "cell", row, column });
const none: Placement = { kind: "none" };

/** P-1…P-10 along the top row, P-11…P-20 along the bottom; L-1…L-10 in a 2×6 grid (two cells empty); B-1, B-2 on no map. */
export const DEMO_SPACES: readonly DemoSpaceDef[] = [
  ...Array.from({ length: 20 }, (_, n): DemoSpaceDef => ({ label: `P-${n + 1}`, type: "parking", map: "garage", placement: pin(n < 10 ? "top" : "bottom", n % 10) })),
  ...Array.from({ length: 10 }, (_, n): DemoSpaceDef => ({ label: `L-${n + 1}`, type: "storage", map: "lockers", placement: cell(n < 6 ? 1 : 2, (n % 6) + 1) })),
  { label: "B-1", type: "bike", map: null, placement: none },
  { label: "B-2", type: "bike", map: null, placement: none },
].map((s) => ({ ...s, ...spaceDetails()[s.label] }));

/** What some spaces carry beyond their place (a function, so DEMO_SPACES above can use it). Holders by persona follow the persona's unit. */
function spaceDetails(): Record<string, Partial<DemoSpaceDef>> {
  return {
    "P-1": { notes: "EV charger (Level 2). Ask the front desk for the key to the panel." },
    "P-2": { memberNote: "Your fob opens the left gate after 10 pm.", assignments: [{ holder: { persona: "owner" }, startsOn: "2025-09-15", note: "With the purchase of the unit." }] },
    "P-4": { assignments: [{ holder: { unit: "101" }, startsOn: "2024-11-01" }] },
    "P-5": {
      memberNote: "Compact cars only: the column is close on the right.",
      assignments: [{ holder: { persona: "tenant" }, startsOn: "2026-06-01", note: "For the lease from June 2026." }],
    },
    "P-7": { assignments: [{ holder: { persona: "board" }, startsOn: "2025-04-01" }] },
    "P-8": { assignments: [{ holder: { unit: "102" }, startsOn: "2026-03-01", note: "Moved from P-9 while the column there is repaired." }] },
    "P-9": { assignments: [{ holder: { unit: "102" }, startsOn: "2023-07-01", endsOn: "2026-02-28" }] },
    "P-10": { notes: "Low clearance: 6 ft 2 in. Not for vans or roof boxes." },
    "P-12": { assignments: [{ holder: { persona: "team" }, startsOn: "2025-01-10" }] },
    "P-14": { assignments: [{ holder: { unit: "201" }, startsOn: "2025-06-01" }] },
    "P-15": { assignments: [{ holder: { unit: "202" }, startsOn: "2025-08-01" }] },
    "P-20": { outOfService: true, notes: "Column repair: closed until the engineer signs off." },
    "L-3": { memberNote: "The key is with the front desk.", assignments: [{ holder: { persona: "owner" }, startsOn: "2025-09-15" }] },
    "L-6": { assignments: [{ holder: { unit: "101" }, startsOn: "2024-11-01" }] },
    "L-7": { assignments: [{ holder: { persona: "tenant" }, startsOn: "2026-06-01" }] },
    "B-1": { memberNote: "Rack by the bike room door.", assignments: [{ holder: { persona: "tenant" }, startsOn: "2026-06-01" }] },
  };
}

/** Two residents' cars, each on its unit's space. */
export const DEMO_VEHICLES: readonly { key: string; owner: Persona["key"]; make: string; model: string; year: string; plate: string; space: string; startDate: string }[] = [
  { key: "owner-car", owner: "owner", make: "Toyota", model: "RAV4", year: "2022", plate: "HVL 2104", space: "P-2", startDate: "2025-09-15" },
  { key: "tenant-car", owner: "tenant", make: "Honda", model: "Civic", year: "2020", plate: "HVL 4204", space: "P-5", startDate: "2026-06-01" },
];

// ── Ids ──────────────────────────────────────────────────────────────────────

export const demoSpaceId = (orgId: string, label: string) => spaceUuid(`demo-space:${orgId}:${label}`);
export const demoSpaceMapId = (orgId: string, key: DemoMapKey) => spaceUuid(`demo-space-map:${orgId}:${key}`);
export const demoVehicleId = (orgId: string, key: string) => spaceUuid(`demo-vehicle:${orgId}:${key}`);
export const demoSpaceTypeId = (orgId: string, key: string) => spaceTypeSeedId(typeSeedName(orgId, key));

// ── The plan (pure) ──────────────────────────────────────────────────────────

export interface DemoUnitRef {
  readonly id: string;
  readonly unit_number: string;
}

export interface DemoSpacesPlan {
  readonly types: Record<string, any>[];
  readonly maps: Record<string, any>[];
  readonly spaces: Record<string, any>[];
  readonly assignments: Record<string, any>[];
  readonly vehicles: Record<string, any>[];
  /** What could not be planned (a holder with no unit here), for the log. */
  readonly skipped: string[];
}

/**
 * Every row of the demo's spaces. `units` are the community's units by number;
 * `personaUnits` each persona's current unit; `personaMembers` the persona's
 * hoa_members id (vehicles are by member).
 */
export function planDemoSpaces(input: {
  readonly orgId: string;
  readonly adminUserId: string;
  readonly units: Readonly<Record<string, DemoUnitRef>>;
  readonly personaUnits: Readonly<Partial<Record<Persona["key"], DemoUnitRef>>>;
  readonly personaMembers: Readonly<Partial<Record<Persona["key"], string>>>;
}): DemoSpacesPlan {
  const { orgId } = input;
  const skipped: string[] = [];
  const unitOf = (h: DemoSpaceHolder): DemoUnitRef | null => ("persona" in h ? (input.personaUnits[h.persona] ?? null) : (input.units[h.unit] ?? null));

  const types = DEFAULT_SPACE_TYPES.map((t, i) => ({ id: demoSpaceTypeId(orgId, t.key), organization: orgId, label: t.label, icon: t.icon, sort: i + 1, archived: false }));
  const maps = (Object.keys(DEMO_SPACE_MAPS) as DemoMapKey[]).map((key) => {
    const m = DEMO_SPACE_MAPS[key];
    return {
      id: demoSpaceMapId(orgId, key),
      organization: orgId,
      title: m.title,
      kind: m.kind,
      width: m.kind === "floor_plan" ? GARAGE_PLAN.width : null,
      height: m.kind === "floor_plan" ? GARAGE_PLAN.height : null,
      grid_rows: m.rows ?? null,
      grid_columns: m.columns ?? null,
      sort: m.sort,
    };
  });

  const spaces: Record<string, any>[] = [];
  const assignments: Record<string, any>[] = [];
  DEMO_SPACES.forEach((def, i) => {
    const id = demoSpaceId(orgId, def.label);
    let current: DemoUnitRef | null = null;
    for (const a of def.assignments ?? []) {
      const unit = unitOf(a.holder);
      if (!unit) {
        skipped.push(`${def.label}: no unit for ${"persona" in a.holder ? `the ${a.holder.persona} login` : `unit ${a.holder.unit}`}`);
        continue;
      }
      if (!a.endsOn) current = unit;
      assignments.push({
        id: spaceAssignmentId(id, a.startsOn, 0),
        space: id,
        organization: orgId,
        unit: unit.id,
        unit_number: unit.unit_number,
        starts_on: a.startsOn,
        ends_on: a.endsOn ?? null,
        note: a.note ?? null,
        assigned_by: input.adminUserId,
        ended_by: a.endsOn ? input.adminUserId : null,
      });
    }
    spaces.push({
      id,
      organization: orgId,
      type: demoSpaceTypeId(orgId, def.type),
      label: def.label,
      map: def.map ? demoSpaceMapId(orgId, def.map) : null,
      ...placementColumns(def.placement),
      status: current ? "assigned" : def.outOfService ? "out_of_service" : "available",
      current_unit: current?.id ?? null,
      notes: def.notes ?? null,
      member_note: def.memberNote ?? null,
      sort: i + 1,
    });
  });

  const vehicles: Record<string, any>[] = [];
  for (const v of DEMO_VEHICLES) {
    const unit = input.personaUnits[v.owner];
    const member = input.personaMembers[v.owner];
    const space = spaces.find((s) => s.label === v.space);
    if (!unit || !member || space?.current_unit !== unit.id) {
      skipped.push(`vehicle ${v.key}: the ${v.owner} login has no unit, membership or ${v.space} here`);
      continue;
    }
    vehicles.push({
      id: demoVehicleId(orgId, v.key),
      organization: orgId,
      status: "published",
      make: v.make,
      model: v.model,
      year: v.year,
      license_plate: v.plate,
      member_id: member,
      unit_id: unit.id,
      start_date: v.startDate,
      end_date: null,
      space: space.id,
    });
  }
  return { types, maps, spaces, assignments, vehicles, skipped };
}

// ── Writing ──────────────────────────────────────────────────────────────────

export interface DemoSpacesCtx extends ScenarioCtx {
  /** Render the plan's SVG to PNG bytes (sharp in the seed; a fake in tests). */
  renderPlan: (svg: string) => Promise<Uint8Array>;
}

type Dx = (endpoint: string, options?: RequestInit) => Promise<any>;

const qs = (o: Record<string, any>) =>
  "?" + Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(typeof v === "string" ? v : JSON.stringify(v))}`).join("&");

const refOf = (v: unknown): string | null => (v && typeof v === "object" ? ((v as any).id ?? null) : ((v as string | null) ?? null));

/** Equal for the seed's purposes: ids by id, decimals by value, dates by day. */
export function sameSpaceValue(a: unknown, b: unknown): boolean {
  const x = refOf(a) ?? (a === undefined ? null : a);
  const y = refOf(b) ?? (b === undefined ? null : b);
  if (x === null || y === null) return x === y;
  if (typeof x === "number" || typeof y === "number") return Math.abs(Number(x) - Number(y)) < 1e-6;
  if (typeof x === "string" && typeof y === "string" && /^\d{4}-\d\d-\d\d/.test(x) && /^\d{4}-\d\d-\d\d/.test(y)) return x.slice(0, 10) === y.slice(0, 10);
  return x === y;
}

const SPACE_KEYS = ["type", "label", "map", "pin_x", "pin_y", "grid_row", "grid_column", "status", "current_unit", "notes", "member_note", "sort"];
const MAP_KEYS = ["title", "kind", "width", "height", "grid_rows", "grid_columns", "sort"];
const TYPE_KEYS = ["label", "icon", "sort", "archived"];
const ASSIGNMENT_KEYS = ["space", "unit", "unit_number", "starts_on", "ends_on", "note", "assigned_by", "ended_by"];
const VEHICLE_KEYS = ["status", "make", "model", "year", "license_plate", "member_id", "unit_id", "start_date", "end_date", "space"];

const diff = (have: Record<string, any>, want: Record<string, any>, keys: string[]) =>
  Object.fromEntries(keys.filter((k) => !sameSpaceValue(have[k], want[k])).map((k) => [k, want[k]]));

/** Make the demo community's spaces exactly the plan. Throws on anything it cannot do; the caller logs and goes on. */
export async function seedDemoSpaces(c: DemoSpacesCtx, t: { orgId: string; adminUserId: string }): Promise<void> {
  const { dx, findOne, dry, log } = c;
  const say = (m: string) => log(`  ${dry ? "(dry) " : ""}${m}`);
  const mut = async (label: string, method: "POST" | "PATCH" | "DELETE", endpoint: string, body?: unknown) => {
    say(label);
    if (dry) return null;
    return dx(endpoint, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  };
  const list = async (collection: string, filter: Record<string, any>, fields: string): Promise<any[]> =>
    (await dx(`/items/${collection}${qs({ filter, fields, limit: -1 })}`))?.data ?? [];

  log("  Spaces:");
  try {
    await dx(`/fields/hoa_vehicles/space`);
  } catch {
    log("  Spaces skipped: hoa_vehicles.space does not exist here (pnpm create:spaces).");
    return;
  }
  const orgRow = (await dx(`/items/hoa_organizations/${t.orgId}${qs({ fields: "id,is_demo,folder" })}`))?.data;
  if (!orgRow || orgRow.is_demo !== true) throw new Error(`Refusing to seed spaces on ${t.orgId}: not a demo org`);

  // ── Who and where ──
  const today = c.now.toISOString().slice(0, 10);
  const unitRows = await list("hoa_units", { organization: { _eq: t.orgId }, status: { _eq: "active" } }, "id,unit_number");
  const units: Record<string, DemoUnitRef> = Object.fromEntries(unitRows.map((u) => [String(u.unit_number), { id: String(u.id), unit_number: String(u.unit_number) }]));
  const personaUnits: Partial<Record<Persona["key"], DemoUnitRef>> = {};
  const personaMembers: Partial<Record<Persona["key"], string>> = {};
  for (const p of PERSONAS) {
    const member = await findOne("hoa_members", { organization: { _eq: t.orgId }, email: { _eq: personaEmail(p) } }, "id");
    if (!member?.id) continue;
    personaMembers[p.key] = String(member.id);
    const links = await list("hoa_member_units", { member_id: { _eq: member.id } }, "unit_id,end_date");
    const link = links.find((l) => (!l.end_date || String(l.end_date).slice(0, 10) >= today) && unitRows.some((u) => String(u.id) === refOf(l.unit_id)));
    const unit = link ? unitRows.find((u) => String(u.id) === refOf(link.unit_id)) : null;
    if (unit) personaUnits[p.key] = { id: String(unit.id), unit_number: String(unit.unit_number) };
  }
  const plan = planDemoSpaces({ orgId: t.orgId, adminUserId: t.adminUserId, units, personaUnits, personaMembers });
  for (const s of plan.skipped) log(`  – ${s}`);

  // ── What is there ──
  const org = { organization: { _eq: t.orgId } };
  const haveTypes = await list("hoa_space_types", org, `id,${TYPE_KEYS.join(",")}`);
  const haveMaps = await list("hoa_space_maps", org, `id,image.id,image.filesize,image.description,${MAP_KEYS.join(",")}`);
  const haveSpaces = await list("hoa_spaces", org, `id,${SPACE_KEYS.join(",")}`);
  const haveAssignments = await list("hoa_space_assignments", org, `id,${ASSIGNMENT_KEYS.join(",")}`);
  const haveVehicles = await list("hoa_vehicles", org, `id,${VEHICLE_KEYS.join(",")}`);

  const ids = (rows: { id: string }[]) => new Set(rows.map((r) => String(r.id)));
  const wantSpaceIds = ids(plan.spaces as any);
  const extraOf = (have: any[], want: Set<string>) => have.filter((r) => !want.has(String(r.id))).map((r) => String(r.id));

  // ── Remove what the plan does not name, children first ──
  const extraAssignments = extraOf(haveAssignments, ids(plan.assignments as any));
  if (extraAssignments.length) await mut(`hoa_space_assignments: remove ${extraAssignments.length} not in the demo`, "DELETE", "/items/hoa_space_assignments", extraAssignments);
  const extraSpaces = extraOf(haveSpaces, wantSpaceIds);
  const seededVehicles = ids(plan.vehicles as any);
  // Visitors' cars keep a link only to a space their unit holds in the plan.
  const holder = new Map(plan.spaces.map((s) => [String(s.id), s.current_unit as string | null]));
  const unlink = haveVehicles
    .filter((v) => !seededVehicles.has(String(v.id)) && refOf(v.space))
    .filter((v) => holder.get(refOf(v.space)!) == null || holder.get(refOf(v.space)!) !== refOf(v.unit_id))
    .map((v) => String(v.id));
  if (unlink.length) await mut(`hoa_vehicles: clear the space on ${unlink.length} visitor car(s)`, "PATCH", "/items/hoa_vehicles", { keys: unlink, data: { space: null } });
  if (extraSpaces.length) await mut(`hoa_spaces: remove ${extraSpaces.length} not in the demo`, "DELETE", "/items/hoa_spaces", extraSpaces);
  const extraMaps = haveMaps.filter((m) => !ids(plan.maps as any).has(String(m.id)));
  if (extraMaps.length) {
    await mut(`hoa_space_maps: remove ${extraMaps.length} not in the demo`, "DELETE", "/items/hoa_space_maps", extraMaps.map((m) => String(m.id)));
    if (!dry) await removeMapFiles(dx, t.orgId, extraMaps.map((m) => m.image));
  }
  const extraTypes = extraOf(haveTypes, ids(plan.types as any));
  if (extraTypes.length) await mut(`hoa_space_types: remove ${extraTypes.length} not in the demo`, "DELETE", "/items/hoa_space_types", extraTypes);

  // ── Write the plan: types, maps, spaces, history, cars ──
  const upsert = async (collection: string, have: any[], want: Record<string, any>[], keys: string[], what: string) => {
    const byId = new Map(have.map((r) => [String(r.id), r]));
    const missing = want.filter((r) => !byId.has(String(r.id)));
    if (missing.length) await mut(`${collection}: + ${missing.length} ${what}`, "POST", `/items/${collection}`, missing);
    for (const r of want) {
      const h = byId.get(String(r.id));
      if (!h) continue;
      const patch = diff(h, r, keys);
      if (Object.keys(patch).length) await mut(`${collection}: put back ${r.label ?? r.title ?? r.license_plate ?? r.id} (${Object.keys(patch).join(", ")})`, "PATCH", `/items/${collection}/${r.id}`, patch);
    }
  };
  await upsert("hoa_space_types", haveTypes, plan.types, TYPE_KEYS, "default types");
  await upsert("hoa_space_maps", haveMaps, plan.maps, MAP_KEYS, "maps");

  // The garage plan's image: kept when it is the seed's (a space-map file of the plan's size), else drawn and stored.
  const garageId = demoSpaceMapId(t.orgId, "garage");
  const garage = haveMaps.find((m) => String(m.id) === garageId);
  const image = garage?.image && typeof garage.image === "object" ? garage.image : null;
  const keeps = !!image?.id && image.description === RECORD_FILE_MARKS.spaceMap && Number(garage?.width) === GARAGE_PLAN.width && Number(garage?.height) === GARAGE_PLAN.height;
  if (!keeps) {
    if (dry) say(`hoa_space_maps: draw and store the garage plan (${GARAGE_PLAN.width}×${GARAGE_PLAN.height} PNG)`);
    else {
      const bytes = await c.renderPlan(garagePlanSvg());
      const fileId = await storePlan(c, orgRow, t, bytes);
      await dx(`/items/hoa_space_maps/${garageId}`, { method: "PATCH", body: JSON.stringify({ image: fileId, width: GARAGE_PLAN.width, height: GARAGE_PLAN.height }) });
      say(`hoa_space_maps: garage plan stored (${Math.round(bytes.byteLength / 1024)} KB)`);
      if (image?.id) await removeMapFiles(dx, t.orgId, [image]);
    }
  }

  await upsert("hoa_spaces", haveSpaces.filter((s) => wantSpaceIds.has(String(s.id))), plan.spaces, SPACE_KEYS, "spaces");
  await upsert("hoa_space_assignments", haveAssignments, plan.assignments, ASSIGNMENT_KEYS, "assignments");
  await upsert("hoa_vehicles", haveVehicles, plan.vehicles, VEHICLE_KEYS, "cars on their spaces");

  const by = (status: string) => plan.spaces.filter((s) => s.status === status).length;
  log(`  spaces: ${plan.spaces.length} (${by("assigned")} assigned, ${by("available")} free, ${by("out_of_service")} out of service), ${plan.assignments.length} history rows, ${plan.vehicles.length} cars on spaces`);
}

/** Store the plan as the image route stores one: Records › Spaces, the space-map mark, the demo admin's upload, counted in storage. */
async function storePlan(c: DemoSpacesCtx, orgRow: any, t: { orgId: string; adminUserId: string }, bytes: Uint8Array): Promise<string> {
  const folder = await spacesFolder(c.dx, orgRow);
  const form = new FormData();
  form.append("title", "space-map");
  form.append("description", RECORD_FILE_MARKS.spaceMap);
  if (folder) form.append("folder", folder);
  form.append("file", new Blob([new Uint8Array(bytes)], { type: "image/png" }), "space-map.png");
  const fileId = (await c.dx("/files", { method: "POST", body: form }))?.data?.id;
  if (!fileId) throw new Error("plan upload returned no id");
  await c.dx(`/files/${fileId}`, { method: "PATCH", body: JSON.stringify({ uploaded_by: t.adminUserId }) });
  await addStorage(c.dx, t.orgId, bytes.byteLength);
  return String(fileId);
}

async function addStorage(dx: Dx, orgId: string, delta: number): Promise<void> {
  if (!delta) return;
  const fresh = (await dx(`/items/hoa_organizations/${orgId}${qs({ fields: "storage_used_bytes" })}`))?.data;
  await dx(`/items/hoa_organizations/${orgId}`, { method: "PATCH", body: JSON.stringify({ storage_used_bytes: Math.max(0, (Number(fresh?.storage_used_bytes) || 0) + delta) }) });
}

/** Delete map images and give their bytes back. Best-effort: a file no map names is served to no one. */
async function removeMapFiles(dx: Dx, orgId: string, files: unknown[]): Promise<void> {
  const rows = files.filter((f): f is { id: string; filesize?: unknown } => !!f && typeof f === "object" && !!(f as any).id);
  const strays = files.filter((f): f is string => typeof f === "string");
  const all = [...new Set([...rows.map((f) => String(f.id)), ...strays])];
  if (!all.length) return;
  try {
    await dx("/files", { method: "DELETE", body: JSON.stringify(all) });
  } catch {
    return;
  }
  await addStorage(dx, orgId, -rows.reduce((n, f) => n + (Number(f.filesize) || 0), 0)).catch(() => null);
}

/** The community's Records › Spaces folder (STORAGE_TREE), made if missing. Null: the community has no root folder. */
async function spacesFolder(dx: Dx, orgRow: any): Promise<string | null> {
  const root = typeof orgRow.folder === "string" ? orgRow.folder : (orgRow.folder?.id ?? null);
  if (!root) return null;
  const child = async (parent: string, name: string): Promise<string> => {
    const found = ((await dx(`/folders${qs({ filter: { parent: { _eq: parent } }, fields: "id,name", limit: -1 })}`))?.data ?? []).find(
      (f: any) => String(f.name).toLowerCase() === name.toLowerCase()
    );
    if (found) return found.id;
    return (await dx("/folders", { method: "POST", body: JSON.stringify({ name, parent }) }))?.data?.id;
  };
  return child(await child(root, "Records"), "Spaces");
}

/**
 * The nightly purge: every space row of a demo community, children first, its
 * map images with their bytes given back, and every vehicle's link to one of its
 * spaces. The seed writes the demo's spaces again right after. Returns counts.
 */
export async function purgeDemoSpaces(dx: Dx, orgId: string, dry = false): Promise<Record<string, number>> {
  const org = (await dx(`/items/hoa_organizations/${orgId}${qs({ fields: "id,is_demo" })}`))?.data;
  if (!org || org.is_demo !== true) throw new Error(`Refusing to purge spaces of ${orgId}: not a demo org`);
  const read = async (collection: string, fields: string, filter: Record<string, any> = { organization: { _eq: orgId } }) =>
    (await dx(`/items/${collection}${qs({ filter, fields, limit: -1 })}`))?.data ?? [];
  const out: Record<string, number> = {};
  const assignments = await read("hoa_space_assignments", "id");
  const spaces = await read("hoa_spaces", "id");
  const maps = await read("hoa_space_maps", "id,image.id,image.filesize");
  const types = await read("hoa_space_types", "id");
  const vehicles = spaces.length ? await read("hoa_vehicles", "id", { organization: { _eq: orgId }, space: { _nnull: true } }) : [];
  const counts: [string, any[]][] = [["hoa_space_assignments", assignments], ["hoa_vehicles.space", vehicles], ["hoa_spaces", spaces], ["hoa_space_maps", maps], ["hoa_space_types", types]];
  for (const [k, rows] of counts) if (rows.length) out[k] = rows.length;
  if (dry) return out;
  const del = async (collection: string, rows: any[]) => {
    if (rows.length) await dx(`/items/${collection}`, { method: "DELETE", body: JSON.stringify(rows.map((r) => String(r.id))) });
  };
  await del("hoa_space_assignments", assignments);
  if (vehicles.length) await dx("/items/hoa_vehicles", { method: "PATCH", body: JSON.stringify({ keys: vehicles.map((v: any) => String(v.id)), data: { space: null } }) });
  await del("hoa_spaces", spaces);
  await del("hoa_space_maps", maps);
  await removeMapFiles(dx, orgId, maps.map((m: any) => m.image));
  await del("hoa_space_types", types);
  return out;
}
