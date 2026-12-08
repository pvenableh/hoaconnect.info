/**
 * An in-memory community for the spaces routes (docs/spec-spaces.md): an
 * admin, a board seat, a `spaces` helper, an owner of ONE unit (101, one
 * space) next to a neighbour whose unit (102) holds several, that unit's
 * current tenant and a past tenant, a pending member, an outsider, and a
 * second community.
 *
 * Runs on the ideas fixture's small Directus (ideas-db.ts: filters, dotted
 * fields, counts, creates with duplicate ids refused); this adds the space
 * collections' relations and a role context that knows the `spaces` area.
 *
 *   map-plan  floor plan (image FILE.plan): P-1 (101), P-2, P-3 (102), P-9
 *             (free, pinned), P-10 (on it, not placed)
 *   map-grid  grid 2 × 4: L-1 (102) at 1·1, L-2 (free) at 1·2
 *   map-side  floor plan: P-20 (103), nobody else's
 *   (none)    Bike 1: out of service, with an ended assignment
 *
 * Vehicles (hoa_vehicles.space): 101's Honda on P-1; 102's Tesla on P-2 and
 * its archived Volvo on P-3; 102's Saab still pointing at P-1, 101's space
 * (a stale link: it must show nowhere); 103's Mini on no space.
 */
import { vi } from "vitest";
import { RELATIONS, readSpec, stubIdeaGlobals, type IdeaState } from "./ideas-db";

export { ev, sdkMock, JPEG_BYTES } from "./ideas-db";

export const ORG = "org-1";
export const OTHER = "org-2";

Object.assign(RELATIONS, {
  hoa_spaces: { organization: "hoa_organizations", type: "hoa_space_types", map: "hoa_space_maps", current_unit: "hoa_units" },
  hoa_space_maps: { organization: "hoa_organizations", image: "directus_files" },
  hoa_space_types: { organization: "hoa_organizations" },
  hoa_space_assignments: { space: "hoa_spaces", unit: "hoa_units", assigned_by: "directus_users", ended_by: "directus_users" },
  hoa_units: { organization: "hoa_organizations" },
  hoa_member_units: { unit_id: "hoa_units", member_id: "hoa_members" },
  hoa_members: { user: "directus_users", organization: "hoa_organizations" },
  hoa_vehicles: { space: "hoa_spaces", unit_id: "hoa_units", organization: "hoa_organizations", member_id: "hoa_members" },
});

export interface SpaceWho {
  userId: string | null;
  memberId: string | null;
  first_name?: string;
  last_name?: string;
  status: "active" | "pending" | "inactive" | null;
  admin?: boolean;
  board?: boolean;
  spaces?: boolean;
}

export const WHO = {
  admin: { userId: "uAd", memberId: "mAd", first_name: "Al", last_name: "Admin", status: "active", admin: true },
  board: { userId: "uBd", memberId: "mBd", first_name: "Bea", last_name: "Board", status: "active", board: true },
  helper: { userId: "uS", memberId: "mS", first_name: "Sam", last_name: "Spaces", status: "active", spaces: true },
  /** Owns 101: one space, P-1. */
  owner: { userId: "uO", memberId: "mO", first_name: "Olga", last_name: "Owner", status: "active" },
  /** Owns 102: P-2, P-3 and L-1. */
  neighbour: { userId: "uN", memberId: "mN", first_name: "Ned", last_name: "Next", status: "active" },
  /** Rents 102 now. */
  tenant: { userId: "uT", memberId: "mT", first_name: "Ty", last_name: "Tran", status: "active" },
  /** Rented 102 until last month. */
  pastTenant: { userId: "uPT", memberId: "mPT", first_name: "Pia", last_name: "Past", status: "active" },
  /** Owns 103 (P-20, alone on map-side). */
  side: { userId: "uSd", memberId: "mSd", first_name: "Sid", last_name: "Side", status: "active" },
  /** A plain active member with no unit. */
  plain: { userId: "uP", memberId: "mP", first_name: "Pat", last_name: "Plain", status: "active" },
  pending: { userId: "uPe", memberId: "mPe", first_name: "Pen", last_name: "Ding", status: "pending" },
  outsider: { userId: "uX", memberId: null, status: null },
  nobody: { userId: null, memberId: null, status: null },
} satisfies Record<string, SpaceWho>;

const uuidOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const FILE = { plan: uuidOf(801), foreignPlan: uuidOf(802), loose: uuidOf(803), sidePlan: uuidOf(804) };

