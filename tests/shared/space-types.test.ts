/**
 * Space types and the label, placement and delete rules of a space
 * (docs/spec-spaces.md, "The records"; Decided 5).
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SPACE_TYPES,
  DEFAULT_SPACE_TYPE_ICON,
  SPACE_TYPE_ICONS,
  SPACE_TYPE_REFUSAL_TEXT,
  checkSpaceTypeIcon,
  checkSpaceTypeLabel,
  decideSpaceTypeAdd,
  decideSpaceTypeDelete,
  decideSpaceTypeUnarchive,
  offeredSpaceTypes,
  planSpaceTypeSeed,
  spaceTypeAllowed,
  spaceTypeIconOf,
  spaceTypeLabelOf,
  type SpaceTypeRow,
} from "#core/shared/spaces/types";
import {
  MAX_ACTIVE_SPACE_TYPES,
  assignmentName,
  cellClashes,
  checkMapTitle,
  checkPlacement,
  checkSpaceLabel,
  checkSpaceMemberNote,
  checkSpaceNotes,
  decideSpaceDelete,
  decideStatusEdit,
  spaceSheetActions,
  isGridSize,
  isPinShare,
  migratedSpaceName,
  placementOf,
  typeSeedName,
} from "#core/shared/spaces/records";
import { migratedSpaceId, spaceAssignmentId, spaceTypeSeedId, spaceUuid } from "#core/server/utils/space-ids";
import { ideaUuid } from "#core/server/utils/idea-ids";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const type = (id: string, label: string, over: Partial<SpaceTypeRow> = {}): SpaceTypeRow => ({ id, label, archived: false, ...over });

describe("the default types", () => {
  it("are the spec's three, with stable keys and icons", () => {
    expect(DEFAULT_SPACE_TYPES).toEqual([
      { key: "parking", label: "Parking space", icon: "square-parking" },
      { key: "storage", label: "Storage locker", icon: "archive" },
      { key: "bike", label: "Bike storage", icon: "bike" },
    ]);
    for (const t of DEFAULT_SPACE_TYPES) expect(SPACE_TYPE_ICONS).toContain(t.icon);
  });

  it("are seeded only for a community that has none, archived ones counting", () => {
    const rows = planSpaceTypeSeed(ORG_A, []);
    expect(rows.map((r) => [r.key, r.label, r.icon, r.sort, r.organization, r.archived])).toEqual([
      ["parking", "Parking space", "square-parking", 1, ORG_A, false],
      ["storage", "Storage locker", "archive", 2, ORG_A, false],
      ["bike", "Bike storage", "bike", 3, ORG_A, false],
    ]);
    expect(planSpaceTypeSeed(ORG_A, [type("t1", "Garage", { archived: true })])).toEqual([]);
    expect(planSpaceTypeSeed("", [])).toEqual([]);
  });

  it("get deterministic ids per community, so two first reads write one set", () => {
    const a1 = planSpaceTypeSeed(ORG_A, []).map((r) => spaceTypeSeedId(r.seedName));
    const a2 = planSpaceTypeSeed(ORG_A, []).map((r) => spaceTypeSeedId(r.seedName));
    const b = planSpaceTypeSeed(ORG_B, []).map((r) => spaceTypeSeedId(r.seedName));
    expect(a1).toEqual(a2);
    expect(new Set([...a1, ...b]).size).toBe(6);
    for (const id of a1) expect(id).toMatch(UUID);
  });

  it("pins the names the ids are made from", () => {
    expect(typeSeedName(ORG_A, "parking")).toBe(`space-type:${ORG_A}:parking`);
    expect(assignmentName("s1", "2026-12-04")).toBe("space-assignment:s1:2026-12-04");
    expect(assignmentName("s1", "2026-12-04", 1)).toBe("space-assignment:s1:2026-12-04:1");
    expect(migratedSpaceName(ORG_A, "  P-14 ")).toBe(`space-migrated:${ORG_A}:p-14`);
  });

  it("makes ids in a namespace of its own", () => {
    expect(spaceUuid("x")).not.toBe(ideaUuid("x"));
    expect(spaceAssignmentId("s1", "2026-12-04")).toBe(spaceAssignmentId("s1", "2026-12-04", 0));
    expect(spaceAssignmentId("s1", "2026-12-04")).not.toBe(spaceAssignmentId("s1", "2026-12-04", 1));
    expect(spaceAssignmentId("s1", "2026-12-04")).not.toBe(spaceAssignmentId("s1", "2026-12-05"));
    expect(migratedSpaceId(ORG_A, "P-14")).toBe(migratedSpaceId(ORG_A, " p-14"));
  });
});

describe("type labels and icons", () => {
  const list = [type("t1", "Parking space"), type("t2", "Old lockers", { archived: true })];

  it("trims, collapses and limits a label", () => {
    expect(checkSpaceTypeLabel("  EV   bay ", list)).toEqual({ ok: true, label: "EV bay" });
    expect(checkSpaceTypeLabel("   ", list)).toEqual({ ok: false, reason: "empty" });
    expect(checkSpaceTypeLabel("x".repeat(61), list)).toEqual({ ok: false, reason: "too_long" });
  });

  it("is unique with case ignored, archived ones included, but not against itself", () => {
    expect(checkSpaceTypeLabel("parking SPACE", list)).toEqual({ ok: false, reason: "duplicate" });
    expect(checkSpaceTypeLabel("old lockers", list)).toEqual({ ok: false, reason: "duplicate" });
    expect(checkSpaceTypeLabel("Parking Space", list, "t1")).toEqual({ ok: true, label: "Parking Space" });
  });

  it("takes an icon from the short list, or none", () => {
    expect(checkSpaceTypeIcon("bike")).toEqual({ ok: true, icon: "bike" });
    expect(checkSpaceTypeIcon(null)).toEqual({ ok: true, icon: null });
    expect(checkSpaceTypeIcon("rocket")).toEqual({ ok: false, reason: "bad_icon" });
    expect(spaceTypeIconOf({ icon: "rocket" })).toBe(DEFAULT_SPACE_TYPE_ICON);
    expect(spaceTypeIconOf({ icon: "archive" })).toBe("archive");
    expect(spaceTypeLabelOf(null)).toBe("Space");
  });

  it("adds within the active limit", () => {
    expect(decideSpaceTypeAdd({ label: "EV bay", icon: "zap" }, list)).toEqual({ ok: true, label: "EV bay", icon: "zap" });
    expect(decideSpaceTypeAdd({ label: "EV bay", icon: "nope" }, list)).toEqual({ ok: false, reason: "bad_icon" });
    const full = Array.from({ length: MAX_ACTIVE_SPACE_TYPES }, (_, i) => type(`t${i}`, `Type ${i}`));
    expect(decideSpaceTypeAdd({ label: "One more" }, full)).toEqual({ ok: false, reason: "too_many" });
    expect(decideSpaceTypeUnarchive("tX", [...full, type("tX", "Gone", { archived: true })])).toEqual({ ok: false, reason: "too_many" });
    expect(decideSpaceTypeUnarchive("t2", list)).toEqual({ ok: true });
    expect(decideSpaceTypeUnarchive("nope", list)).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("archive vs delete", () => {
  it("deletes a type no space uses, archives one in use", () => {
    expect(decideSpaceTypeDelete(0)).toEqual({ ok: true });
    expect(decideSpaceTypeDelete(3)).toEqual({ ok: false, reason: "in_use" });
    expect(SPACE_TYPE_REFUSAL_TEXT.in_use).toMatch(/Archive/);
  });

  it("offers the active types in sort order; a space keeps its archived one", () => {
    const rows = [type("b", "B", { sort: 2 }), type("a", "A", { sort: 1 }), type("x", "X", { sort: 0, archived: true })];
    expect(offeredSpaceTypes(rows).map((t) => t.id)).toEqual(["a", "b"]);
    expect(spaceTypeAllowed("a", rows)).toBe(true);
    expect(spaceTypeAllowed("x", rows)).toBe(false);
    expect(spaceTypeAllowed("x", rows, { id: "x" })).toBe(true);
    expect(spaceTypeAllowed("other-org", rows)).toBe(false);
    expect(spaceTypeAllowed(null, rows)).toBe(true);
  });

  it("deletes a space with no history; one with history goes out of service", () => {
    expect(decideSpaceDelete(0)).toEqual({ ok: true });
    expect(decideSpaceDelete(1)).toEqual({ ok: false, reason: "has_history" });
  });

  it("the space sheet offers Delete only when the route would allow it, and one status move at a time", () => {
    expect(spaceSheetActions("available", 0)).toEqual({ outOfService: true, backInService: false, delete: true });
    expect(spaceSheetActions("available", 2)).toEqual({ outOfService: true, backInService: false, delete: false });
    expect(spaceSheetActions("out_of_service", 0)).toEqual({ outOfService: false, backInService: true, delete: true });
    expect(spaceSheetActions("out_of_service", 1)).toEqual({ outOfService: false, backInService: true, delete: false });
    expect(spaceSheetActions("assigned", 0)).toEqual({ outOfService: false, backInService: false, delete: false });
  });
});

describe("a space's label, text and status", () => {
  const spaces = [{ id: "s1", label: "P-14" }, { id: "s2", label: "Locker 7" }];

  it("is at most 40 characters and unique per community, case and spacing ignored", () => {
    expect(checkSpaceLabel(" P-15 ", spaces)).toEqual({ ok: true, label: "P-15" });
    expect(checkSpaceLabel("p-14", spaces)).toEqual({ ok: false, reason: "duplicate" });
    expect(checkSpaceLabel("locker   7", spaces)).toEqual({ ok: false, reason: "duplicate" });
    expect(checkSpaceLabel("p-14", spaces, "s1")).toEqual({ ok: true, label: "p-14" });
    expect(checkSpaceLabel("x".repeat(41), spaces)).toEqual({ ok: false, reason: "too_long" });
    expect(checkSpaceLabel("x".repeat(40), spaces).ok).toBe(true);
    expect(checkSpaceLabel("", spaces)).toEqual({ ok: false, reason: "empty" });
  });

  it("limits notes to 1 000 and the member note to 200, blanks as null", () => {
    expect(checkSpaceNotes("x".repeat(1000)).ok).toBe(true);
    expect(checkSpaceNotes("x".repeat(1001))).toEqual({ ok: false, reason: "too_long" });
    expect(checkSpaceMemberNote("x".repeat(201))).toEqual({ ok: false, reason: "too_long" });
    expect(checkSpaceMemberNote("  ")).toEqual({ ok: true, value: null });
    expect(checkMapTitle("Garage level P1")).toEqual({ ok: true, value: "Garage level P1" });
    expect(checkMapTitle("x".repeat(121))).toEqual({ ok: false, reason: "too_long" });
  });

  it("leaves `assigned` to the assignment routes, and an assigned space is released first", () => {
    expect(decideStatusEdit({ status: "available" }, "out_of_service")).toEqual({ ok: true, status: "out_of_service" });
    expect(decideStatusEdit({ status: "out_of_service" }, "available")).toEqual({ ok: true, status: "available" });
    expect(decideStatusEdit({ status: "available" }, "assigned")).toEqual({ ok: false, reason: "assign_route" });
    expect(decideStatusEdit({ status: "assigned", current_unit: "u1" }, "out_of_service")).toEqual({ ok: false, reason: "release_first" });
    expect(decideStatusEdit({ status: "available" }, "lost")).toEqual({ ok: false, reason: "bad_status" });
  });
});

describe("grids and pins", () => {
  const plan = { kind: "floor_plan" };
  const grid = { kind: "grid", grid_rows: 2, grid_columns: 14 };

  it("sizes a grid 1–40 and a pin 0–1", () => {
    expect([0, 1, 40, 41, 2.5].map(isGridSize)).toEqual([false, true, true, false, false]);
    expect([-0.01, 0, 0.5, 1, 1.01, Number.NaN].map(isPinShare)).toEqual([false, true, true, true, false, false]);
  });

  it("puts pins on floor plans and cells on grids, inside the grid", () => {
    expect(checkPlacement(plan, { kind: "pin", x: 0, y: 1 })).toEqual({ ok: true });
    expect(checkPlacement(plan, { kind: "pin", x: 1.2, y: 0 })).toEqual({ ok: false, reason: "bad_pin" });
    expect(checkPlacement(plan, { kind: "cell", row: 1, column: 1 })).toEqual({ ok: false, reason: "wrong_kind" });
    expect(checkPlacement(grid, { kind: "cell", row: 2, column: 14 })).toEqual({ ok: true });
    expect(checkPlacement(grid, { kind: "cell", row: 3, column: 1 })).toEqual({ ok: false, reason: "out_of_grid" });
    expect(checkPlacement(grid, { kind: "cell", row: 0, column: 1 })).toEqual({ ok: false, reason: "bad_cell" });
    expect(checkPlacement(grid, { kind: "pin", x: 0.5, y: 0.5 })).toEqual({ ok: false, reason: "wrong_kind" });
    expect(checkPlacement(grid, { kind: "none" })).toEqual({ ok: true });
    expect(checkPlacement({ kind: "globe" }, { kind: "none" })).toEqual({ ok: false, reason: "bad_map" });
  });

  it("allows one space per cell", () => {
    expect(cellClashes([
      { spaceId: "a", row: 1, column: 1 },
      { spaceId: "b", row: 1, column: 2 },
      { spaceId: "c", row: 1, column: 1 },
    ]).sort()).toEqual(["a", "c"]);
    expect(cellClashes([{ spaceId: "a", row: 1, column: 1 }])).toEqual([]);
  });

  it("reads a stored placement, decimals as strings included", () => {
    expect(placementOf({ pin_x: "0.250000", pin_y: 0.5 })).toEqual({ kind: "pin", x: 0.25, y: 0.5 });
    expect(placementOf({ grid_row: 2, grid_column: 3 })).toEqual({ kind: "cell", row: 2, column: 3 });
    expect(placementOf({})).toEqual({ kind: "none" });
  });
});
