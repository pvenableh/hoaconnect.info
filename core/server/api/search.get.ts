import { readItems } from "@directus/sdk";
import {
  SEARCH_GROUPS,
  groupHits,
  mayReadEmail,
  normalizeQuery,
  type SearchGroupResult,
} from "#core/shared/search";
import { matchIntents, resolveAnswers, type Answer, type FactKey, type SearchFacts } from "#core/shared/search/intents";
import { buildPassages, type Passage } from "#core/shared/search/passages";
import { searchViewerFrom } from "#core/shared/search/viewer";
import { featureIsOn } from "#core/shared/features/feature-state";
import { standingFor } from "#core/shared/members/residency";
import { accessSnapshot, batchWithAccessSnapshot } from "#core/server/utils/access-snapshot";
import { pickMembership } from "#core/server/utils/role-context";
import { groupKey, searchSpecs } from "#core/server/utils/search-reads";

interface SearchResponse {
  answers: Answer[];
  passages: Passage[];
  groups: SearchGroupResult[];
}

const EMPTY: SearchResponse = { answers: [], passages: [], groups: [] };

/**
 * GET /api/search?orgId=…|slug=…&q=… — guided search: quick answers, cited
 * passages and records. No model or embedding call, no credits. Everyone with a
 * seat may call it; the staff groups stay staff's.
 *
 * Every read rides with the caller's access snapshot as one request
 * (search-reads.ts). The rows are read with the app's token, scoped to the
 * community there, and narrowed here by each owning module's rule before any of
 * them is returned (core/shared/search).
 */
export default defineEventHandler(async (event): Promise<SearchResponse> => {
  const session = await requireUserSession(event);
  const userId = String((session.user as { id?: string } | undefined)?.id ?? "");
  const query = getQuery(event);
  const orgId = String(query.orgId || "") || (query.slug ? await resolveOrgId({ slug: String(query.slug) }) : "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });

  const q = normalizeQuery(query.q);
  const read = q ? await readRows(event, orgId, searchSpecs(orgId, userId, q)) : {};

  // Answered from the snapshot the batch brought along.
  const actors = await resolveActors(event, orgId);
  if (!actors.length) throw createError({ statusCode: 403, message: "Not a member of this organization" });
  if (!q) return EMPTY;

  const [grants, helps, snapshot] = await Promise.all([
    getManagerGrants(event, orgId),
    getHelperAreas(event, orgId),
    accessSnapshot(event, orgId, "base"),
  ]);
  const membership = pickMembership(snapshot?.mine ?? []);
  const viewer = searchViewerFrom({
    userId,
    actors,
    residency: (membership && standingFor(membership)) || "none",
    grants,
    helps,
    sentToMe: (read.delivered ?? []).map((r) => String(r.email?.id ?? r.email)),
  });

  const org = read.org?.[0] ?? null;
  const now = new Date();

  const facts: SearchFacts = { org };
  for (const intent of matchIntents(q)) {
    for (const key of intent.reads) if (read[`f_${key}`]) facts[key as FactKey] = read[`f_${key}`];
  }
  if (facts.announcements) facts.announcements = facts.announcements.filter((a) => mayReadEmail(a, viewer));
  if (org && read.f_lead?.length) org.quickbooks_lead = true;

  const answers = resolveAnswers(q, facts, viewer, now);
  const passages = buildPassages(
    q,
    {
      govDocuments: read.p_gov_documents,
      provisions: read.p_provisions,
      rules: read.p_rules,
      ledger: [...(read.p_ledger_owners ?? []), ...(read.p_ledger_board ?? [])],
      documents: read.p_documents,
      announcements: read.p_emails,
    },
    viewer,
    org,
    now,
  );

  // A record already quoted above is not listed again below.
  const quoted = new Set(passages.map((p) => p.id));
  const groups: SearchGroupResult[] = [];
  for (const def of SEARCH_GROUPS) {
    if (def.module && !featureIsOn(org, def.module)) continue;
    const items = groupHits(def, read[groupKey(def.key)] ?? [], viewer, q, now).filter((h) => !quoted.has(h.id));
    if (items.length) groups.push({ key: def.key, label: def.label, icon: def.icon, module: def.module, items });
  }

  return { answers, passages, groups };
});

/**
 * The specs and the access snapshot in one request. If that fails (a collection
 * missing in an older deploy, a field renamed), each read runs on its own and a
 * failed one is left out: a search that finds a little less beats a 500.
 */
async function readRows(
  event: Parameters<typeof batchWithAccessSnapshot>[0],
  orgId: string,
  specs: ReturnType<typeof searchSpecs>,
): Promise<Record<string, any[]>> {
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
