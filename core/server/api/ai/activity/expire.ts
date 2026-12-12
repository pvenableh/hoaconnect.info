/**
 * /api/ai/activity/expire — the daily sweep that drops the text of AI turns
 * older than a year (docs/plan-ai-access.md §2.19). The numbers stay. Cron
 * secret (Vercel Cron) or an App Admin; `dryRun` counts and changes nothing.
 */
import { clearOldAiText } from "#core/server/utils/ai-activity";
import { requireCronOrAppAdmin } from "#core/server/utils/cron-auth";
import { cronJobHandler, dryRunInBody } from "#core/server/utils/job-heartbeat";

// allow-ai-access: a cron acts for the platform, not a person; no model is called.
export default cronJobHandler(
  "ai-activity-expire",
  { isDry: dryRunInBody, summarize: (r: any) => ({ cleared: r?.cleared ?? 0 }) },
  async (event) => {
    await requireCronOrAppAdmin(event);
    const dryRun = await dryRunInBody(event);
    return { ...(await clearOldAiText(new Date(), { dryRun })), dryRun };
  },
);
