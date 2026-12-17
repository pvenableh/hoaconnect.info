/**
 * GET /api/cron/ai-batches — collects the finished background-learning batches.
 *
 * Reads the requests waiting in a batch (ai_activity, surface "background",
 * route "queued"), asks the Message Batches API which batches have ended, and
 * writes recaps and facts through the same refusals as chat (never about a
 * resident, never a secret). A failed or expired request is recorded as failed
 * and writes nothing; one that never ends is dropped after 26 hours. A community
 * that turned a switch off while its batch ran gets nothing written.
 *
 * Auth: the cron secret (Vercel Cron sends GET) or an App Administrator by hand.
 */
import { requireCronOrAppAdmin } from "#core/server/utils/cron-auth";
import { cronJobHandler, dryRunInBody } from "#core/server/utils/job-heartbeat";
import { collect } from "#core/server/utils/ai-memory-learn";
import { getBatchApi } from "#core/server/utils/llm/batch";

/** The function's budget is 60s; stop starting work at 45s so the rest waits for the next poll. */
const BUDGET_MS = 45_000;

// allow-ai-access: a cron acts for the platform, not a person (docs/plan-ai-access.md §3.3); no model is called here, only results read.
export default cronJobHandler(
  "ai-batches",
  { isDry: dryRunInBody, summarize: (r: any) => ({ applied: r?.applied ?? 0, failed: r?.failed ?? 0, memories: r?.memories ?? 0 }) },
  async (event) => {
    await requireCronOrAppAdmin(event);
    const dryRun = await dryRunInBody(event);
    return { ok: true, dryRun, ...(await collect({ api: getBatchApi(), now: new Date(), dryRun, deadline: Date.now() + BUDGET_MS })) };
  },
);
