/**
 * Who may run and see spaces, and what a member receives of them
 * (docs/spec-spaces.md, "Who may do what"; Decided 2, 6, 8).
 *
 *   run      admin, a board seat, whoever works the `spaces` area (a manager
 *            with the grant, a helper or committee holding it). Types, maps,
 *            spaces, assign, release, history, every unit's spaces.
 *   member   an ACTIVE member sees the spaces currently assigned to a unit
 *            they currently occupy: a `hoa_member_units` link (owner or
 *            tenant) with no end or an end still ahead. An owner sees their
 *            unit's spaces whether or not they live there; a tenant while the
 *            tenancy is current; a past occupant nothing.
 *   others   on a map a member may see, every other space is a blank shape:
 *            where it is, nothing else (no id, label, status, unit, type or
 *            note), and nothing to open.
 *   nothing  a pending, inactive or archived membership sees nothing (403).
 *            As for ideas, the run test ignores `active`: an admin or board
 *            seat whose membership is pending still runs spaces.
 *
 * History rows are for runners only; a member sees the start date of their
 * unit's current assignment, which the route copies onto the member view.
 *
 * Pure: no Directus, no H3. `now` is passed in.
 */
import { normalizeUnitLinkType } from "../members/residency";
import type { RoleContext } from "../roles/role-context";
import { placementOf, refId, type Placement, type SpaceRow } from "./records";

/** The caller as spaces see them, in ONE community. */
export interface SpaceViewer {
  /** Admin, board seat, or works `spaces`. */
  readonly runs: boolean;
  /** Holds an ACTIVE membership here. */
  readonly active: boolean;
  readonly userId: string | null;
  readonly memberId: string | null;
  /** The units the caller currently occupies (owner or tenant); empty unless active. */
  readonly unitIds: readonly string[];
}

/** The fields of a `hoa_member_units` row this module reads. */
export interface SpaceUnitLink {
  readonly unit_id?: unknown;
  readonly member_type?: string | null;
  readonly end_date?: string | null;
}

/**
 * Is this link a current occupancy as of `now`? No end, or an end later than
 * now (an unreadable end is kept, as residency.ts keeps it). Owner, tenant and
 * owner's representative links alike; a link with no `member_type` yet is the unit link all the same.
 */
export function isCurrentUnitLink(link: SpaceUnitLink, now: Date): boolean {
  if (link.member_type != null && normalizeUnitLinkType(link.member_type) === null) return false;
  if (!link.end_date) return true;
  const end = new Date(link.end_date).getTime();
  if (Number.isNaN(end)) return true;
  return end > now.getTime();
}

/** The units a member currently occupies, in link order, without repeats. */
export function currentUnitIds(links: readonly SpaceUnitLink[], now: Date): string[] {
  const out: string[] = [];
  for (const link of links) {
    const unit = refId(link.unit_id);
    if (unit && isCurrentUnitLink(link, now) && !out.includes(unit)) out.push(unit);
  }
  return out;
}

/**
 * The viewer from a resolved role context, the session's user, and the
 * caller's OWN `hoa_member_units` links in this community.
 */
export function spaceViewerOf(
  ctx: RoleContext,
  userId: string | null,
  links: readonly SpaceUnitLink[],
  now: Date
): SpaceViewer {
  return {
    runs: ctx.hats.admin || ctx.hats.board || ctx.areas.spaces?.canWork === true,
    active: ctx.active,
    userId: userId || null,
    memberId: ctx.membershipId,
    unitIds: ctx.active ? currentUnitIds(links, now) : [],
  };
}

/** Types, maps, spaces, assign, release, history. */
export function canRunSpaces(viewer: SpaceViewer): boolean {
  return viewer.runs;
}

/** May the viewer use the spaces pages at all? Otherwise 403. */
export function canSeeSpaces(viewer: SpaceViewer): boolean {
  return viewer.runs || viewer.active;
}

