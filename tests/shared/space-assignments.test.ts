/**
 * Assigning and releasing a space (docs/spec-spaces.md, "Assigning"): one
 * current per space, replace, backdating, no future dating, release clears
 * vehicles.
 */
import { describe, expect, it } from "vitest";
import {
  ASSIGN_REFUSAL_TEXT,
  assignmentRound,
  currentAssignment,
  dayBefore,
  decideAssign,
  decideRelease,
  hasOneCurrentAtMost,
  isoDate,
  type AssignmentRow,
} from "#core/shared/spaces/assignments";

const TODAY = "2026-12-04";
const free = { status: "available", current_unit: null };
const held = { status: "assigned", current_unit: "u1" };
const row = (id: string, unit: string, starts_on: string, ends_on: string | null = null): AssignmentRow => ({ id, unit, starts_on, ends_on });

describe("dates", () => {
  it("reads calendar days only", () => {
    expect(isoDate("2026-02-28")).toBe("2026-02-28");
    expect(isoDate("2026-02-30")).toBeNull();
    expect(isoDate("2026-12-04T10:00:00Z")).toBe("2026-12-04");
    expect(isoDate("tomorrow")).toBeNull();
    expect(isoDate(20261204)).toBeNull();
  });

  it("knows the day before, across months and years", () => {
    expect(dayBefore("2026-03-01")).toBe("2026-02-28");
    expect(dayBefore("2027-01-01")).toBe("2026-12-31");
  });
});

describe("one current per space", () => {
  it("finds the open row", () => {
    const rows = [row("a", "u1", "2025-01-01", "2025-06-30"), row("b", "u2", "2025-07-01")];
    expect(currentAssignment(rows)?.id).toBe("b");
    expect(hasOneCurrentAtMost(rows)).toBe(true);
    expect(hasOneCurrentAtMost([...rows, row("c", "u3", "2025-08-01")])).toBe(false);
    expect(currentAssignment([row("a", "u1", "2025-01-01", "2025-06-30")])).toBeNull();
  });

  it("refuses a second assignment while one is current", () => {
    expect(decideAssign(held, [row("a", "u1", "2026-01-01")], { unitId: "u2" }, TODAY)).toEqual({ ok: false, reason: "already_assigned" });
    // The space says assigned even if the history row is missing: still refused.
    expect(decideAssign(held, [], { unitId: "u2" }, TODAY)).toEqual({ ok: false, reason: "already_assigned" });
  });

  it("assigns a free space from today by default", () => {
    expect(decideAssign(free, [], { unitId: "u1" }, TODAY)).toEqual({
      ok: true,
      startsOn: TODAY,
      round: 0,
      end: null,
      space: { status: "assigned", current_unit: "u1" },
    });
  });

  it("refuses an out-of-service space and a missing unit", () => {
    expect(decideAssign({ status: "out_of_service" }, [], { unitId: "u1" }, TODAY)).toEqual({ ok: false, reason: "out_of_service" });
    expect(decideAssign(free, [], { unitId: "" }, TODAY)).toEqual({ ok: false, reason: "no_unit" });
  });
});

describe("replace", () => {
  const rows = [row("a", "u1", "2026-01-01")];

  it("ends the current one the day before the new start", () => {
    const d = decideAssign(held, rows, { unitId: "u2", startsOn: "2026-12-01", replace: true }, TODAY);
    expect(d).toEqual({
      ok: true,
      startsOn: "2026-12-01",
      round: 0,
      end: { id: "a", endsOn: "2026-11-30" },
      space: { status: "assigned", current_unit: "u2" },
    });
  });

  it("ends a same-day assignment on that day, never before it started", () => {
    const d = decideAssign(held, [row("a", "u1", TODAY)], { unitId: "u2", replace: true }, TODAY);
    expect(d.ok && d.end).toEqual({ id: "a", endsOn: TODAY });
    expect(d.ok && d.round).toBe(1);
  });

  it("refuses a start before the current one's, and the same unit", () => {
    expect(decideAssign(held, rows, { unitId: "u2", startsOn: "2025-12-31", replace: true }, TODAY)).toEqual({ ok: false, reason: "before_current" });
    expect(decideAssign(held, rows, { unitId: "u1", replace: true }, TODAY)).toEqual({ ok: false, reason: "same_unit" });
  });

  it("on a free space is a plain assignment", () => {
    const d = decideAssign(free, [], { unitId: "u1", replace: true }, TODAY);
    expect(d.ok && d.end).toBeNull();
  });
});

