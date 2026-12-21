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
import { quickbooksPushOn } from "#core/server/utils/quickbooks";
import { activeKeyOf, companyHolder } from "#core/server/quickbooks/connect";
import { needsYou } from "#core/server/quickbooks/setup";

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
    ...(quickbooksPushOn() ? { push: await pushStatus(event, orgId, link) } : {}),
    configured: quickbooksConfigFromRuntime() !== null,
    sampleOffered: viewer.org?.is_demo === true || quickbooksConfigFromRuntime()?.environment !== "production",
    link: link ? linkOut(link) : null,
    lastRun,
    unmatched,
    unmapped: typeof counts?.unmapped === "number" ? counts.unmapped : 0,
    access: viewer.access,
  };
});

/** What the page shows with QuickBooks writing on (spec-quickbooks-push §7, §8). */
async function pushStatus(event: Parameters<typeof quickbooksGate>[0], orgId: string, link: Record<string, any> | null) {
  const realm = String(getQuery(event).realm ?? "").slice(0, 32);
  let linkedTo: string | null = null;
  const config = quickbooksConfigFromRuntime();
  if (realm && config) {
    const holder = await companyHolder(activeKeyOf(config.environment, realm, orgId), orgId);
    if (holder) linkedTo = await nameIfMine(event, holder);
  }
  return {
    bills: link?.mode === "app_leads" ? "app" : "quickbooks",
    records: link?.offline_recorder === "bookkeeper" ? "bookkeeper" : "app",
    state: (link?.push_state ?? "off") as string,
    from: (link?.push_from ?? null) as string | null,
    needsYou: link && link.status !== "frozen" ? await needsYou(link.id) : 0,
    linkedTo,
  };
}

/** The other community's name, only for a person who may see that community's QuickBooks too. */
async function nameIfMine(event: Parameters<typeof quickbooksGate>[0], otherOrgId: string): Promise<string | null> {
  try {
    const other = await quickbooksGate(event, otherOrgId, "canReadStatus", "QuickBooks status");
    if (!other.isAdmin) return null;
    const rows = (await getTypedDirectus().request(
      readItems("hoa_organizations" as any, { filter: { id: { _eq: otherOrgId } }, fields: ["name"], limit: 1 } as any)
    )) as Array<{ name?: string }>;
    return rows?.[0]?.name ?? null;
  } catch {
    return null;
  }
}
