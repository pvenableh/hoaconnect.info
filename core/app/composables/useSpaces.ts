/**
 * useSpaces — the client side of /api/org/spaces (docs/spec-spaces.md,
 * "Routes").
 *
 * Members see the spaces of the units they currently occupy and the maps
 * those spaces are on (other spaces as blank shapes); whoever runs spaces
 * (admin, a board seat, the `spaces` area) keeps the types, maps and spaces
 * and assigns them. **Everything goes through the routes**: no Directus
 * policy reads or writes a space collection, and the routes decide what a
 * member receives. What the caller may do comes from the route (`canRun`,
 * `canEdit`), never inferred here.
 *
 * Thin by design: each function is one request and returns the route's
 * answer. The pages (build step 4) keep their own state.
 */
import type {
  MapSpaceOut,
  OwnSpaceOut,
  RunnerSpaceOut,
  SpaceAssignmentOut,
  SpaceMapOut,
  SpaceOut,
  SpaceTypeOut,
} from "#core/shared/spaces/view";
import type { Placement, SpaceMapKind, SpaceStatus } from "#core/shared/spaces/records";
import type { SpaceTypeIcon } from "#core/shared/spaces/types";
import type { SpaceVehicleOut } from "#core/shared/spaces/vehicles";

export type Space = SpaceOut;
export type RunnerSpace = RunnerSpaceOut;
export type OwnSpace = OwnSpaceOut;
export type MapSpace = MapSpaceOut;
export type SpaceMap = SpaceMapOut;
export type SpaceType = SpaceTypeOut;
export type SpaceAssignment = SpaceAssignmentOut;
export type SpaceVehicle = SpaceVehicleOut;

export interface SpaceTypes {
  types: SpaceType[];
  /** Ids a new space may take: the active ones, in order. */
  offered: string[];
  icons: SpaceTypeIcon[];
  canEdit: boolean;
}

export interface SpaceList {
  spaces: Space[];
  canRun: boolean;
  /** Runners only: the filters as the route read them. */
  query?: { type: string | null; map: string | null; status: SpaceStatus | null; unit: string | null; q: string | null };
}

export interface SpaceListFilters {
  /** A type id, or "none". */
  type?: string | null;
  /** A map id, or "none". */
  map?: string | null;
  status?: SpaceStatus | null;
  unit?: string | null;
  q?: string | null;
  /** "1": only the caller's own units' spaces, even for someone who runs them. */
  mine?: "1" | null;
}

export interface SpaceDetail {
  space: Space;
  /** Runners only, newest first. */
  history?: SpaceAssignment[];
  /** Runners only: the unit's vehicles on the space. */
  vehicles?: SpaceVehicleOut[];
}

/**
 * What a refused space request says: the route's sentence, its `reason`, and
 * the labels at fault where it lists them (bulk duplicates, pin clashes,
 * cells outside a resized grid).
 */
export function spaceErrorOf(e: unknown, fallback: string): { message: string; reason: string | null; labels: string[] } {
  const body = (e as { data?: { statusMessage?: string; message?: string; data?: { reason?: unknown; labels?: unknown } } } | null)?.data;
  const labels = Array.isArray(body?.data?.labels) ? body!.data!.labels.map(String) : [];
  return {
    message: body?.statusMessage || body?.message || fallback,
    reason: typeof body?.data?.reason === "string" ? body.data.reason : null,
    labels,
  };
}

export interface SpaceInput {
  label: string;
  typeId?: string | null;
  mapId?: string | null;
  placement?: Placement | null;
  notes?: string | null;
  memberNote?: string | null;
}

export interface SpacePatch extends Partial<SpaceInput> {
  /** available or out_of_service; assigned comes from assign(). */
  status?: Exclude<SpaceStatus, "assigned">;
}

export interface SpaceBulkInput {
  /** "P-1 … P-28" (also ..., .., –, " to ", " - "). */
  pattern?: string | null;
  /** One per line, or separated by commas or tabs. */
  labels?: string | string[] | null;
  typeId?: string | null;
  mapId?: string | null;
}

export interface SpaceAssignInput {
  unitId: string;
  /** YYYY-MM-DD; today in the community's time zone when left out. Never in the future. */
  startsOn?: string | null;
  note?: string | null;
  /** End the current assignment the day before and assign anew. */
  replace?: boolean;
}

export interface SpaceAssignResult {
  space: RunnerSpace;
  assignment: SpaceAssignment;
  ended: { id: string; ends_on: string } | null;
  notified: number;
}

export interface SpaceReleaseResult {
  space: RunnerSpace;
  ended: { id: string; ends_on: string } | null;
  notified: number;
}

export interface SpaceMapInput {
  title: string;
  kind: SpaceMapKind;
  gridRows?: number | null;
  gridColumns?: number | null;
}

export interface SpacePin {
  spaceId: string;
  placement: Placement;
}