/** Is this space currently assigned to one of the viewer's units? */
export function isOwnSpace(space: Pick<SpaceRow, "current_unit">, viewer: SpaceViewer): boolean {
  const unit = refId(space.current_unit);
  return !!unit && viewer.active && viewer.unitIds.includes(unit);
}

/** May the viewer open this space? A runner any; a member their units' current ones. */
export function canSeeSpace(space: Pick<SpaceRow, "current_unit">, viewer: SpaceViewer): boolean {
  if (viewer.runs) return true;
  return isOwnSpace(space, viewer);
}

/** May the viewer see a space's history (hoa_space_assignments)? Runners only. */
export function canSeeSpaceHistory(viewer: SpaceViewer): boolean {
  return viewer.runs;
}

/**
 * The maps a member may open: those holding one of their spaces. A runner
 * sees every map, so this is only asked for members.
 */
export function memberMapIds(spaces: readonly Pick<SpaceRow, "map" | "current_unit">[], viewer: SpaceViewer): string[] {
  const out: string[] = [];
  for (const s of spaces) {
    const map = refId(s.map);
    if (map && isOwnSpace(s, viewer) && !out.includes(map)) out.push(map);
  }
  return out;
}

export function canSeeMap(mapId: string, spaces: readonly Pick<SpaceRow, "map" | "current_unit">[], viewer: SpaceViewer): boolean {
  if (viewer.runs) return true;
  return memberMapIds(spaces, viewer).includes(mapId);
}

// ── What leaves the server ──────────────────────────────────────────────────

/** A space for whoever runs spaces: the row as read. */
export interface RunnerSpaceView<T extends SpaceRow = SpaceRow> {
  readonly kind: "full";
  readonly space: T;
}

/** A space of the member's own unit: what they may know of it. Never `notes`. */
export interface OwnSpaceView {
  readonly kind: "own";
  readonly id: string | null;
  readonly label: string | null;
  readonly type: unknown;
  readonly member_note: string | null;
  readonly map: string | null;
  readonly unit: string | null;
  readonly placement: Placement;
}

/** Another space on a map the member sees: where it is drawn, and nothing else. */
export interface BlankSpaceView {
  readonly kind: "shape";
  readonly map: string;
  readonly placement: Placement;
}

export type SpaceView<T extends SpaceRow = SpaceRow> = RunnerSpaceView<T> | OwnSpaceView | BlankSpaceView;

/**
 * What the viewer receives of one space, or null for nothing at all.
 *
 *   runner          the row
 *   own space       label, type, member note, map, unit, placement
 *   other, placed   a blank shape: its map and placement only (Decided 2)
 *   other, not on   nothing: a space on no map, or not placed, has no shape
 *     a map         to draw
 *   inactive        nothing
 *
 * Only call this for spaces on a map the member may see (`canSeeMap`); for
 * the list routes, `canSeeSpace` filters first and no blank shape is listed.
 */
export function spaceForViewer<T extends SpaceRow>(space: T, viewer: SpaceViewer): SpaceView<T> | null {
  if (viewer.runs) return { kind: "full", space };
  if (!viewer.active) return null;
  if (isOwnSpace(space, viewer)) {
    return {
      kind: "own",
      id: space.id ?? null,
      label: space.label ?? null,
      type: space.type ?? null,
      member_note: space.member_note ?? null,
      map: refId(space.map),
      unit: refId(space.current_unit),
      placement: placementOf(space),
    };
  }
  const map = refId(space.map);
  const placement = placementOf(space);
  if (!map || placement.kind === "none") return null;
  return { kind: "shape", map, placement };
}

/** Every space of one map for the viewer: their own and the blank shapes, nothing else. */
export function mapSpacesForViewer<T extends SpaceRow>(spaces: readonly T[], viewer: SpaceViewer): SpaceView<T>[] {
  const out: SpaceView<T>[] = [];
  for (const s of spaces) {
    const v = spaceForViewer(s, viewer);
    if (v) out.push(v);
  }
  return out;
}