describe("backdating and future dating", () => {
  it("allows a start in the past", () => {
    const d = decideAssign(free, [], { unitId: "u1", startsOn: "2019-05-01" }, TODAY);
    expect(d.ok && d.startsOn).toBe("2019-05-01");
  });

  it("refuses a start after today, and a release after today", () => {
    expect(decideAssign(free, [], { unitId: "u1", startsOn: "2026-12-05" }, TODAY)).toEqual({ ok: false, reason: "future_date" });
    expect(decideRelease({ id: "s1", ...held }, [row("a", "u1", "2026-01-01")], [], { endsOn: "2026-12-05" }, TODAY)).toEqual({ ok: false, reason: "future_date" });
    expect(ASSIGN_REFUSAL_TEXT.future_date).toMatch(/never later/);
  });

  it("refuses a backdated start inside an earlier assignment, allows one on its last day", () => {
    const history = [row("a", "u1", "2025-01-01", "2025-06-30")];
    expect(decideAssign(free, history, { unitId: "u2", startsOn: "2025-03-01" }, TODAY)).toEqual({ ok: false, reason: "before_history" });
    expect(decideAssign(free, history, { unitId: "u2", startsOn: "2025-06-30" }, TODAY).ok).toBe(true);
  });

  it("refuses a date that is not a day", () => {
    expect(decideAssign(free, [], { unitId: "u1", startsOn: "soon" }, TODAY)).toEqual({ ok: false, reason: "bad_date" });
  });

  it("gives a same-day correction its own row id round", () => {
    const history = [row("a", "u1", TODAY, TODAY)];
    expect(assignmentRound(history, TODAY)).toBe(1);
    const d = decideAssign(free, history, { unitId: "u2" }, TODAY);
    expect(d.ok && d.round).toBe(1);
  });
});

describe("release", () => {
  const space = { id: "s1", ...held };
  const rows = [row("a", "u1", "2026-01-01")];

  it("ends the current row today, frees the space and clears its vehicles", () => {
    const vehicles = [{ id: "v1", space: "s1" }, { id: "v2", space: { id: "s1" } }, { id: "v3", space: "s9" }, { id: "v4", space: null }];
    expect(decideRelease(space, rows, vehicles, {}, TODAY)).toEqual({
      ok: true,
      end: { id: "a", endsOn: TODAY },
      space: { status: "available", current_unit: null },
      clearVehicles: ["v1", "v2"],
    });
  });

  it("may be backdated, not before the start", () => {
    const d = decideRelease(space, rows, [], { endsOn: "2026-06-30" }, TODAY);
    expect(d.ok && d.end).toEqual({ id: "a", endsOn: "2026-06-30" });
    expect(decideRelease(space, rows, [], { endsOn: "2025-12-31" }, TODAY)).toEqual({ ok: false, reason: "before_start" });
  });

  it("refuses a space that is not assigned", () => {
    expect(decideRelease({ id: "s1", ...free }, [], [], {}, TODAY)).toEqual({ ok: false, reason: "not_assigned" });
  });

  it("frees a space marked assigned with no open row", () => {
    const d = decideRelease(space, [], [{ id: "v1", space: "s1" }], {}, TODAY);
    expect(d).toEqual({ ok: true, end: null, space: { status: "available", current_unit: null }, clearVehicles: ["v1"] });
  });
});
