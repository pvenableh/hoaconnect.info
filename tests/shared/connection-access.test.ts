/**
 * Who may set up connections and who may see what they read
 * (docs/spec-connections.md, "Who sees what"; Decided 3).
 */
import { describe, expect, it } from "vitest";
import {
  NO_CONNECTION_VIEWER,
  canSeeConnectionData,
  canSetUpConnections,
  connectionViewerOf,
  knowsOfConnections,
  type ConnectionViewer,
} from "#core/shared/connections/access";
import { emptyRoleContext, type RoleContext } from "#core/shared/roles/role-context";
import { HELPER_AREA_COPY } from "#core/shared/roles/helper-area-copy";
import { HELPER_AREA_KEYS } from "#core/shared/roles/area-grants";
import { AREAS, GRANT_PRESETS, MANAGER_GRANT_KEYS } from "#core/shared/transition/grants";

function ctx(over: Partial<RoleContext> & { security?: boolean; otherArea?: boolean } = {}): RoleContext {
  const base = emptyRoleContext("org");
  const { security, otherArea, ...rest } = over;
  let areas = base.areas;
  if (security) areas = { ...areas, security: { canWork: true, isNotified: false } };
  if (otherArea) areas = { ...areas, pages: { canWork: true, isNotified: false } };
  return {
    ...base,
    membershipId: "member-x",
    active: true,
    residency: "owner",
    ...rest,
    hats: { ...base.hats, ...(rest.hats ?? {}) },
    areas,
  };
}

const NO_HATS = { board: false, manager: false, admin: false };

const personas: [string, ConnectionViewer, { setUp: boolean; see: boolean }][] = [
  ["admin", connectionViewerOf(ctx({ residency: "none", hats: { ...NO_HATS, admin: true } })), { setUp: true, see: true }],
  ["admin who is also a resident", connectionViewerOf(ctx({ hats: { ...NO_HATS, admin: true } })), { setUp: true, see: true }],
  ["security helper", connectionViewerOf(ctx({ residency: "tenant", security: true })), { setUp: false, see: true }],
  ["manager with the security grant", connectionViewerOf(ctx({ residency: "none", hats: { ...NO_HATS, manager: true }, security: true })), { setUp: false, see: true }],
  ["manager without it", connectionViewerOf(ctx({ residency: "none", hats: { ...NO_HATS, manager: true } })), { setUp: false, see: false }],
  ["board seat without the area", connectionViewerOf(ctx({ hats: { ...NO_HATS, board: true } })), { setUp: false, see: false }],
  ["board seat with the area", connectionViewerOf(ctx({ hats: { ...NO_HATS, board: true }, security: true })), { setUp: false, see: true }],
  ["helper of another area", connectionViewerOf(ctx({ otherArea: true })), { setUp: false, see: false }],
  ["owner", connectionViewerOf(ctx()), { setUp: false, see: false }],
  ["tenant", connectionViewerOf(ctx({ residency: "tenant" })), { setUp: false, see: false }],
  ["pending member", connectionViewerOf(ctx({ active: false })), { setUp: false, see: false }],
  ["pending admin", connectionViewerOf(ctx({ active: false, hats: { ...NO_HATS, admin: true } })), { setUp: false, see: false }],
  ["inactive security helper", connectionViewerOf(ctx({ active: false, security: true })), { setUp: false, see: false }],
  ["signed in, no membership here", connectionViewerOf(emptyRoleContext("org")), { setUp: false, see: false }],
  ["signed out", connectionViewerOf(null), { setUp: false, see: false }],
];

describe("who sets up and who sees", () => {
  it.each(personas)("%s", (_name, viewer, want) => {
    expect(canSetUpConnections(viewer)).toBe(want.setUp);
    expect(canSeeConnectionData(viewer)).toBe(want.see);
    // Whoever may do neither learns nothing: every route answers 404.
    expect(knowsOfConnections(viewer)).toBe(want.setUp || want.see);
  });

  it("only admins set up: everyone who sets up also sees", () => {
    for (const [, v] of personas) if (canSetUpConnections(v)) expect(canSeeConnectionData(v)).toBe(true);
  });

  it("no session is nobody", () => {
    expect(connectionViewerOf(null)).toEqual(NO_CONNECTION_VIEWER);
  });
});

describe("the security area", () => {
  it("is an area with its gate file", () => {
    const area = AREAS.find((a) => a.key === "security");
    expect(area?.gate).toBe("core/server/utils/security-access.ts");
    expect(MANAGER_GRANT_KEYS).toContain("security");
  });

  it("can be held by a helper or committee, with its copy", () => {
    expect(HELPER_AREA_KEYS).toContain("security");
    expect(HELPER_AREA_COPY.security.desc).toBe("See door activity and camera snapshots. Every photo you open is logged.");
  });

  it("is not in Day-to-day management, and is in Full service", () => {
    const preset = (k: string) => GRANT_PRESETS.find((p) => p.key === k)!;
    expect(preset("standard").grants.security).toBe(false);
    expect(preset("full_service").grants.security).toBe(true);
  });
});
