/**
 * Stub the Nitro auto-imports of core/server/utils/stripe.ts that a route
 * calls as globals, with the real implementations (spec-payments-exact §7).
 * They read the stubbed `useRuntimeConfig` and `getTypedDirectus`, and the
 * `Stripe` constructor the test file mocks, so the key a route reaches is the
 * one the real code chooses.
 */
import { vi } from "vitest";
import * as real from "#core/server/utils/stripe";

export function stubStripeModeGlobals(): void {
  vi.stubGlobal("platformStripeMode", real.platformStripeMode);
  vi.stubGlobal("paymentModeFieldsOn", real.paymentModeFieldsOn);
  vi.stubGlobal("getStripeForMode", real.getStripeForMode);
  vi.stubGlobal("getStripeFor", real.getStripeFor);
  vi.stubGlobal("stripeModeFor", real.stripeModeFor);
}

/** `getStripeWebhookSecrets()` as the route sees it: each secret with its mode. */
export const testSecrets = (...secrets: string[]) => secrets.map((secret) => ({ secret, mode: "test" as const }));
