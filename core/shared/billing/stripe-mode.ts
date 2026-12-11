/**
 * Test mode per community (docs/spec-payments-exact.md §7, package 1.10).
 *
 * A community's Stripe mode is its own: `hoa_organizations.payments_test_mode`
 * puts it in test mode whatever the platform runs in; otherwise it follows the
 * platform's default (`STRIPE_MODE` → `NODE_ENV` on the server,
 * `BILLING_STRIPE_MODE` in the worker). Pure: the server, the worker and the
 * tests share it.
 *
 * Decision D-E: one `stripe_connect_account_id` field. The wall below keeps the
 * field's mode unambiguous: a community cannot change mode while it holds a
 * connected account or payments made in the other mode.
 */
export type StripeMode = "test" | "live";

export interface OrgModeFields {
  payments_test_mode?: boolean | null;
}

/** The words every test-mode screen and document carries (statements, receipts, emails). */
export const TEST_MODE_NOTICE = "Test mode: no real money moved.";

/** The community's mode: its flag, else the platform default. */
export function modeOfOrg(org: OrgModeFields | null | undefined, platformLive: boolean): StripeMode {
  if (org?.payments_test_mode === true) return "test";
  return platformLive ? "live" : "test";
}

/** The env var holding a mode's secret key (the billing worker reads env, not runtime config). */
export const secretKeyEnvFor = (mode: StripeMode): "STRIPE_SECRET_KEY_LIVE" | "STRIPE_SECRET_KEY_TEST" =>
  mode === "live" ? "STRIPE_SECRET_KEY_LIVE" : "STRIPE_SECRET_KEY_TEST";

/** The mode a Stripe object or event was made in, from its `livemode`. */
export const modeOfLivemode = (livemode: boolean | null | undefined): StripeMode => (livemode === true ? "live" : "test");

/**
 * Why a Stripe event must not be handled for a community in `expected` mode,
 * or null when the modes agree. A test event never books into a live
 * community, and a live event never into a test one.
 */
export function eventModeRefusal(eventLivemode: boolean | null | undefined, expected: StripeMode): string | null {
  const got = modeOfLivemode(eventLivemode);
  return got === expected ? null : `a ${got}-mode event for a ${expected}-mode community`;
}

export type ModeSwitchRefusal = "has_live_payments" | "has_test_payments" | "connect_account_in_other_mode";

/**
 * The wall. Switching to test is refused while the community has any payment
 * made in live mode; switching to live is refused while it has test payments
 * (books check rule 7: no test rows in a live community; reset the test data
 * first). And while the community holds a connected account, a switch that
 * changes the mode it actually runs in is refused: the one account field would
 * otherwise name an account of the other mode (D-E).
 */
export function modeSwitchRefusal(input: {
  from: StripeMode;
  to: StripeMode;
  liveTransactions: number;
  testTransactions: number;
  hasConnectAccount: boolean;
}): ModeSwitchRefusal | null {
  if (input.to === "test" && input.liveTransactions > 0) return "has_live_payments";
  if (input.to === "live" && input.testTransactions > 0) return "has_test_payments";
  if (input.from !== input.to && input.hasConnectAccount) return "connect_account_in_other_mode";
  return null;
}

export const MODE_SWITCH_MESSAGE: Readonly<Record<ModeSwitchRefusal, string>> = {
  has_live_payments: "This community has real payments, so it can't go into test mode.",
  has_test_payments: "This community has test payments. Reset its test data before it takes real payments.",
  connect_account_in_other_mode:
    "This community has a connected Stripe account in the other mode. Disconnect it before changing mode.",
};

/**
 * The mode a transaction row's money belongs to. A Stripe row says
 * (`livemode`); a row with none (a cheque recorded by hand, a QuickBooks
 * mirror, a payment written before the field) follows its community.
 */
export function modeOfRow(row: { livemode?: boolean | null }, communityMode: StripeMode): StripeMode {
  if (row.livemode === true) return "live";
  if (row.livemode === false) return "test";
  return communityMode;
}

/**
 * Whether a transaction row counts toward platform revenue: never a test
 * payment. Rows written before `livemode` existed (null) count only when the
 * platform itself is live.
 */
export function countsAsPlatformRevenue(row: { livemode?: boolean | null }, platformLive: boolean): boolean {
  if (row.livemode === false) return false;
  if (row.livemode === true) return true;
  return platformLive;
}

/**
 * Stripe's published test values, offered as one-tap fills in the pay sheet of
 * a test community only (https://docs.stripe.com/testing).
 */
export const STRIPE_TEST_FILLS = {
  card: { number: "4242 4242 4242 4242", expiry: "12 / 34", cvc: "123", zip: "12345" },
  bank: { routing: "110000000", account: "000123456789" },
} as const;
