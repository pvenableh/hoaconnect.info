/**
 * Assigning and releasing a space (docs/spec-spaces.md, "Assigning"), as pure
 * decisions over the space and its history rows. The routes read the rows,
 * ask here, and write what the answer says.
 *
 *   one current   at most one history row per space with `ends_on` null. The
 *                 route guarantees it; the id (space, starts_on, round) stops
 *                 a double click writing two.
 *   assign        refused when the space is out of service, or already
 *                 assigned (release first), unless `replace`: then the current
 *                 row ends the day before `startsOn` (the same day when it
 *                 started that day, so no row ends before it starts).
 *   dates         `startsOn` defaults to today in the community's time zone.
 *                 Backdating is allowed (the board recording an old
 *                 arrangement), future dating is not: an assignment is current
 *                 from the moment it is written. A backdated start may not
 *                 fall before the end of the space's last finished assignment,
 *                 nor before the start of the one it replaces.
 *   release       ends the current row on `endsOn` (default today; not before
 *                 its start, not in the future), makes the space available,
 *                 clears its unit and the `space` of every vehicle on it.
 *
 * Dates are YYYY-MM-DD strings, compared as strings. Pure: no Directus, no H3,
 * no clock (`today` is passed in, from core/server/utils/org-timezone.ts).
 */
import { refId, spaceStatusOf, type SpaceRow } from "./records";

/** A `hoa_space_assignments` row as these rules read it. */
export interface AssignmentRow {
  readonly id: string;
  readonly unit?: unknown;
  readonly starts_on?: string | null;
  readonly ends_on?: string | null;
}

