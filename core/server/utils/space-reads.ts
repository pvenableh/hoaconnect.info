/**
 * The reads behind the spaces routes (docs/spec-spaces.md, "Routes"), as
 * batch specs that ride with the caller's role context: one Directus request
 * per route for the caller's standing, their own unit links, the community's
 * time zone and whatever the route reads. Directus serves requests one after
 * another, so the reads are one batch, never a chain.
 *
 * No Directus policy reads or writes a space collection: every row is read
 * with the app's token, with the community in the filter, so another
 * community's space, map or type is never found here (a 404). What a caller
 * receives is decided by core/shared/spaces/view.ts on top of access.ts.
 *
 * The member's units are only known once their links are read, and the links
 * come in the same batch as the spaces, so a route reads the community's
 * spaces whole and the view filters them. That is a few hundred rows at most,
 * and it never leaves the server unfiltered.
 */
import type { H3Event } from "h3";
import type { BatchSpec, ReadSpec } from "./directus-graphql";
import type { RoleContext } from "#core/shared/roles/role-context";
import { isCurrentUnitLink, spaceViewerOf, type SpaceUnitLink, type SpaceViewer } from "#core/shared/spaces/access";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { refId } from "#core/shared/spaces/records";
import { requireSeesSpaces } from "./space-access";

export const SPACE_FIELDS = [
  "id", "organization", "label",
  "type.id", "type.label", "type.icon", "type.archived",
  "map.id", "map.title", "map.kind",
  "pin_x", "pin_y", "grid_row", "grid_column", "status",
  "current_unit.id", "current_unit.unit_number",
  "notes", "member_note", "sort", "date_created", "date_updated",
] as const;

export const SPACE_TYPE_FIELDS = ["id", "organization", "label", "icon", "sort", "archived", "date_created"] as const;

export const SPACE_MAP_FIELDS = [
  "id", "organization", "title", "kind", "image.id", "image.filesize", "width", "height",
  "grid_rows", "grid_columns", "sort", "date_created", "date_updated",
] as const;

export const SPACE_ASSIGNMENT_FIELDS = [
  "id", "space", "unit", "unit_number", "starts_on", "ends_on", "note", "date_created",
  "assigned_by.id", "assigned_by.first_name", "assigned_by.last_name",
  "ended_by.id", "ended_by.first_name", "ended_by.last_name",
] as const;

/** Every space of the community, in sort order. */
export function spacesSpec(orgId: string): ReadSpec {
  return { collection: "hoa_spaces", filter: { organization: { _eq: orgId } }, fields: [...SPACE_FIELDS], sort: ["sort", "label"], limit: -1 };
}

/** One space of THIS community. A foreign id misses. */
export function spaceSpec(orgId: string, spaceId: string): ReadSpec {
  return { collection: "hoa_spaces", filter: { id: { _eq: spaceId }, organization: { _eq: orgId } }, fields: [...SPACE_FIELDS], limit: 1 };
}

/** The community's types, every one (archived too: old spaces still show theirs). */
export function spaceTypesSpec(orgId: string): ReadSpec {
  return { collection: "hoa_space_types", filter: { organization: { _eq: orgId } }, fields: [...SPACE_TYPE_FIELDS], sort: ["sort"], limit: -1 };
}

export function spaceMapsSpec(orgId: string): ReadSpec {
  return { collection: "hoa_space_maps", filter: { organization: { _eq: orgId } }, fields: [...SPACE_MAP_FIELDS], sort: ["sort", "title"], limit: -1 };
}

export function spaceMapSpec(orgId: string, mapId: string): ReadSpec {
  return { collection: "hoa_space_maps", filter: { id: { _eq: mapId }, organization: { _eq: orgId } }, fields: [...SPACE_MAP_FIELDS], limit: 1 };
}

/** Every current assignment of the community (ends_on null): the start dates a list shows. */
export function openAssignmentsSpec(orgId: string): ReadSpec {
  return { collection: "hoa_space_assignments", filter: { organization: { _eq: orgId }, ends_on: { _null: true } }, fields: ["id", "space", "starts_on"], limit: -1 };
}

/** One space's whole history, newest first. */
export function spaceHistorySpec(orgId: string, spaceId: string): ReadSpec {
  return {
    collection: "hoa_space_assignments",
    filter: { space: { _eq: spaceId }, organization: { _eq: orgId } },
    fields: [...SPACE_ASSIGNMENT_FIELDS],
    sort: ["-starts_on", "-date_created"],
    limit: -1,
  };
}

/** A vehicle as the spaces routes read it: enough to place it and show it. */
export const SPACE_VEHICLE_FIELDS = ["id", "space", "unit_id", "status", "make", "model", "color", "year", "license_plate", "image.id", "image.tone"] as const;

/**
 * The community's vehicles that point at a space (`spaceId`: only that one).
 * Archived ones too: release and replace clear every link, and view.ts drops
 * archived ones from what it shows.
 */
export function spaceVehiclesSpec(orgId: string, spaceId?: string): ReadSpec {
  return {
    collection: "hoa_vehicles",
    filter: { organization: { _eq: orgId }, space: spaceId ? { _eq: spaceId } : { _nnull: true } },
    fields: [...SPACE_VEHICLE_FIELDS],
    limit: -1,
  };
}

/** How many history rows one space has. */
export function spaceHistoryCountSpec(orgId: string, spaceId: string): BatchSpec {
  return { collection: "hoa_space_assignments", count: "*", filter: { space: { _eq: spaceId }, organization: { _eq: orgId } } };
}

