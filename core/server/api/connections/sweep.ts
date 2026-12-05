/**
 * The nightly connections sweep (docs/spec-connections.md; Decided 4) —
 * Vercel Cron, 03:40 UTC.
 *
 *   ?dry=1   count what would go, delete nothing (not recorded as a run)
 *
 * Deletes view-log rows older than two years and connections paused longer
 * than 90 days (with their sealed credentials), and QuickBooks sync runs
 * older than a year: sweepConnections in
 * core/server/connections/sweep.ts.
 *
 * `sweep.ts`, not `sweep.post.ts`: Vercel Cron issues GET (see cron-auth.ts).
 * Gate: CRON_SECRET, or an App Admin's session (via cronJobHandler).
 */
import { cronJobHandler } from "../../utils/job-heartbeat";
import { sweepConnections, type ConnectionsSweep } from "#core/server/connections/sweep";

const isDry = (event: Parameters<typeof getQuery>[0]) => {
  const q = getQuery(event);
  return q.dry === "1" || q.dry === "true";
};

export default cronJobHandler<ConnectionsSweep>(
  "connections-sweep",
  {
    isDry,
    summarize: (r) => ({ viewsDeleted: r.viewsDeleted, connectionsDeleted: r.connectionsDeleted, runsDeleted: r.runsDeleted }),
  },
  async (event) => {
    const result = await sweepConnections({ dry: isDry(event) });
    if (result.viewsDeleted || result.connectionsDeleted || result.runsDeleted) {
      console.info(`[connections-sweep] ${result.dry ? "DRY " : ""}views ${result.viewsDeleted} · paused connections ${result.connectionsDeleted} · QuickBooks runs ${result.runsDeleted ?? 0}`);
    }
    return result;
  }
);