export function spacesDb(): Record<string, any[]> {
  const people = Object.values(WHO as Record<string, SpaceWho>).filter((w) => w.userId);
  const link = (id: string, member: string, unit: string, member_type: string | null, end_date: string | null = null) => ({
    id, member_id: member, unit_id: unit, member_type, end_date, status: "published",
  });
  const space = (id: string, label: string, extra: Record<string, unknown>) => ({
    id, organization: ORG, label, type: "t-park", map: null, pin_x: null, pin_y: null, grid_row: null, grid_column: null,
    status: "available", current_unit: null, notes: null, member_note: null, sort: 0, ...extra,
  });
  return {
    directus_users: people.map((w) => ({ id: w.userId, first_name: w.first_name ?? null, last_name: w.last_name ?? null })),
    hoa_members: people
      .filter((w) => w.memberId)
      .map((w) => ({ id: w.memberId, user: w.userId, organization: ORG, status: w.status })),
    hoa_organizations: [
      { id: ORG, slug: "oak", timezone: "America/New_York" },
      { id: OTHER, slug: "elm", timezone: "America/Los_Angeles" },
    ],
    hoa_units: [
      { id: "u101", organization: ORG, unit_number: "101", status: "active" },
      { id: "u102", organization: ORG, unit_number: "102", status: "active" },
      { id: "u103", organization: ORG, unit_number: "103", status: "active" },
      { id: "u104", organization: ORG, unit_number: "104", status: "inactive" },
      { id: "uF1", organization: OTHER, unit_number: "F1", status: "active" },
    ],
    hoa_member_units: [
      link("l-o", "mO", "u101", "owner"),
      link("l-n", "mN", "u102", "owner"),
      link("l-t", "mT", "u102", "tenant"),
      link("l-pt", "mPT", "u102", "tenant", "2026-11-01T00:00:00.000Z"),
      link("l-sd", "mSd", "u103", "owner"),
      link("l-pe", "mPe", "u101", "owner"),
    ],
    hoa_space_types: [
      { id: "t-park", organization: ORG, label: "Parking space", icon: "square-parking", sort: 1, archived: false },
      { id: "t-store", organization: ORG, label: "Storage locker", icon: "archive", sort: 2, archived: false },
      { id: "t-old", organization: ORG, label: "Carport", icon: "car", sort: 3, archived: true },
      { id: "t-foreign", organization: OTHER, label: "Theirs", icon: "bike", sort: 1, archived: false },
    ],
    hoa_space_maps: [
      { id: "map-plan", organization: ORG, title: "Garage P1", kind: "floor_plan", image: FILE.plan, width: 2400, height: 1200, grid_rows: null, grid_columns: null, sort: 1 },
      { id: "map-grid", organization: ORG, title: "Lockers", kind: "grid", image: null, width: null, height: null, grid_rows: 2, grid_columns: 4, sort: 2 },
      { id: "map-side", organization: ORG, title: "Side lot", kind: "floor_plan", image: FILE.sidePlan, width: 800, height: 600, grid_rows: null, grid_columns: null, sort: 3 },
      { id: "map-foreign", organization: OTHER, title: "Theirs", kind: "floor_plan", image: FILE.foreignPlan, width: 800, height: 600, grid_rows: null, grid_columns: null, sort: 1 },
    ],
    hoa_spaces: [
      space("s-p1", "P-1", { map: "map-plan", pin_x: "0.100000", pin_y: "0.200000", status: "assigned", current_unit: "u101", member_note: "Left gate", notes: "EV charger", sort: 1 }),
      space("s-p2", "P-2", { map: "map-plan", pin_x: "0.300000", pin_y: "0.200000", status: "assigned", current_unit: "u102", member_note: "Neighbour's note", notes: "Low clearance", sort: 2 }),
      space("s-p3", "P-3", { map: "map-plan", pin_x: "0.500000", pin_y: "0.200000", status: "assigned", current_unit: "u102", sort: 3 }),
      space("s-p9", "P-9", { map: "map-plan", pin_x: "0.700000", pin_y: "0.800000", sort: 4 }),
      space("s-p10", "P-10", { map: "map-plan", sort: 5 }),
      space("s-l1", "L-1", { type: "t-store", map: "map-grid", grid_row: 1, grid_column: 1, status: "assigned", current_unit: "u102", sort: 6 }),
      space("s-l2", "L-2", { type: "t-store", map: "map-grid", grid_row: 1, grid_column: 2, sort: 7 }),
      space("s-p20", "P-20", { map: "map-side", pin_x: "0.5", pin_y: "0.5", status: "assigned", current_unit: "u103", sort: 8 }),
      space("s-bike", "Bike 1", { type: "t-old", status: "out_of_service", sort: 9 }),
      { ...space("s-foreign", "P-1", { map: "map-foreign", pin_x: "0.1", pin_y: "0.1", status: "assigned", current_unit: "uF1" }), organization: OTHER, type: "t-foreign" },
    ],
    hoa_space_assignments: [
      { id: "a-p1", space: "s-p1", organization: ORG, unit: "u101", unit_number: "101", starts_on: "2026-01-15", ends_on: null, note: null, assigned_by: "uAd" },
      { id: "a-p2", space: "s-p2", organization: ORG, unit: "u102", unit_number: "102", starts_on: "2025-06-01", ends_on: null, note: null, assigned_by: "uAd" },
      { id: "a-p3", space: "s-p3", organization: ORG, unit: "u102", unit_number: "102", starts_on: "2025-06-01", ends_on: null, note: null, assigned_by: "uAd" },
      { id: "a-l1", space: "s-l1", organization: ORG, unit: "u102", unit_number: "102", starts_on: "2025-07-01", ends_on: null, note: null, assigned_by: "uAd" },
      { id: "a-p20", space: "s-p20", organization: ORG, unit: "u103", unit_number: "103", starts_on: "2026-03-01", ends_on: null, note: null, assigned_by: "uAd" },
      { id: "a-bike", space: "s-bike", organization: ORG, unit: "u102", unit_number: "102", starts_on: "2024-01-01", ends_on: "2024-12-31", note: "Old rack", assigned_by: "uAd", ended_by: "uBd" },
      { id: "a-foreign", space: "s-foreign", organization: OTHER, unit: "uF1", unit_number: "F1", starts_on: "2026-01-01", ends_on: null, note: null },
    ],
    hoa_vehicles: [
      { id: "v-o1", organization: ORG, unit_id: "u101", member_id: "mO", space: "s-p1", status: "published", make: "Honda", model: "Fit", color: "Black", year: "2019", license_plate: "OWN-101", image: null },
      { id: "v-n1", organization: ORG, unit_id: "u102", member_id: "mN", space: "s-p2", status: "published", make: "Tesla", model: "Model 3", year: "2022", license_plate: "NBR-102", image: null },
      { id: "v-n2", organization: ORG, unit_id: "u102", member_id: "mN", space: "s-p1", status: "published", make: "Saab", model: "900", year: "1991", license_plate: "STALE-102", image: null },
      { id: "v-n3", organization: ORG, unit_id: "u102", member_id: "mT", space: "s-p3", status: "archived", make: "Volvo", model: "240", year: "1988", license_plate: "OLD-102", image: null },
      { id: "v-sd", organization: ORG, unit_id: "u103", member_id: "mSd", space: null, status: "published", make: "Mini", model: "Cooper", year: "2015", license_plate: "SIDE-103", image: null },
    ],
    directus_files: [
      { id: FILE.plan, type: "image/jpeg", description: "record-space-map", filename_download: "space-map.jpg", filesize: 5000 },
      { id: FILE.sidePlan, type: "image/jpeg", description: "record-space-map", filename_download: "space-map.jpg", filesize: 3000 },
      { id: FILE.foreignPlan, type: "image/jpeg", description: "record-space-map", filename_download: "space-map.jpg", filesize: 3000 },
      { id: FILE.loose, type: "image/jpeg", description: "record-space-map", filename_download: "space-map.jpg", filesize: 3000 },
    ],
  };
}

