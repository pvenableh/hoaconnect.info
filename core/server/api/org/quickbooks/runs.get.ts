/**
 * GET /api/org/quickbooks/runs?orgId&page&limit — the sync log
 * (docs/spec-quickbooks.md §2 `quickbooks_sync_runs`, §4), newest first, every
 * link of the community (a frozen company's runs too). Paged: `page` from 1,
 * `limit` 1–100 (25); `hasMore` from one extra row, no count read.
 *
 * Who: an admin, a manager with `billing` or a board seat (`canReadStatus`);
 * everyone else 404. 409 `quickbooks_not_available` before the schema is
 * applied. The run's `error` is our sentence, never Intuit's.
 */
import { readItems } from "@directus/sdk";
import { guardQuickbooks, quickbooksGate, quickbooksOrgId, refId } from "#core/server/quickbooks/oauth";

const RUNS_PAGE_DEFAULT = 25;
const RUNS_PAGE_MAX = 100;

const int = (v: unknown, fallback: number, min: number, max: number) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const orgId = await quickbooksOrgId(event, query.orgId);
  await quickbooksGate(event, orgId, "canReadStatus", "The QuickBooks sync log");
  const limit = int(query.limit, RUNS_PAGE_DEFAULT, 1, RUNS_PAGE_MAX);
  const page = int(query.page, 1, 1, 10_000);
  const rows = await guardQuickbooks(
    async () =>
      ((await getTypedDirectus().request(
        readItems("quickbooks_sync_runs" as any, {
          filter: { organization: { _eq: orgId } },
          fields: ["id", "link", "trigger", "started_at", "finished_at", "outcome", "calls", "counts", "error"],
          sort: ["-started_at", "-id"],
          limit: limit + 1,
          offset: (page - 1) * limit,
        } as any)
      )) ?? []) as Array<Record<string, any>>
  );
  const counts = (c: unknown) => {
    const o = (c && typeof c === "object" ? c : {}) as Record<string, unknown>;
    const n = (k: string) => (typeof o[k] === "number" ? (o[k] as number) : 0);
    return { created: n("created"), updated: n("updated"), voided: n("voided"), held: n("held"), unmapped: n("unmapped") };
  };
  return {
    page,
    limit,
    hasMore: rows.length > limit,
    runs: rows.slice(0, limit).map((r) => ({
      id: String(r.id),
      linkId: refId(r.link),
      trigger: (r.trigger ?? null) as string | null,
      startedAt: (r.started_at ?? null) as string | null,
      finishedAt: (r.finished_at ?? null) as string | null,
      outcome: (r.outcome ?? null) as string | null,
      calls: typeof r.calls === "number" ? r.calls : 0,
      counts: counts(r.counts),
      error: (r.error ?? null) as string | null,
    })),
  };
});
