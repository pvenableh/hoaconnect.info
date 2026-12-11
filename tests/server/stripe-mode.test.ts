import { describe, it, expect, afterEach, vi } from "vitest";
import { getStripeWebhookSecrets, isStripeLiveMode } from "#core/server/utils/stripe";

// isStripeLiveMode decides which Stripe key pair + webhook secret the app uses.
// STRIPE_MODE is an explicit override so the prod instance can run in test mode.
const orig = { mode: process.env.STRIPE_MODE, node: process.env.NODE_ENV };
afterEach(() => {
  if (orig.mode === undefined) delete process.env.STRIPE_MODE;
  else process.env.STRIPE_MODE = orig.mode;
  process.env.NODE_ENV = orig.node;
});

describe("isStripeLiveMode", () => {
  it("STRIPE_MODE=test wins even when NODE_ENV=production", () => {
    process.env.NODE_ENV = "production";
    process.env.STRIPE_MODE = "test";
    expect(isStripeLiveMode()).toBe(false);
  });

  it("STRIPE_MODE=live wins even when NODE_ENV=development", () => {
    process.env.NODE_ENV = "development";
    process.env.STRIPE_MODE = "live";
    expect(isStripeLiveMode()).toBe(true);
  });

  it("is case-insensitive", () => {
    process.env.NODE_ENV = "production";
    process.env.STRIPE_MODE = "TEST";
    expect(isStripeLiveMode()).toBe(false);
  });

  it("falls back to NODE_ENV when STRIPE_MODE is unset", () => {
    delete process.env.STRIPE_MODE;
    process.env.NODE_ENV = "production";
    expect(isStripeLiveMode()).toBe(true);
    process.env.NODE_ENV = "development";
    expect(isStripeLiveMode()).toBe(false);
  });

  it("an unrecognized STRIPE_MODE falls back to NODE_ENV", () => {
    process.env.STRIPE_MODE = "sandbox";
    process.env.NODE_ENV = "production";
    expect(isStripeLiveMode()).toBe(true);
  });
});

// The webhook route accepts the account endpoint's secret and the Connect
// endpoint's secret: Stripe keeps those event scopes on separate endpoints.
// Both modes' endpoints are accepted (a test community's events are test-mode
// events on a live platform), each secret tagged with its mode, the platform's
// mode first (spec-payments-exact §7).
describe("getStripeWebhookSecrets", () => {
  const ALL = {
    stripeWebhookSecret: "whsec_base",
    stripeWebhookSecretTest: "whsec_test",
    stripeWebhookSecretLive: "whsec_live",
    stripeWebhookSecretConnectTest: "whsec_connect_test",
    stripeWebhookSecretConnectLive: "whsec_connect_live",
  };
  const withConfig = (config: Record<string, string | undefined>) => vi.stubGlobal("useRuntimeConfig", () => config);

  it("live platform: the live pair first, then the test pair, each with its mode", () => {
    process.env.STRIPE_MODE = "live";
    withConfig(ALL);
    expect(getStripeWebhookSecrets()).toEqual([
      { secret: "whsec_live", mode: "live" },
      { secret: "whsec_connect_live", mode: "live" },
      { secret: "whsec_test", mode: "test" },
      { secret: "whsec_connect_test", mode: "test" },
    ]);
  });

  it("test platform: the test pair first", () => {
    process.env.STRIPE_MODE = "test";
    withConfig(ALL);
    expect(getStripeWebhookSecrets().map((s) => s.secret)).toEqual(["whsec_test", "whsec_connect_test", "whsec_live", "whsec_connect_live"]);
  });

  it("the base secret stands in for the platform mode's account secret only", () => {
    process.env.STRIPE_MODE = "live";
    withConfig({ stripeWebhookSecret: "whsec_base", stripeWebhookSecretConnectLive: "" });
    expect(getStripeWebhookSecrets()).toEqual([{ secret: "whsec_base", mode: "live" }]);
  });

  it("lists a secret once when both are the same", () => {
    process.env.STRIPE_MODE = "live";
    withConfig({ stripeWebhookSecretLive: "whsec_same", stripeWebhookSecretConnectLive: "whsec_same" });
    expect(getStripeWebhookSecrets()).toEqual([{ secret: "whsec_same", mode: "live" }]);
  });

  it("is empty when nothing is configured", () => {
    process.env.STRIPE_MODE = "live";
    withConfig({});
    expect(getStripeWebhookSecrets()).toEqual([]);
  });
});
