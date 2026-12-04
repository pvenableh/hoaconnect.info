/**
 * Who runs and sees spaces, and what a member receives of them
 * (docs/spec-spaces.md, "Who may do what"; Decided 2, 6, 8).
 */
import { describe, expect, it } from "vitest";
import {
  canRunSpaces,
  canSeeMap,
  canSeeSpace,
  canSeeSpaceHistory,
  canSeeSpaces,
  currentUnitIds,
  isCurrentUnitLink,
  mapSpacesForViewer,
  memberMapIds,
  spaceForViewer,
  spaceViewerOf,
  type SpaceUnitLink,
  type SpaceViewer,
} from "#core/shared/spaces/access";
import { emptyRoleContext, type RoleContext } from "#core/shared/roles/role-context";
import type { SpaceRow } from "#core/shared/spaces/records";
import { HELPER_AREA_COPY } from "#core/shared/roles/helper-area-copy";
import { HELPER_AREA_KEYS } from "#core/shared/roles/area-grants";
import { AREAS, MANAGER_GRANT_KEYS } from "#core/shared/transition/grants";

const NOW = new Date("2026-12-04T15:00:00Z");

function ctx(over: Partial<RoleContext> & { spaces?: boolean } = {}): RoleContext {
  const base = emptyRoleContext("org");
  const { spaces, ...rest } = over;
  return {
    ...base,
    membershipId: "member-x",
    active: true,
    residency: "owner",
    ...rest,
    hats: { ...base.hats, ...(rest.hats ?? {}) },
    areas: spaces ? { ...base.areas, spaces: { canWork: true, isNotified: false } } : base.areas,
  };
}

const owner = (unit: string, end_date: string | null = null): SpaceUnitLink => ({ unit_id: unit, member_type: "owner", end_date });
const tenant = (unit: string, end_date: string | null = null): SpaceUnitLink => ({ unit_id: { id: unit } as unknown, member_type: "tenant", end_date });
const v = (c: RoleContext, links: SpaceUnitLink[] = []): SpaceViewer => spaceViewerOf(c, "user-x", links, NOW);

const OWNER = v(ctx(), [owner("u1")]);
const OWNER_AWAY = v(ctx({ residency: "none" }), [owner("u1")]); // owns, lives elsewhere
const PAST_OWNER = v(ctx(), [owner("u1", "2026-06-30")]);
const TENANT = v(ctx({ residency: "tenant" }), [tenant("u2", "2027-05-31")]);
const ENDED_TENANT = v(ctx({ residency: "tenant" }), [tenant("u2", "2026-11-30")]);
const BOARD = v(ctx({ residency: "none", hats: { board: true, manager: false, admin: false } }));
const ADMIN = v(ctx({ hats: { board: false, manager: false, admin: true } }));
const MANAGER_NO_GRANT = v(ctx({ residency: "none", hats: { board: false, manager: true, admin: false } }));
const MANAGER_SPACES = v(ctx({ residency: "none", hats: { board: false, manager: true, admin: false }, spaces: true }));
const HELPER_SPACES = v(ctx({ residency: "tenant", spaces: true }), [tenant("u3")]);
const PENDING = v(ctx({ active: false }), [owner("u1")]);
const INACTIVE_TENANT = v(ctx({ active: false, residency: "tenant" }), [tenant("u2")]);
const PENDING_ADMIN = v(ctx({ active: false, residency: "none", hats: { board: false, manager: false, admin: true } }));

const P14: SpaceRow = {
  id: "s14", label: "P-14", type: { id: "t-parking", label: "Parking space" }, map: "m1", pin_x: "0.250000", pin_y: "0.500000",
  status: "assigned", current_unit: "u1", notes: "EV charger", member_note: "Fob opens the left gate",
};
const P15: SpaceRow = { id: "s15", label: "P-15", type: "t-parking", map: { id: "m1" }, pin_x: 0.3, pin_y: 0.5, status: "assigned", current_unit: "u2", notes: "Low clearance" };
const P16: SpaceRow = { id: "s16", label: "P-16", type: "t-parking", map: "m1", pin_x: 0.35, pin_y: 0.5, status: "available", current_unit: null };
const L7: SpaceRow = { id: "l7", label: "Locker 7", type: "t-storage", map: "m2", grid_row: 1, grid_column: 7, status: "assigned", current_unit: "u9" };
const UNPLACED: SpaceRow = { id: "s99", label: "P-99", map: "m1", status: "out_of_service" };
const NO_MAP: SpaceRow = { id: "s50", label: "Bike 1", map: null, status: "assigned", current_unit: "u2" };

describe("the spaces area", () => {
  it("is an area with its gate, grantable to a manager and a helper", () => {
    expect(AREAS.find((a) => a.key === "spaces")).toEqual({ key: "spaces", label: "Spaces", gate: "core/server/utils/space-access.ts" });
    expect(MANAGER_GRANT_KEYS).toContain("spaces");
    expect(HELPER_AREA_KEYS).toContain("spaces");
    expect(HELPER_AREA_COPY.spaces.desc).toBe("Assign parking, storage and other spaces, and keep their maps.");
  });

  it("resolves in the role context", () => {
    expect(emptyRoleContext("org").areas.spaces).toEqual({ canWork: false, isNotified: false });
  });
});