/** One unit of THIS community. */
export function spaceUnitSpec(orgId: string, unitId: string): ReadSpec {
  return { collection: "hoa_units", filter: { id: { _eq: unitId }, organization: { _eq: orgId } }, fields: ["id", "unit_number", "status"], limit: 1 };
}

/** Who lives in or owns these units: their links, to find the current occupants. */
export function unitOccupantsSpec(orgId: string, unitIds: readonly string[]): ReadSpec {
  return {
    collection: "hoa_member_units",
    filter: { unit_id: { _in: [...unitIds] }, member_id: { organization: { _eq: orgId } } },
    fields: ["unit_id", "member_type", "end_date", "status", "member_id.user", "member_id.status"],
    limit: -1,
  };
}

/** The caller's own unit links in this community. */
export function ownUnitLinksSpec(orgId: string, userId: string): ReadSpec {
  return {
    collection: "hoa_member_units",
    filter: { member_id: { user: { _eq: userId }, organization: { _eq: orgId } }, unit_id: { organization: { _eq: orgId } } },
    fields: ["unit_id", "member_type", "end_date", "status", "member_id.status"],
    limit: -1,
  };
}

export function spaceOrgSpec(orgId: string): ReadSpec {
  return { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["id", "timezone"], limit: 1 };
}

/** A link that counts: not archived, on an active membership. Currency is access.ts's. */
const liveLink = (l: any) => l?.status !== "archived" && (l?.member_id == null || typeof l.member_id !== "object" || l.member_id.status === "active");

/** The caller's own links, as access.ts reads them. */
export function ownLinksFrom(rows: readonly any[] | undefined): SpaceUnitLink[] {
  return (rows ?? []).filter(liveLink).map((l) => ({ unit_id: refId(l.unit_id), member_type: l.member_type ?? null, end_date: l.end_date ?? null }));
}

/**
 * The users who currently occupy `unitId` (owner or tenant, the link current
 * as access.ts counts it), from unitOccupantsSpec's rows.
 */
export function occupantUserIds(rows: readonly any[] | undefined, unitId: string, now: Date): string[] {
  const out = new Set<string>();
  for (const l of rows ?? []) {
    if (refId(l?.unit_id) !== unitId || !liveLink(l)) continue;
    // The same currency rule the member's own view uses.
    if (!isCurrentUnitLink({ unit_id: unitId, member_type: l.member_type ?? null, end_date: l.end_date ?? null }, now)) continue;
    const user = refId(l?.member_id?.user);
    if (user) out.add(user);
  }
  return [...out];
}

/** A count batch's answer as a number. */
export function spaceCountOf(rows: readonly any[] | undefined): number {
  const n = Number(rows?.[0]?.count ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/** `orgId`, else the community named by `slug`; 400 with neither. */
export async function spacesOrgId(input: { orgId?: unknown; slug?: unknown }): Promise<string> {
  const orgId = await resolveOrgId(input);
  if (!orgId) throw createError({ statusCode: 400, statusMessage: "orgId or slug is required" });
  return orgId;
}

/** A path id. 400 when it is missing. */
export function spaceParam(event: H3Event, name = "id"): string {
  const id = String(getRouterParam(event, name) ?? "").trim();
  if (!id) throw createError({ statusCode: 400, statusMessage: `A ${name === "id" ? "space id" : name} is required.` });
  return id;
}

export interface SpaceCaller<K extends string> {
  readonly userId: string;
  readonly viewer: SpaceViewer;
  readonly context: RoleContext;
  /** Today in the community's time zone (YYYY-MM-DD). */
  readonly today: string;
  readonly now: Date;
  readonly rows: Partial<Record<K, any[]>>;
}

/**
 * The caller, their own unit links, the community's time zone and `extra`
 * reads, with the role context, in ONE request: 401 without a session, 403
 * for anyone who may not see this community's spaces (no membership, or a
 * pending, inactive or archived one, and no office that runs them).
 */
export async function readSpacesAs<K extends string>(event: H3Event, orgId: string, extra: Record<K, BatchSpec>): Promise<SpaceCaller<K>> {
  const session = await requireUserSession(event);
  const userId = String((session.user as any)?.id ?? "");
  const { context, rows } = await getRoleContextWith(event, orgId, {
    ...extra,
    sp_links: ownUnitLinksSpec(orgId, userId),
    sp_org: spaceOrgSpec(orgId),
  } as Record<K | "sp_links" | "sp_org", BatchSpec>);
  const now = new Date();
  const viewer = spaceViewerOf(context, userId, ownLinksFrom((rows as any).sp_links), now);
  requireSeesSpaces(viewer);
  const today = localIsoDate(orgTimeZone(((rows as any).sp_org ?? [])[0] ?? null), now);
  return { userId, viewer, context, today, now, rows: rows as Partial<Record<K, any[]>> };
}

/** A body or query field as trimmed text, or undefined when absent. */
export function spaceText(v: unknown): string | undefined {
  return typeof v === "string" ? v.replace(/\r\n/g, "\n").trim() : undefined;
}

/** A refusal as an H3 error: 409 for a conflict with what is stored, 400 for bad input. */
export function refuseSpaces(statusCode: 400 | 404 | 409, message: string, reason: string, data: Record<string, unknown> = {}): never {
  throw createError({ statusCode, statusMessage: message, data: { reason, ...data } });
}
