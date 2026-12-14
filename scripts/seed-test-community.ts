/**
 * Make or reset the payments test community (spec-payments-exact §8, package 1.11).
 *
 *   pnpm tsx --env-file=.env scripts/seed-test-community.ts            # dry run: reads, writes nothing
 *   pnpm tsx --env-file=.env scripts/seed-test-community.ts --apply    # makes / resets it
 *
 * "Payments Test HOA" (/payments-test) runs in Stripe TEST mode with a test-mode
 * connected account, an owner (units 201 and 202, 202 shared with a co-owner), a
 * treasurer seat, a manager holding the `billing` grant, an admin, split dues,
 * open charges, and one of each payment state (autopay, a pay link, a bank
 * payment on its way and a returned one, a payment plan, reserve money routed
 * or swept). Re-running it puts the payment data back (the same thing the
 * operator's "Reset test data" route does), walk data included.
 *
 * Sign-ins go ONLY to `.env.test-users` (gitignored, mode 600); the committed
 * `.env.test-users.example` shows the shape. Passwords are never printed.
 * Every address is on example.com (reserved, no mail server); the billing worker also
 * sends a test community's notices through SendGrid's sandbox.
 * Refuses any key that is not `sk_test_`.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import Stripe from "stripe";
import { payLinkKeys } from "../core/shared/billing/pay-link-token";
import { TEST_COMMUNITY, TEST_PEOPLE, ensureTestCard, loginKeys, seedTestCommunity, type ConnectResult, type TestPersonKey } from "../core/shared/test-community/seed";

const FILE = ".env.test-users";
const apply = process.argv.includes("--apply");
const { DIRECTUS_URL, DIRECTUS_STATIC_TOKEN, STRIPE_SECRET_KEY_TEST } = process.env;

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}
if (apply && !STRIPE_SECRET_KEY_TEST?.startsWith("sk_test_")) {
  console.error("❌ STRIPE_SECRET_KEY_TEST is missing or is not a sk_test_ key");
  process.exit(1);
}

const stored = new Map<string, string>();
if (existsSync(FILE)) {
  for (const line of readFileSync(FILE, "utf8").split("\n")) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line);
    if (m) stored.set(m[1], m[2]);
  }
}
const envKey = (k: TestPersonKey, part: "EMAIL" | "PASSWORD") => `TEST_${k.toUpperCase()}_${part}`;
const fresh = new Map<TestPersonKey, string>();
// Meets the sign-up rules: upper, lower, number, 8+. Kept when the file already has one.
const passwordFor = (k: TestPersonKey): string => {
  if (!fresh.has(k)) fresh.set(k, stored.get(envKey(k, "PASSWORD")) || `Pt1-${randomBytes(15).toString("base64url")}`);
  return fresh.get(k)!;
};

async function ensureConnect(existingId: string | null): Promise<ConnectResult> {
  const stripe = new Stripe(STRIPE_SECRET_KEY_TEST!);
  let acct: Stripe.Account;
  if (existingId) {
    acct = await stripe.accounts.retrieve(existingId);
  } else {
    // A test-mode Custom account filled with Stripe's published test values, so it can
    // take card and bank payments without anyone clicking through hosted onboarding.
    const address = { line1: "address_full_match", city: "Schenectady", state: "NY", postal_code: "12345" };
    acct = await stripe.accounts.create({
      type: "custom",
      country: "US",
      business_type: "company",
      capabilities: { card_payments: { requested: true }, transfers: { requested: true }, us_bank_account_ach_payments: { requested: true } },
      business_profile: { name: TEST_COMMUNITY.name, mcc: "8641", url: "https://accessible.stripe.com", product_description: "HOA dues (test)" },
      company: { name: TEST_COMMUNITY.name, tax_id: "000000000", phone: "0000000000", address },
      external_account: "btok_us",
      tos_acceptance: { date: Math.floor(Date.now() / 1000), ip: "127.0.0.1" },
      metadata: { app: "hoaconnect", purpose: "payments-test-community" },
    });
    await stripe.accounts.createPerson(acct.id, {
      first_name: "Test", last_name: "Person", dob: { day: 1, month: 1, year: 1901 }, ssn_last_4: "0000", id_number: "000000000",
      phone: "0000000000", email: "person@payments-test.example.com", address,
      relationship: { representative: true, owner: true, director: true, executive: true, title: "Board", percent_ownership: 100 },
    });
    acct = await stripe.accounts.update(acct.id, { company: { owners_provided: true, directors_provided: true, executives_provided: true } });
  }
  for (let i = 0; i < 24 && !acct.charges_enabled; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    acct = await stripe.accounts.retrieve(acct.id);
  }
  return { id: acct.id, chargesEnabled: !!acct.charges_enabled, payoutsEnabled: !!acct.payouts_enabled };
}

function today(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TEST_COMMUNITY.timezone }).format(new Date());
}

console.log(`\nPayments test community ${apply ? "(APPLY)" : "(DRY RUN: nothing is written)"}\n`);
seedTestCommunity(
  { baseUrl: DIRECTUS_URL, token: DIRECTUS_STATIC_TOKEN, dry: !apply, log: (m) => console.log(m) },
  {
    passwordFor: apply ? passwordFor : () => null,
    ensureConnect,
    today: today(),
    // Not called on a dry run.
    card: (account, who) => ensureTestCard(new Stripe(STRIPE_SECRET_KEY_TEST!), account, who),
    payLinkKey: payLinkKeys(process.env.PAY_LINK_SECRET)[0] ?? null,
  }
)
  .then((r) => {
    if (!apply) {
      console.log(`\nDry run complete: ${r.created ? "the community would be created" : "the community exists and would be repaired and reset"}. Run with --apply to write.`);
      return;
    }
    const lines: string[] = [];
    for (const p of TEST_PEOPLE) {
      if (!p.login) continue;
      lines.push(`${envKey(p.key, "EMAIL")}=${p.email}`, `${envKey(p.key, "PASSWORD")}=${passwordFor(p.key)}`);
    }
    writeFileSync(FILE, `# Local sign-ins for /${TEST_COMMUNITY.slug}. Gitignored; never share.\n${lines.join("\n")}\n`, { mode: 0o600 });
    chmodSync(FILE, 0o600);
    console.log(`\n✓ Seeded /${TEST_COMMUNITY.slug} (${r.orgId}): ${r.reset.charges} open charges, ${r.reset.states} payment-state rows. Sign-ins for ${loginKeys().join(", ")} are in ${FILE}.`);
  })
  .catch((e) => {
    console.error("\n❌", e.message);
    process.exit(1);
  });