/** The role context resolveRoleContext would give `who` (the fields spaces read). */
export function spacesContextOf(who: SpaceWho, orgId: string) {
  const here = orgId === ORG && !!who.memberId;
  const active = here && who.status === "active";
  const admin = here && !!who.admin;
  return {
    orgId,
    membershipId: here ? who.memberId : null,
    active,
    residency: "none",
    hats: { admin, board: active && !!who.board, manager: false },
    areas: { spaces: { canWork: admin || (active && !!who.spaces), isNotified: false } },
  };
}

export type SpaceState = Omit<IdeaState, "who"> & { who: SpaceWho };

/** The ideas fixture's globals, with the spaces role context and storage folders. */
export function stubSpaceGlobals(state: SpaceState) {
  const fixture = stubIdeaGlobals(state as unknown as IdeaState);
  vi.stubGlobal("getRoleContextWith", async (_e: any, orgId: string, specs: Record<string, any>) => {
    state.requests.push("batch+context");
    const context = spacesContextOf(state.who, orgId);
    const rows = Object.fromEntries(Object.entries(specs).map(([k, spec]) => [k, readSpec(state.db, spec)]));
    return { context, allowed: context.active, rows };
  });
  vi.stubGlobal("ensureOrgStorage", async (orgId: string) => ({ rootId: `root-${orgId}`, map: { "records/spaces": `spaces-${orgId}` } }));
  return fixture;
}

/** Every string anywhere in a value, for "nothing of another unit leaks" checks. */
export function stringsIn(value: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(value);
  return out;
}

/** What another unit's spaces would show if they leaked: their labels, ids, notes, unit and status words. */
export const NEIGHBOUR_SECRETS = ["Tesla", "NBR-102", "v-n1", "Saab", "STALE-102", "v-n2", "Volvo", "OLD-102", "v-n3", "P-2", "P-3", "L-1", "s-p2", "s-p3", "s-l1", "u102", "102", "Neighbour's note", "Low clearance", "P-9", "s-p9", "P-10", "s-p10", "L-2", "s-l2", "assigned", "available", "out_of_service", "Bike 1"];
