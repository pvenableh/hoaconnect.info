/**
 * scripts/sync-stripe-payouts.ts runs in test mode only (spec-payments-desk
 * §7.2): a live key, or no test key, stops it before Stripe or Directus is
 * touched.
 */
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";

const SCRIPT = resolve(__dirname, "../../scripts/sync-stripe-payouts.ts");
const run = (env: Record<string, string>) =>
  spawnSync(process.execPath, ["--import", "tsx", SCRIPT, "--org", "payments-test"], {
    env: { PATH: process.env.PATH ?? "", DIRECTUS_URL: "http://127.0.0.1:9", DIRECTUS_STATIC_TOKEN: "x", ...env },
    encoding: "utf8",
    timeout: 60_000,
  });

describe("sync-stripe-payouts", () => {
  it("refuses a live key", () => {
    const r = run({ STRIPE_SECRET_KEY_TEST: "sk_live_abc" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Refused: this is a live Stripe key. sync-stripe-payouts runs in test mode only.");
  }, 60_000);

  it("refuses a restricted live key and a missing key", () => {
    expect(run({ STRIPE_SECRET_KEY_TEST: "rk_live_abc" }).status).toBe(1);
    const none = run({});
    expect(none.status).toBe(1);
    expect(none.stderr).toContain("No Stripe test key");
  }, 60_000);
});