export const useSpaces = () => {
  const selectedOrgId = useState<string | null>("selectedOrgId", () => null);
  const route = useRoute();

  /** The URL's community wins over the stored selection (as useIdeas does). */
  const orgParam = (): Record<string, string> => {
    const slug = String(route.params?.slug ?? "").trim();
    if (slug) return { slug };
    return selectedOrgId.value ? { orgId: selectedOrgId.value } : {};
  };
  const base = "/api/org/spaces";
  const one = (id: string) => `${base}/${encodeURIComponent(id)}`;
  const typeUrl = (id: string) => `${base}/types/${encodeURIComponent(id)}`;
  const mapUrl = (id: string) => `${base}/maps/${encodeURIComponent(id)}`;

  // ── Spaces ─────────────────────────────────────────────────────────────────

  const list = (filters: SpaceListFilters = {}) =>
    $fetch<SpaceList>(base, {
      query: {
        ...orgParam(),
        ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v != null && v !== "")),
      },
    });

  /** A member gets a 404 for any space that is not their unit's. */
  const get = (id: string) => $fetch<SpaceDetail>(one(id), { query: orgParam() });

  const create = (input: SpaceInput) => $fetch<{ space: RunnerSpace }>(base, { method: "POST", body: { ...orgParam(), ...input } });

  /** 409 `duplicate` lists the labels at fault in `data.labels`. */
  const createMany = (input: SpaceBulkInput) =>
    $fetch<{ created: number; spaces: RunnerSpace[] }>(`${base}/bulk`, { method: "POST", body: { ...orgParam(), ...input } });

  const update = (id: string, patch: SpacePatch) => $fetch<{ space: RunnerSpace }>(one(id), { method: "PATCH", body: { ...orgParam(), ...patch } });

  /** A space with history answers 409 `has_history`: mark it out of service instead. */
  const remove = (id: string) => $fetch<{ deleted: string }>(one(id), { method: "DELETE", query: orgParam() });

  // ── Assigning ──────────────────────────────────────────────────────────────

  const assign = (id: string, input: SpaceAssignInput) =>
    $fetch<SpaceAssignResult>(`${one(id)}/assign`, { method: "POST", body: { ...orgParam(), ...input } });

  const release = (id: string, input: { endsOn?: string | null; note?: string | null } = {}) =>
    $fetch<SpaceReleaseResult>(`${one(id)}/release`, { method: "POST", body: { ...orgParam(), ...input } });

  // ── Types ──────────────────────────────────────────────────────────────────

  const types = () => $fetch<SpaceTypes>(`${base}/types`, { query: orgParam() });

  const addType = (input: { label: string; icon?: SpaceTypeIcon | null }) =>
    $fetch<{ type: SpaceType }>(`${base}/types`, { method: "POST", body: { ...orgParam(), ...input } });

  const updateType = (id: string, patch: { label?: string; icon?: SpaceTypeIcon | null; archived?: boolean }) =>
    $fetch<{ type: SpaceType }>(typeUrl(id), { method: "PATCH", body: { ...orgParam(), ...patch } });

  /** Every type of the community, once each, in the new order. */
  const reorderTypes = (ids: string[]) => $fetch<{ ids: string[] }>(`${base}/types/order`, { method: "PUT", body: { ...orgParam(), ids } });

  /** A type in use answers 409 `in_use`: archive it instead. */
  const removeType = (id: string) => $fetch<{ deleted: string }>(typeUrl(id), { method: "DELETE", query: orgParam() });

  // ── Maps ───────────────────────────────────────────────────────────────────

  const maps = () => $fetch<{ maps: SpaceMap[]; canRun: boolean }>(`${base}/maps`, { query: orgParam() });

  const getMap = (id: string) => $fetch<{ map: SpaceMap; canRun: boolean }>(mapUrl(id), { query: orgParam() });

  const createMap = (input: SpaceMapInput) => $fetch<{ map: SpaceMap }>(`${base}/maps`, { method: "POST", body: { ...orgParam(), ...input } });

  const updateMap = (id: string, patch: Partial<SpaceMapInput>) =>
    $fetch<{ map: SpaceMap }>(mapUrl(id), { method: "PATCH", body: { ...orgParam(), ...patch } });

  /** Its spaces stay, on no map. */
  const removeMap = (id: string) => $fetch<{ deleted: string; spacesMoved: number }>(mapUrl(id), { method: "DELETE", query: orgParam() });

  /** A floor plan: JPEG, PNG or WebP (render a PDF page to an image first), at most 10 MB. */
  const uploadMapImage = (id: string, file: Blob, filename = "plan.jpg") => {
    const form = new FormData();
    for (const [k, v] of Object.entries(orgParam())) form.append(k, v);
    form.append("file", file, filename);
    return $fetch<{ map: SpaceMap; image: { id: string; type: string; width: number | null; height: number | null } }>(`${mapUrl(id)}/image`, {
      method: "POST",
      body: form,
    });
  };

  /** Every place on the map at once; a space of the map left out stays on it, unplaced. */
  const savePins = (id: string, placements: SpacePin[]) =>
    $fetch<{ map: SpaceMap; changed: number }>(`${mapUrl(id)}/pins`, { method: "PUT", body: { ...orgParam(), placements } });

  /** Where a floor plan is served: the asset proxy, which asks `mayOpenSpaceMapFile`. */
  const mapImageUrl = (fileId: string, params: Record<string, string | number> = {}) => {
    const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
    return `/api/directus/assets/${encodeURIComponent(fileId)}${q ? `?${q}` : ""}`;
  };

  return {
    list,
    get,
    create,
    createMany,
    update,
    remove,
    assign,
    release,
    types,
    addType,
    updateType,
    reorderTypes,
    removeType,
    maps,
    getMap,
    createMap,
    updateMap,
    removeMap,
    uploadMapImage,
    savePins,
    mapImageUrl,
  };
};
