// POST /api/demo/reset — restore the public demo orgs to a clean baseline.
//
// Purges visitor-added content, then re-runs the idempotent seed (same shared
// code as `pnpm seed:demo`) so landing/hero/amenities/members/AI-wallet return
// to their starting state. Intended for a nightly cron. Authorized via the
// cron secret or a signed-in App Administrator (`requireCronOrAppAdmin`) —
// it wipes and reseeds the demo orgs, so an ordinary session must not reach
// it. No-op (404) when demo creds aren't configured.
//
// The seed writes the demo's Ledger rows directly, so `writeAuditEntry`'s
// indexer never sees them. The reset therefore indexes the demo orgs' unindexed
// entries itself, so Ask can cite them without a manual backfill. Bounded and
// failure-proof: an embedding outage leaves the reset a success.

import { readItems } from "@directus/sdk";
import { seedDemos, purgeDemoContent, DEMO_SLUGS, type DemoUser } from "#core/shared/demo/seed";
import { indexUnindexedLedgerEntriesSafely, type SweepResult } from "../../utils/ledger-index";
import { requireCronOrAppAdmin } from "../../utils/cron-auth";
import { connectionKeysFromRuntime, type ConnectionKeys } from "../../utils/connection-secrets";

export default defineEventHandler(async (event) => {
  await requireCronOrAppAdmin(event);

  const config = useRuntimeConfig();
  const email = config.demoUserEmail as string | undefined;
  const password = config.demoUserPassword as string | undefined;
  const baseUrl = config.directus.url as string | undefined;
  const token = config.directus.staticToken as string | undefined;
  if (!email || !password || !baseUrl || !token) {
    throw createError({ statusCode: 404, statusMessage: "Demo is not configured" });
  }

  const user: DemoUser = { email, password, first_name: "Demo", last_name: "Admin" };
  // The demo connections' sealed `{}` (core/shared/demo/connections.ts); without a key they are left as they are.
  let connectionKeys: ConnectionKeys | null = null;
  try {
    connectionKeys = connectionKeysFromRuntime();
  } catch {
    console.warn("[demo:reset] connections key not configured: demo connections not created");
  }
  const io = { baseUrl, token, log: (m: string) => console.log(`[demo:reset] ${m}`), connectionKeys };

  const purged = await purgeDemoContent(io);
  await seedDemos(io, user);

  const ledgerIndex = await indexDemoLedger();
  io.log(`ledger index: ${JSON.stringify(ledgerIndex)}`);

  return { success: true, purged, ledgerIndex };
});

/** Index the demo orgs' Ledger entries the seed wrote. Never throws. */
async function indexDemoLedger(): Promise<SweepResult | { ran: false; error: string }> {
  if (!isRagConfigured()) return { ran: false, error: "rag not configured" };
  try {
    const orgs = (await getTypedDirectus().request(
      readItems("hoa_organizations", {
        filter: { slug: { _in: [...DEMO_SLUGS] } },
        fields: ["id"] as any,
        limit: DEMO_SLUGS.length,
      })
    )) as Array<{ id: string }>;
    return await indexUnindexedLedgerEntriesSafely(orgs.map((o) => String(o.id)));
  } catch (err: any) {
    console.warn("[demo:reset] ledger indexing skipped:", err?.message || err);
    return { ran: false, error: String(err?.message || err) };
  }
}
