/**
 * Guided search, callable from a route (docs/plan-ai-access.md §3.4, §3.6).
 *
 * GET /api/search returns it as it is; `ai/ask` and `ai/chat` run it before any
 * model call and route on what it found (core/shared/ai/route.ts). Every read
 * rides with the caller's access snapshot as ONE request; a caller may add its
 * own reads (`extra`) to that same request, so routing costs no extra read.
 *
 * The rows are read with the app's token, scoped to the community, and narrowed
 * here by each owning module's rule before anything is returned.
 */
import { readItems } from "@directus/sdk";
import type { H3Event } from "h3";
import { SEARCH_GROUPS, groupHits, normalizeQuery, type SearchGroupResult } from "#core/shared/search";
import type { Answer } from "#core/shared/search/intents";
import type { PassageLimits, ScoredPassage } from "#core/shared/search/passages";
import { searchResults } from "#core/shared/search/results";
import { searchViewerFrom, type SearchViewer } from "#core/shared/search/viewer";
import { featureIsOn } from "#core/shared/features/feature-state";
import { modeOfOrg } from "#core/shared/billing/stripe-mode";
import { isStripeLiveMode } from "./stripe";
import { standingFor } from "#core/shared/members/residency";
import type { Actor } from "#core/shared/permissions";
import { accessSnapshot, batchWithAccessSnapshot } from "./access-snapshot";
import { pickMembership } from "./role-context";
import { groupKey, searchSpecs } from "./search-reads";
import type { ReadSpec } from "./directus-graphql";

type Row = Record<string, any>;

export interface GuidedSearch {
  q: string;
  viewer: SearchViewer;
  actors: Actor[];
  org: Row | null;
  answers: Answer[];
  /** Best first, with scores. Strip them before returning to a client. */
  passages: ScoredPassage[];
  groups: SearchGroupResult[];
  /** The caller's own reads, by the keys it passed. */
  extra: Record<string, any[]>;
}

/**
 * Run guided search for `rawQ`. Throws 403 for a caller with no seat here.
 * `groups: false` skips the records layer (the AI routes do not show it).
 */
export async function runGuidedSearch(
  event: H3Event,
  orgId: string,
  userId: string,
  rawQ: unknown,
  opts: { extra?: Record<string, ReadSpec>; groups?: boolean; now?: Date; limits?: PassageLimits } = {},
): Promise<GuidedSearch> {
  const q = normalizeQuery(rawQ);
  const now = opts.now ?? new Date();
  const extraKeys = Object.keys(opts.extra ?? {});
  const specs: Record<string, ReadSpec> = q ? searchSpecs(orgId, userId, q, now) : {};
  if (opts.groups === false) for (const def of SEARCH_GROUPS) delete specs[groupKey(def.key)];
  for (const key of extraKeys) specs[`x_${key}`] = opts.extra![key]!;
  const read = Object.keys(specs).length ? await readRows(event, orgId, specs) : {};
  // Which Stripe rows are this community's money (the Money hub's rule), for the collected answer.
  if (read.org?.[0]) read.org[0] = { ...read.org[0], stripe_mode: modeOfOrg(read.org[0], isStripeLiveMode()) };

  // Answered from the snapshot the batch brought along.
  const actors = await resolveActors(event, orgId);
  if (!actors.length) throw createError({ statusCode: 403, message: "Not a member of this organization" });

  const extra: Record<string, any[]> = {};
  for (const key of extraKeys) extra[key] = read[`x_${key}`] ?? [];

  const [grants, helps, snapshot, directory] = await Promise.all([
    getManagerGrants(event, orgId),
    getHelperAreas(event, orgId),
    accessSnapshot(event, orgId, "base"),
    mayOpenDirectory(event, orgId),
  ]);
  const membership = pickMembership(snapshot?.mine ?? []);
  const viewer = searchViewerFrom({
    userId,
    actors,
    residency: (membership && standingFor(membership)) || "none",
    grants,
    helps,
    sentToMe: (read.delivered ?? []).map((r) => String(r.email?.id ?? r.email)),
    directory,
    modules: read.org?.[0]?.modules,
  });
  if (!q) return { q: q ?? "", viewer, actors, org: read.org?.[0] ?? null, answers: [], passages: [], groups: [], extra };

  const { org, answers, passages } = searchResults(q, read, viewer, now, opts.limits);

  const groups: SearchGroupResult[] = [];
  if (opts.groups !== false) {
    // A record already quoted above is not listed again below.
    const quoted = new Set(passages.map((p) => p.id));
    for (const def of SEARCH_GROUPS) {
      if (def.module && !featureIsOn(org, def.module)) continue;
      const items = groupHits(def, read[groupKey(def.key)] ?? [], viewer, q, now).filter((h) => !quoted.has(h.id));
      if (items.length) groups.push({ key: def.key, label: def.label, icon: def.icon, module: def.module, items });
    }
  }

  return { q, viewer, actors, org, answers, passages, groups, extra };
}

/**
 * The directory page's own gate (GET /api/org/directory → requireAreaWork),
 * answered as a yes or no. The Members and Units groups follow it, so search
 * never finds someone the directory would refuse to show. Its reads (admin,
 * grants, helper areas) are the ones above, answered from the request cache.
 */
async function mayOpenDirectory(event: H3Event, orgId: string): Promise<boolean> {
  return requireAreaWork(event, orgId, "directory").then(
    () => true,
    (e: any) => {
      if (e?.statusCode === 403) return false;
      throw e;
    },
  );
}

/**
 * The specs and the access snapshot in one request. If that fails (a collection
 * missing in an older deploy, a field renamed), each read runs on its own and a
 * failed one is left out: a search that finds a little less beats a 500.
 */
async function readRows(event: H3Event, orgId: string, specs: Record<string, ReadSpec>): Promise<Record<string, any[]>> {
  try {
    return await batchWithAccessSnapshot(event, orgId, specs);
  } catch (e: any) {
    console.error("[search] batch failed; reading one by one:", e?.errors?.[0]?.message ?? e?.message ?? e);
  }
  const directus = getTypedDirectus();
  const entries = Object.entries(specs);
  const settled = await Promise.allSettled(
    entries.map(([, { collection, ...params }]) => directus.request(readItems(collection as any, params as any))),
  );
  const out: Record<string, any[]> = {};
  settled.forEach((r, i) => {
    if (r.status === "fulfilled") out[entries[i]![0]] = r.value as any[];
    else console.error(`[search] ${entries[i]![0]} failed:`, (r.reason as any)?.errors?.[0]?.message ?? r.reason);
  });
  return out;
}
