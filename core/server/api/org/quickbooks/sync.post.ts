/**
 * POST /api/org/quickbooks/sync — { orgId } (docs/spec-quickbooks.md §4,
 * "Sync now"): one bounded pass (25 s) of the community's link under its
 * lease. 409 `sync_running` while another pass holds it; 409 `not_connected`
 * without a live link; 409 `quickbooks_not_available` before the schema is
 * applied.
 *
 * Who: admins and managers with `billing` (`canSync`), then the Track
 * `quickbooks` module. Board seats read the status only (403); members 404.
 *
 * The answer is the run: outcome, Intuit calls, counts, whether pages are
 * left, and our sentence on a failure. Never Intuit's text.
 */
import { readItems } from "@directus/sdk";
import { guardQuickbooks, quickbooksGate, quickbooksOrgId, refuseQuickbooks } from "#core/server/quickbooks/oauth";
import { runSyncPass, SYNC_LINK_FIELDS, SYNC_PASS_BUDGET_MS, type SyncLinkRow } from "#core/server/quickbooks/sync";

export default defineEventHandler(async (event) => {
  const raw = await readBody(event).catch(() => null);
  const orgId = await quickbooksOrgId(event, raw?.orgId);
  await quickbooksGate(event, orgId, "canSync", "Syncing QuickBooks");
  const links = await guardQuickbooks(
    async () =>
      ((await getTypedDirectus().request(
        readItems("quickbooks_links" as any, {
          filter: { _and: [{ organization: { _eq: orgId } }, { status: { _neq: "frozen" } }] },
          fields: [...SYNC_LINK_FIELDS],
          limit: 1,
        } as any)
      )) ?? []) as SyncLinkRow[]
  );
  const link = links[0];
  if (!link) refuseQuickbooks(409, "not_connected");

  const run = await guardQuickbooks(() => runSyncPass(link, { trigger: "manual", budgetMs: SYNC_PASS_BUDGET_MS }));
  if (run.state === "busy") {
    throw createError({ statusCode: 409, statusMessage: "A sync of this company is running. Try again in a minute.", data: { reason: "sync_running" } });
  }
  return {
    run: { state: run.state, outcome: run.outcome, calls: run.calls, counts: run.counts, more: run.more, error: run.error },
  };
});
