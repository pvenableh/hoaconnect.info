/**
 * GET /api/cron/ai-memory-nightly — The nightly catch-up over the community's last day.
 *
 * Sends one Message Batch per community (fast model, half price) for the
 * conversations that need it, and reserves its cost against that community's
 * daily background ceiling. Nothing is written to memory here: the batch
 * collector (/api/cron/ai-batches) writes what comes back. Communities with AI,
 * memory or background learning off, or with no room left today, are skipped
 * before any read of their conversations. The platform pays; no wallet is touched.
 *
 * Auth: the cron secret (Vercel Cron sends GET) or an App Administrator by hand.
 * Body or query (optional): orgId, dryRun.
 */
import { requireCronOrAppAdmin } from "#core/server/utils/cron-auth";
import { cronJobHandler, dryRunInBody } from "#core/server/utils/job-heartbeat";
import { sweep } from "#core/server/utils/ai-memory-learn";
import { getBatchApi } from "#core/server/utils/llm/batch";

// allow-ai-access: a cron acts for the platform, not a person (docs/plan-ai-access.md §3.3); it is the community's own switches that gate it.
export default cronJobHandler(
  "ai-memory-nightly",
  { isDry: dryRunInBody, summarize: (r: any) => ({ organizations: r?.organizations ?? 0, queued: r?.queued ?? 0 }) },
  async (event) => {
    await requireCronOrAppAdmin(event);
    const dryRun = await dryRunInBody(event);
    const body = (await readBody(event).catch(() => null)) as { orgId?: string } | null;
    const orgId = body?.orgId ?? (getQuery(event).orgId as string | undefined) ?? null;
    return { ok: true, dryRun, via: "nightly", ...(await sweep("nightly", { api: getBatchApi(), now: new Date(), dryRun, orgId, deadline: Date.now() + 45_000 })) };
  },
);