/** A vehicle as release reads it: its id and the space it uses. */
export interface VehicleOnSpace {
  readonly id: string;
  readonly space?: unknown;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar date as YYYY-MM-DD, or null. */
export function isoDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim().slice(0, 10);
  if (!DATE.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : null;
}

/** The day before a YYYY-MM-DD date. */
export function dayBefore(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** The current rows (ends_on null). More than one means the data broke the rule. */
export function currentAssignments<T extends AssignmentRow>(rows: readonly T[]): T[] {
  return rows.filter((r) => !r.ends_on);
}

/** The space's current row: the latest-starting open one, or null. */
export function currentAssignment<T extends AssignmentRow>(rows: readonly T[]): T | null {
  const open = currentAssignments(rows);
  if (open.length === 0) return null;
  return open.slice().sort((a, b) => String(b.starts_on ?? "").localeCompare(String(a.starts_on ?? "")))[0] ?? null;
}

/** Does the history keep the rule: at most one current row? */
export function hasOneCurrentAtMost(rows: readonly AssignmentRow[]): boolean {
  return currentAssignments(rows).length <= 1;
}

/** The last day any finished row ran to, or null when none has finished. */
export function lastEndedOn(rows: readonly AssignmentRow[]): string | null {
  let last: string | null = null;
  for (const r of rows) {
    const end = isoDate(r.ends_on);
    if (end && (!last || end > last)) last = end;
  }
  return last;
}

/**
 * The round for a new row's id (core/shared/spaces/records.ts
 * `assignmentName`): how many of the space's rows already start that day.
 */
export function assignmentRound(rows: readonly AssignmentRow[], startsOn: string): number {
  return rows.filter((r) => isoDate(r.starts_on) === startsOn).length;
}

export type AssignRefusal =
  | "bad_date"
  | "future_date"
  | "out_of_service"
  | "already_assigned"
  | "same_unit"
  | "before_current"
  | "before_history"
  | "no_unit";

export interface AssignInput {
  readonly unitId: string | null | undefined;
  /** Omitted: today. */
  readonly startsOn?: unknown;
  readonly replace?: boolean;
}

export type AssignDecision =
  | {
      readonly ok: true;
      readonly startsOn: string;
      /** The id round for the new row. */
      readonly round: number;
      /** The current row to end (replace), with its last day; null when nothing is current. */
      readonly end: { readonly id: string; readonly endsOn: string } | null;
      /** What the space row becomes. */
      readonly space: { readonly status: "assigned"; readonly current_unit: string };
    }
  | { readonly ok: false; readonly reason: AssignRefusal };

/**
 * Assign `space` to a unit. `rows` is the space's whole history. The unit is
 * checked against the community by the route (a foreign unit is a 404 there).
 */
export function decideAssign(
  space: Pick<SpaceRow, "status" | "current_unit">,
  rows: readonly AssignmentRow[],
  input: AssignInput,
  today: string
): AssignDecision {
  const unitId = input.unitId ? String(input.unitId) : "";
  if (!unitId) return { ok: false, reason: "no_unit" };
  const startsOn = input.startsOn == null || input.startsOn === "" ? today : isoDate(input.startsOn);
  if (!startsOn) return { ok: false, reason: "bad_date" };
  if (startsOn > today) return { ok: false, reason: "future_date" };
  if (spaceStatusOf(space.status) === "out_of_service") return { ok: false, reason: "out_of_service" };

  const current = currentAssignment(rows);
  const holder = refId(current?.unit) ?? refId(space.current_unit);
  let end: { id: string; endsOn: string } | null = null;
  if (current || holder || spaceStatusOf(space.status) === "assigned") {
    if (!input.replace) return { ok: false, reason: "already_assigned" };
    if (holder === unitId) return { ok: false, reason: "same_unit" };
    if (current) {
      const started = isoDate(current.starts_on);
      if (started && startsOn < started) return { ok: false, reason: "before_current" };
      const endsOn = started && dayBefore(startsOn) < started ? started : dayBefore(startsOn);
      end = { id: current.id, endsOn };
    }
  }
  const finished = lastEndedOn(rows.filter((r) => r.id !== current?.id));
  if (finished && startsOn < finished) return { ok: false, reason: "before_history" };

  return {
    ok: true,
    startsOn,
    round: assignmentRound(rows, startsOn),
    end,
    space: { status: "assigned", current_unit: unitId },
  };
}

export type ReleaseRefusal = "bad_date" | "future_date" | "not_assigned" | "before_start";

export type ReleaseDecision =
  | {
      readonly ok: true;
      /** The current row to end; null when the space said assigned but no row was open (the space is still freed). */
      readonly end: { readonly id: string; readonly endsOn: string } | null;
      readonly space: { readonly status: "available"; readonly current_unit: null };
      /** Vehicles whose `space` is cleared. */
      readonly clearVehicles: readonly string[];
    }
  | { readonly ok: false; readonly reason: ReleaseRefusal };

/**
 * Release `space`. `vehicles` are the vehicles that may point at it (the
 * route reads those with `space` = this space); every one is cleared.
 */
export function decideRelease(
  space: Pick<SpaceRow, "id" | "status" | "current_unit">,
  rows: readonly AssignmentRow[],
  vehicles: readonly VehicleOnSpace[],
  input: { readonly endsOn?: unknown },
  today: string
): ReleaseDecision {
  const endsOn = input.endsOn == null || input.endsOn === "" ? today : isoDate(input.endsOn);
  if (!endsOn) return { ok: false, reason: "bad_date" };
  if (endsOn > today) return { ok: false, reason: "future_date" };
  const current = currentAssignment(rows);
  if (!current && !refId(space.current_unit) && spaceStatusOf(space.status) !== "assigned") {
    return { ok: false, reason: "not_assigned" };
  }
  const started = isoDate(current?.starts_on);
  if (started && endsOn < started) return { ok: false, reason: "before_start" };
  const spaceId = space.id ?? null;
  return {
    ok: true,
    end: current ? { id: current.id, endsOn } : null,
    space: { status: "available", current_unit: null },
    clearVehicles: vehicles.filter((v) => spaceId && refId(v.space) === spaceId).map((v) => v.id),
  };
}

export const ASSIGN_REFUSAL_TEXT: Record<AssignRefusal | ReleaseRefusal, string> = {
  bad_date: "Give the date as a calendar day.",
  future_date: "An assignment starts and ends today or earlier, never later.",
  out_of_service: "This space is out of service. Put it back in service first.",
  already_assigned: "This space is already assigned. Release it first, or replace the assignment.",
  same_unit: "This space is already assigned to that unit.",
  before_current: "A replacement cannot start before the assignment it replaces.",
  before_history: "That date falls inside an earlier assignment of this space.",
  no_unit: "Pick the unit to assign the space to.",
  not_assigned: "This space is not assigned.",
  before_start: "An assignment cannot end before it started.",
};
