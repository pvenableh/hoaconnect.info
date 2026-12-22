/**
 * The daily routed payouts (docs/spec-fund-routing.md §4.7, package 6.2b) —
 * Vercel Cron, 14:00 UTC (after the billing worker).
 *
 *   ?dry=1        plan and answer, write nothing and send nothing (not recorded as a run)
 *   ?org=<id>     one community only (an App Admin by hand)
 *
 * For every community with `fund_routing = routed`: one manual payout per
 * payout account for what its funds are owed, never more than Stripe's
 * available balance, restricted funds first (core/server/utils/route-payouts.ts).
 * A live-mode community runs only with a live key and `FUND_ROUTING_LIVE=1`
 * (D-177); a test-mode one only with a test key. One community failing does
 * not stop the others.
 *
 * `run.ts`, not `run.post.ts` as the spec names it: Vercel Cron issues GET
 * (see cron-auth.ts). Gate: CRON_SECRET, or an App Admin's session (via
 * cronJobHandler).
 */
import { readItems } from "@directus/sdk";
import { cronJobHandler } from "../../../utils/job-heartbeat";
import { ROUTE_ORG_FIELDS, routeKeyRefusal, runRoutePayouts, type RouteOrg, type RouteRunResult } from "../../../utils/route-payouts";
import { modeOfOrg } from "#core/shared/billing/stripe-mode";
import { postLedgerSafely } from "#core/server/utils/ledger-post";

interface RouteRunSummary {
  communities: number;
  sent: number;
  sentCents: number;
  refused: number;
  failed: number;
  runs: Array<Pick<RouteRunResult, "orgId" | "runDate" | "status" | "availableCents"> & { payouts: number; cents: number; problems: string[]; refused?: string; error?: string }>;
}

const isDry = (event: Parameters<typeof getQuery>[0]) => {
  const q = getQuery(event);
  return q.dry === "1" || q.dry === "true";
};

export default cronJobHandler<RouteRunSummary>(
  "route-payouts",
  { isDry, summarize: (r) => ({ communities: r.communities, sent: r.sent, sentCents: r.sentCents, refused: r.refused, failed: r.failed }) },
  async (event) => {
    const dry = isDry(event);
    const only = String(getQuery(event).org ?? "").trim();
    const directus = getTypedDirectus();
    const orgs = ((await directus.request(
      readItems("hoa_organizations" as never, {
        filter: { fund_routing: { _eq: "routed" }, ...(only ? { id: { _eq: only } } : {}) },
        fields: [...ROUTE_ORG_FIELDS],
        limit: -1,
      } as never)
    )) ?? []) as RouteOrg[];

    const out: RouteRunSummary = { communities: orgs.length, sent: 0, sentCents: 0, refused: 0, failed: 0, runs: [] };
    for (const org of orgs) {
      const mode = modeOfOrg(org, isStripeLiveMode());
      const key = mode === "live" ? useRuntimeConfig().stripeSecretKeyLive : useRuntimeConfig().stripeSecretKeyTest;
      const refused = routeKeyRefusal({ mode, key: key as string | undefined, liveFlag: process.env.FUND_ROUTING_LIVE });
      if (refused) {
        out.refused++;
        out.runs.push({ orgId: org.id, runDate: "", status: "skipped", availableCents: 0, payouts: 0, cents: 0, problems: [], refused });
        console.warn(`[route-payouts] ${org.id}: ${refused}`);
        continue;
      }
      try {
        const r = await runRoutePayouts({ directus, stripe: getStripeForMode(mode), read: (specs) => readItemsBatch(specs as never) as Promise<Record<string, any[]>>, org, apply: !dry });
        if (!dry) await postLedgerSafely(org.id);
        const made = r.sends.filter((s) => s.payoutId);
        out.sent += made.length;
        out.sentCents += made.reduce((s, x) => s + x.cents, 0);
        out.runs.push({
          orgId: org.id, runDate: r.runDate, status: r.status, availableCents: r.availableCents,
          payouts: made.length, cents: made.reduce((s, x) => s + x.cents, 0), problems: r.problems.map((p) => p.code),
        });
        console.info(`[route-payouts] ${dry ? "DRY " : ""}${org.id} ${r.runDate}: ${r.status}, ${made.length} payout(s), available ${r.availableCents}c`);
      } catch (e) {
        out.failed++;
        out.runs.push({ orgId: org.id, runDate: "", status: "skipped", availableCents: 0, payouts: 0, cents: 0, problems: [], error: (e as Error).message });
        console.error(`[route-payouts] ${org.id} failed:`, e);
      }
    }
    return out;
  }
);
