import { describe, expect, it } from "vitest";
import { emptyRoleContext, type RoleContext } from "../../core/shared/roles/role-context";
import {
  HOME_ROLE_ORDER,
  ROLE_HOMES,
  homeFor,
  homeForRoles,
  homeRoles,
  type HomeRole,
} from "../../core/shared/home/roles";
import { ROLE_TILES } from "../../core/shared/home/tiles";

function ctx(p: {
  residency?: RoleContext["residency"];
  board?: boolean;
  manager?: boolean;
  admin?: boolean;
  helps?: RoleContext["helps"];
}): RoleContext {
  const c = emptyRoleContext("org");
  c.residency = p.residency ?? "none";
  c.hats = { board: !!p.board, manager: !!p.manager, admin: !!p.admin };
  c.helps = p.helps ?? [];
  return c;
}

const ONE_HAT: Record<HomeRole, RoleContext> = {
  tenant: ctx({ residency: "tenant" }),
  owner: ctx({ residency: "owner" }),
  board: ctx({ board: true }),
  team: ctx({ helps: ["projects"] as RoleContext["helps"] }),
  manager: ctx({ manager: true }),
  admin: ctx({ admin: true }),
};

describe("home role config", () => {
  it.each(HOME_ROLE_ORDER)("%s: one hat resolves to that role, its sources and its header", (role) => {
    expect(homeRoles(ONE_HAT[role])).toEqual([role]);
    const bands = homeFor(ONE_HAT[role]);
    expect(bands.sources).toEqual(ROLE_HOMES[role].sources);
    expect(bands.header).toBe(ROLE_HOMES[role].header);
  });

  it("every role reads at least one source and has tiles to pick", () => {
    for (const role of HOME_ROLE_ORDER) {
      expect(ROLE_HOMES[role].sources.length).toBeGreaterThan(0);
      expect(ROLE_TILES[role].defaults.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("pins the plan's header actions: admin New, residents New request, the rest none", () => {
    expect(ROLE_HOMES.admin.header).toBe("new-menu");
    expect(ROLE_HOMES.owner.header).toBe("new-request");
    expect(ROLE_HOMES.tenant.header).toBe("new-request");
    for (const r of ["manager", "board", "team"] as const) expect(ROLE_HOMES[r].header).toBeNull();
  });

  it("pins the admin's sources: billing and setup first, then approvals, Decide and Do, tracking", () => {
    expect(homeFor(ctx({ admin: true })).sources).toEqual(["setup-health", "approvals", "decide-do", "ack-tracking", "form-tracking", "contracts", "project-dates"]);
  });

  it("two hats: every pair gets both sets of sources, deduped, higher priority first", () => {
    for (let i = 0; i < HOME_ROLE_ORDER.length; i++) {
      for (let j = i + 1; j < HOME_ROLE_ORDER.length; j++) {
        const [a, b] = [HOME_ROLE_ORDER[i]!, HOME_ROLE_ORDER[j]!];
        const bands = homeForRoles([b, a]); // input order must not matter
        expect(bands.roles).toEqual([a, b]);
        expect(bands.sources).toEqual([...new Set([...ROLE_HOMES[a].sources, ...ROLE_HOMES[b].sources])]);
        expect(bands.header).toBe(ROLE_HOMES[a].header ?? ROLE_HOMES[b].header);
      }
    }
  });

  it("an owner on the board gets one stack over both hats' sources, and New request", () => {
    const bands = homeFor(ctx({ residency: "owner", board: true }));
    expect(bands.roles).toEqual(["board", "owner"]);
    expect(bands.sources).toEqual(["approvals", "ack-tracking", "form-tracking", "contracts", "project-dates", "proposals", "up-next", "notices", "forms-to-sign"]);
    expect(bands.header).toBe("new-request");
  });

  it("an admin who is also a manager keeps both", () => {
    expect(homeRoles(ctx({ admin: true, manager: true }))).toEqual(["admin", "manager"]);
  });

  it("a membership with no hat and no residency holds no role", () => {
    expect(homeRoles(ctx({}))).toEqual([]);
    expect(homeRoles(null)).toEqual([]);
    expect(homeFor(emptyRoleContext("org")).sources).toEqual([]);
  });
});

// The board and admin reads (/api/org/acknowledgments/pending, /api/org/forms/pending)
// answer 403 to anyone else. A resident's home must never name a source or a tile
// that sends them, so the call is not made at all (no read, no console error).
describe("a resident's home asks nothing board-only", () => {
  const BOARD_ONLY_SOURCES = ["ack-tracking", "form-tracking", "approvals", "setup-health", "decide-do"];
  const BOARD_ONLY_TILES = ["acks-outstanding", "forms-outstanding", "signatures", "past-due", "collected"];
  for (const residency of ["owner", "tenant"] as const) {
    it(`${residency}: no tracking source, no pending-reading tile`, () => {
      const bands = homeFor(ctx({ residency }));
      expect(bands.sources.filter((s) => BOARD_ONLY_SOURCES.includes(s))).toEqual([]);
      expect(ROLE_TILES[residency].catalog.filter((k) => BOARD_ONLY_TILES.includes(k))).toEqual([]);
    });
  }
});