describe("who runs spaces", () => {
  it("admin, a board seat, and whoever works the area", () => {
    for (const r of [ADMIN, BOARD, MANAGER_SPACES, HELPER_SPACES, PENDING_ADMIN]) expect(canRunSpaces(r)).toBe(true);
    for (const r of [OWNER, TENANT, MANAGER_NO_GRANT, PENDING]) expect(canRunSpaces(r)).toBe(false);
  });

  it("runners see every space and the history", () => {
    for (const s of [P14, P15, P16, L7, UNPLACED]) expect(canSeeSpace(s, MANAGER_SPACES)).toBe(true);
    expect(canSeeSpaceHistory(BOARD)).toBe(true);
    expect(canSeeSpaceHistory(OWNER)).toBe(false);
    expect(canSeeMap("m2", [P14], ADMIN)).toBe(true);
  });

  it("a runner receives the whole row, notes included", () => {
    expect(spaceForViewer(P15, ADMIN)).toEqual({ kind: "full", space: P15 });
  });
});

describe("current occupancy", () => {
  it("counts an owner or tenant link with no end or an end ahead", () => {
    expect(isCurrentUnitLink(owner("u1"), NOW)).toBe(true);
    expect(isCurrentUnitLink(tenant("u2", "2027-01-01"), NOW)).toBe(true);
    expect(isCurrentUnitLink(tenant("u2", "2026-12-01"), NOW)).toBe(false);
    expect(isCurrentUnitLink({ unit_id: "u1", member_type: null }, NOW)).toBe(true);
    expect(isCurrentUnitLink({ unit_id: "u1", member_type: "guest" }, NOW)).toBe(false);
    expect(currentUnitIds([owner("u1"), owner("u1"), tenant("u2", "2020-01-01"), owner("u3")], NOW)).toEqual(["u1", "u3"]);
  });

  it("gives an inactive membership no units", () => {
    expect(PENDING.unitIds).toEqual([]);
    expect(OWNER.unitIds).toEqual(["u1"]);
  });
});

describe("a member", () => {
  it("an owner sees their unit's spaces, living there or not", () => {
    expect(canSeeSpace(P14, OWNER)).toBe(true);
    expect(canSeeSpace(P14, OWNER_AWAY)).toBe(true);
    expect(canSeeSpace(P15, OWNER)).toBe(false);
    expect(canSeeSpace(P16, OWNER)).toBe(false);
  });

  it("a tenant while the tenancy is current; an ended tenancy or a past owner nothing", () => {
    expect(canSeeSpace(P15, TENANT)).toBe(true);
    expect(canSeeSpace(NO_MAP, TENANT)).toBe(true);
    expect(canSeeSpace(P15, ENDED_TENANT)).toBe(false);
    expect(canSeeSpace(P14, PAST_OWNER)).toBe(false);
    expect(memberMapIds([P14, P15], PAST_OWNER)).toEqual([]);
  });

  it("receives label, type, member note and place of their own, never the board's notes", () => {
    const view = spaceForViewer(P14, OWNER);
    expect(view).toEqual({
      kind: "own",
      id: "s14",
      label: "P-14",
      type: { id: "t-parking", label: "Parking space" },
      member_note: "Fob opens the left gate",
      map: "m1",
      unit: "u1",
      placement: { kind: "pin", x: 0.25, y: 0.5 },
    });
    expect(JSON.stringify(view)).not.toContain("EV charger");
  });

  it("opens only the maps holding one of their spaces", () => {
    const all = [P14, P15, P16, L7, NO_MAP];
    expect(memberMapIds(all, OWNER)).toEqual(["m1"]);
    expect(canSeeMap("m1", all, OWNER)).toBe(true);
    expect(canSeeMap("m2", all, OWNER)).toBe(false);
    expect(memberMapIds(all, TENANT)).toEqual(["m1"]);
  });
});

describe("other spaces on the map: blank shapes (Decided 2)", () => {
  it("are drawn with no id, label, status, unit, type or notes", () => {
    for (const s of [P15, P16]) {
      const view = spaceForViewer(s, OWNER);
      expect(view?.kind).toBe("shape");
      expect(Object.keys(view!).sort()).toEqual(["kind", "map", "placement"]);
      const text = JSON.stringify(view);
      for (const leak of [s.id, s.label, "assigned", "available", "u2", "t-parking", "Low clearance"]) {
        expect(text).not.toContain(String(leak));
      }
    }
    expect(spaceForViewer(L7, OWNER)).toEqual({ kind: "shape", map: "m2", placement: { kind: "cell", row: 1, column: 7 } });
  });

  it("a space with no place has no shape to draw", () => {
    expect(spaceForViewer(UNPLACED, OWNER)).toBeNull();
    expect(spaceForViewer(NO_MAP, OWNER)).toBeNull();
  });

  it("a map for a member is their pins and the blank shapes, nothing else", () => {
    const views = mapSpacesForViewer([P14, P15, P16, UNPLACED], OWNER);
    expect(views.map((x) => x.kind)).toEqual(["own", "shape", "shape"]);
    expect(views.filter((x) => x.kind === "own")).toHaveLength(1);
  });
});

describe("pending and inactive", () => {
  it("see nothing at all", () => {
    for (const r of [PENDING, INACTIVE_TENANT]) {
      expect(canSeeSpaces(r)).toBe(false);
      expect(canSeeSpace(P14, r)).toBe(false);
      expect(canSeeSpace(P15, r)).toBe(false);
      expect(spaceForViewer(P14, r)).toBeNull();
      expect(spaceForViewer(P15, r)).toBeNull();
      expect(mapSpacesForViewer([P14, P15, P16], r)).toEqual([]);
    }
  });

  it("an active member, a runner and a pending admin may use the pages", () => {
    for (const r of [OWNER, TENANT, ENDED_TENANT, ADMIN, PENDING_ADMIN]) expect(canSeeSpaces(r)).toBe(true);
  });
});
