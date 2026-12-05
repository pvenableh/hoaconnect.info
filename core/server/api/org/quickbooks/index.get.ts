/**
 * GET /api/org/quickbooks?orgId — the QuickBooks connection's status
 * (docs/spec-quickbooks.md §4): the live link (company, mode, status, last
 * run), the last run's counts, how many customers wait on matching, what the
 * caller may do, and whether this server has Intuit keys. Never a secret, a
 * token or Intuit's text.
 *
 * Who: an admin, a manager with `billing` or a board seat (`canReadStatus`);
 * everyone else 404. 409 `quickbooks_not_available` before the schema is
 * applied.
 */
import { guardQuickbooks, quickbooksConfigFromRuntime, quickbooksGate, quickbooksOrgId, currentLink, linkOut, readLinks } from "#core/server/quickbooks/oauth";
import { readItems } from "@directus/sdk";

export default defineEventHandler(async (event) => {
  const orgId = await quickbooksOrgId(event, getQuery(event).orgId);
  const viewer = await quickbooksGate(event, orgId, "canReadStatus", "QuickBooks status");
  const links = await readLinks(orgId);
  const link = currentLink(links);

  let unmatched = 0;
  let lastRun: { at: string | null; outcome: string | null; counts: Record<string, unknown> | null } | null = null;
  if (link) {
    const [waiting, runs] = await guardQuickbooks(() =>
      Promise.all([
        getTypedDirectus().request(
          readItems("quickbooks_customer_map" as any, {
            filter: { link: { _eq: link.id }, status: { _in: ["unmatched", "suggested"] } },
            fields: ["id"],
            limit: -1,
          } as any)
        ),
        getTypedDirectus().request(
          readItems("quickbooks_sync_runs" as any, { filter: { link: { _eq: link.id } }, fields: ["finished_at", "started_at", "outcome", "counts"], sort: ["-started_at"], limit: 1 } as any)
        ),
      ])
    );
    unmatched = ((waiting ?? []) as unknown[]).length;
    const r = ((runs ?? []) as Array<Record<string, any>>)[0];
    if (r) lastRun = { at: r.finished_at ?? r.started_at ?? null, outcome: r.outcome ?? null, counts: r.counts && typeof r.counts === "object" ? r.counts : null };
  }
  const counts = lastRun?.counts ?? null;
  return {
    configured: quickbooksConfigFromRuntime() !== null,
    sampleOffered: viewer.org?.is_demo === true || quickbooksConfigFromRuntime()?.environment !== "production",
    link: link ? linkOut(link) : null,
    lastRun,
    unmatched,
    unmapped: typeof counts?.unmapped === "number" ? counts.unmapped : 0,
    access: viewer.access,
  };
});
