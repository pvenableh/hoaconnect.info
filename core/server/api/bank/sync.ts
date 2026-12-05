/**
 * The daily bank-feed sync (docs/spec-bank-accounts.md §4; Decided 3) —
 * Vercel Cron, 11:15 UTC.
 *
 *   ?dry=1   count the connections that would sync, call nothing (not recorded as a run)
 *
 * Syncs every active `bank_feed` connection of an org with `bank_feed` on
 * whose last sync is over six hours old (syncAll in core/server/bank/sync.ts).
 * One connection failing does not stop the others. Before `pnpm create:bank`
 * is applied it logs and answers 200 with `schemaMissing: true`.
 *
 * `sync.ts`, not `sync.post.ts`: Vercel Cron issues GET (see cron-auth.ts).
 * Gate: CRON_SECRET, or an App Admin's session (via cronJobHandler).
 */
import { cronJobHandler } from "../../utils/job-heartbeat";
import { syncAll, type SyncAllResult } from "#core/server/bank/sync";

const isDry = (event: Parameters<typeof getQuery>[0]) => {
  const q = getQuery(event);
  return q.dry === "1" || q.dry === "true";
};

export default cronJobHandler<SyncAllResult>(
  "bank-sync",
  {
    isDry,
    summarize: (r) => ({ schemaMissing: r.schemaMissing, eligible: r.eligible, synced: r.synced, failed: r.failed, skipped: r.skipped }),
  },
  async (event) => {
    const dry = isDry(event);
    const result = await syncAll({ dry });
    if (result.eligible || result.failed) {
      console.info(`[bank-sync] ${dry ? "DRY " : ""}eligible ${result.eligible} · synced ${result.synced} · failed ${result.failed} · skipped ${result.skipped}`);
    }
    return result;
  }
);
