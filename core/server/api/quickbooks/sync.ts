/**
 * The QuickBooks sync cron (docs/spec-quickbooks.md §4; Decided 9) — Vercel
 * Cron, every ten minutes.
 *
 *   ?dry=1   count the links that would sync, call nothing (not recorded as a run)
 *
 * Dirty links first (the webhook marked them), then live links an hour since
 * their last run, then backfills; each pass bounded (25 s) and all of them
 * within the function's budget (syncDue in core/server/quickbooks/sync.ts).
 * A link another pass holds is skipped. Before `pnpm create:quickbooks` is
 * applied it logs and answers 200 with `schemaMissing: true`.
 *
 * `sync.ts`, not `sync.get.ts`: the bank and connections crons' shape (see
 * cron-auth.ts). Gate: CRON_SECRET, or an App Admin's session (via cronJobHandler).
 */
import { cronJobHandler } from "../../utils/job-heartbeat";
import { syncDue, type SyncDueResult } from "#core/server/quickbooks/sync";

const isDry = (event: Parameters<typeof getQuery>[0]) => {
  const q = getQuery(event);
  return q.dry === "1" || q.dry === "true";
};

export default cronJobHandler<SyncDueResult>(
  "quickbooks-sync",
  {
    isDry,
    summarize: (r) => ({ schemaMissing: r.schemaMissing, eligible: r.eligible, ran: r.ran, busy: r.busy, failed: r.failed, deferred: r.deferred }),
  },
  async (event) => {
    const dry = isDry(event);
    const result = await syncDue({ dry });
    if (result.eligible || result.failed) {
      console.info(`[quickbooks-sync] ${dry ? "DRY " : ""}eligible ${result.eligible} · ran ${result.ran} · busy ${result.busy} · failed ${result.failed} · deferred ${result.deferred}`);
    }
    return result;
  }
);
