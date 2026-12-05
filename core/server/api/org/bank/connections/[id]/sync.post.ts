/**
 * POST /api/org/bank/connections/:id/sync — { orgId }: "Sync now"
 * (docs/spec-bank-accounts.md §4). `syncConnection`, at most once every ten
 * minutes per connection (429 `sync_too_soon`, with Retry-After). A provider
 * failure answers withConnection's 502; a paused connection 409.
 *
 * Who: admins (`canConnect`), then the Track `bank_feed` module.
 */
import { syncConnection } from "#core/server/bank/sync";
import { SYNC_NOW_MIN_MS, bankGate, bankOrgId, readSealedBankConnection, refuseBank } from "#core/server/utils/bank";

export default defineEventHandler(async (event) => {
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const raw = await readBody(event).catch(() => null);
  const orgId = await bankOrgId(event, raw?.orgId ?? getQuery(event).orgId);
  await bankGate(event, orgId, "canConnect", "Syncing a bank");
  const row = id ? await readSealedBankConnection(orgId, id) : null;
  if (!row) refuseBank(404, "not_found");

  const last = row.last_synced_at ? Date.parse(row.last_synced_at) : Number.NaN;
  const wait = Number.isNaN(last) ? 0 : SYNC_NOW_MIN_MS - (Date.now() - last);
  if (wait > 0) {
    setResponseHeader(event, "Retry-After", Math.ceil(wait / 1000));
    refuseBank(429, "sync_too_soon", { retryAfterSeconds: Math.ceil(wait / 1000) });
  }
  const r = await syncConnection(row);
  return { synced: { pages: r.pages, created: r.created, updated: r.updated, removed: r.removed, accountsCreated: r.accountsCreated, more: r.more } };
});
