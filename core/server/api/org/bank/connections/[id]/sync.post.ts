/**
 * POST /api/org/bank/connections/:id/sync — { orgId }: "Sync now"
 * (docs/spec-bank-accounts.md §4; docs/spec-bank-feed-stripe.md §6).
 * `runSync` with `manual`: at most once every ten minutes per connection,
 * counted from the last attempt, so a failed run holds the floor too (429
 * `sync_too_soon`, with Retry-After); a run in progress answers the same. A
 * provider with on-demand refresh is asked for transactions and balances
 * first. A provider failure answers withConnection's 502; a paused
 * connection 409.
 *
 * Who: admins (`canConnect`), then the Track `bank_feed` module.
 */
import { runSync } from "#core/server/bank/sync";
import { bankGate, bankOrgId, readSealedBankConnection, refuseBank } from "#core/server/utils/bank";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const raw = await readBody(event).catch(() => null);
  const orgId = await bankOrgId(event, raw?.orgId ?? getQuery(event).orgId);
  await bankGate(event, orgId, "canConnect", "Syncing a bank");
  const row = id ? await readSealedBankConnection(orgId, id) : null;
  if (!row) refuseBank(404, "not_found");

  const run = await runSync(row, { manual: true });
  if (!run.ran && "retryAfterSeconds" in run) {
    setResponseHeader(event, "Retry-After", run.retryAfterSeconds);
    refuseBank(429, "sync_too_soon", { retryAfterSeconds: run.retryAfterSeconds });
  }
  const r = run.result;
  return { synced: { pages: r.pages, created: r.created, updated: r.updated, removed: r.removed, accountsCreated: r.accountsCreated, more: r.more } };
});
