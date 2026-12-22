/**
 * One-off: restate `payment_transactions.stripe_fee` as Stripe's cost alone
 * (docs/spec-payments-owner.md §3.1; spec-payments-desk D-40). The webhook
 * used to store the balance transaction's whole `fee`, which on a direct
 * charge includes the platform's application fee. Now it stores the
 * `fee_details` of type `stripe_fee` and `tax` (fee-booking.ts
 * `stripeCostOf`); this rewrites the rows written before. From the same read it
 * fills `balance_transaction` and `available_on` where empty
 * (docs/spec-payout-clarity.md §4).
 *
 *   pnpm exec dotenv -- tsx scripts/restate-stripe-fee.ts            # dry run: prints each change
 *   pnpm exec dotenv -- tsx scripts/restate-stripe-fee.ts --apply    # writes them
 *   … --org <slug|id>                                                # one community
 *
 * TEST MODE ONLY (every org is test data, plan §7 rule 11): reads with
 * STRIPE_SECRET_KEY_TEST, refuses a live key, and touches only test rows
 * (`livemode = false`, or empty in a test community). A live charge cannot be
 * read with the test key: it is reported unread, never changed. Each charge is read where it lives: the community's
 * connected account for a direct charge, else the platform account.
 * Idempotent: a row already right is left alone.
 */
import Stripe from "stripe";
import { createDirectus, readItems, rest, staticToken, updateItem } from "@directus/sdk";
// Relative imports: the `#core` alias is Nuxt-only.
import { stripeCostOf, utcDayOfUnix } from "../core/shared/billing/fee-booking";
import { postLedgerLogged } from "../core/server/utils/ledger-writer";
import { testModeKeyOrRefuse } from "../core/server/utils/wallet-domains";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const ONLY = (() => {
  const i = args.indexOf("--org");
  return i >= 0 ? args[i + 1] : undefined;
})();

let key: string;
try {
  key = testModeKeyOrRefuse(process.env.STRIPE_SECRET_KEY_TEST, "restate-stripe-fee");
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
const { DIRECTUS_URL, DIRECTUS_STATIC_TOKEN } = process.env;
if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("DIRECTUS_URL and DIRECTUS_STATIC_TOKEN are required.");
  process.exit(2);
}
const stripe = new Stripe(key, { apiVersion: "2024-11-20.acacia" as unknown as Stripe.LatestApiVersion });
const directus = createDirectus(DIRECTUS_URL).with(staticToken(DIRECTUS_STATIC_TOKEN)).with(rest());
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Row = {
  id: string;
  stripe_charge_id?: string | null;
  stripe_payment_intent_id?: string | null;
  stripe_fee?: string | number | null;
  platform_fee?: string | number | null;
  balance_transaction?: string | null;
  available_on?: string | null;
  organization?: { id?: string; slug?: string | null; stripe_connect_account_id?: string | null } | null;
};

/** The charge's balance transaction, by the charge or else the intent's latest charge, where it lives. */
async function balanceOf(r: Row, account: string | null): Promise<{ chargeId: string; bt: Stripe.BalanceTransaction } | null> {
  for (const where of account ? [{ stripeAccount: account }, undefined] : [undefined]) {
    try {
      let ch: Stripe.Charge | null = null;
      if (r.stripe_charge_id) ch = await stripe.charges.retrieve(r.stripe_charge_id, { expand: ["balance_transaction"] }, where);
      else if (r.stripe_payment_intent_id) {
        const pi = await stripe.paymentIntents.retrieve(r.stripe_payment_intent_id, { expand: ["latest_charge.balance_transaction"] }, where);
        ch = pi.latest_charge && typeof pi.latest_charge === "object" ? pi.latest_charge : null;
      }
      const bt = ch?.balance_transaction;
      return ch && bt && typeof bt === "object" ? { chargeId: ch.id, bt } : null;
    } catch (err: any) {
      if (err?.code !== "resource_missing") throw err;
    }
  }
  return null;
}

async function main() {
  const rows = (await directus.request(
    readItems("payment_transactions" as never, {
      filter: {
        _and: [
          { status: { _in: ["succeeded", "refunded"] } },
          { _or: [{ stripe_charge_id: { _nnull: true } }, { stripe_payment_intent_id: { _starts_with: "pi_" } }] },
          // A test payment, or one in a test community written before `livemode` was recorded.
          { _or: [{ livemode: { _eq: false } }, { _and: [{ livemode: { _null: true } }, { organization: { payments_test_mode: { _eq: true } } }] }] },
          ...(ONLY ? [UUID.test(ONLY) ? { organization: { _eq: ONLY } } : { organization: { slug: { _eq: ONLY } } }] : []),
        ],
      },
      fields: ["id", "stripe_charge_id", "stripe_payment_intent_id", "stripe_fee", "platform_fee", "balance_transaction", "available_on", "organization.id", "organization.slug", "organization.stripe_connect_account_id"],
      limit: -1,
    } as never),
  )) as Row[];

  console.log(`${APPLY ? "APPLY" : "DRY RUN"} · test mode · ${rows.length} test payment(s)`);
  let changed = 0;
  let same = 0;
  let unread = 0;
  const touched = new Set<string>();
  for (const r of rows) {
    const where = r.organization?.slug ?? r.organization?.id ?? "?";
    const ref = r.stripe_charge_id ?? r.stripe_payment_intent_id;
    let found: Awaited<ReturnType<typeof balanceOf>> = null;
    try {
      found = await balanceOf(r, r.organization?.stripe_connect_account_id ?? null);
    } catch (e) {
      console.log(`  ! ${where} ${ref}: ${(e as Error).message}`);
    }
    if (!found) {
      unread++;
      console.log(`  ? ${where} ${ref}: no balance transaction found`);
      continue;
    }
    const bt = found.bt;
    const was = r.stripe_fee == null || r.stripe_fee === "" ? null : Math.round(Number(r.stripe_fee) * 100);
    const now = stripeCostOf(bt);
    const day = utcDayOfUnix(bt.available_on);
    const patch: Record<string, unknown> = {
      ...(was === now ? {} : { stripe_fee: now / 100 }),
      ...(!r.balance_transaction && bt.id ? { balance_transaction: bt.id } : {}),
      ...(!r.available_on && day ? { available_on: day } : {}),
    };
    if (!Object.keys(patch).length) {
      same++;
      continue;
    }
    changed++;
    const fmt = (c: number | null) => (c == null ? "—" : `$${(c / 100).toFixed(2)}`);
    const parts = (bt.fee_details ?? []).map((d) => `${d.type} ${fmt(d.amount)}`).join(", ");
    const says = [
      ...("stripe_fee" in patch ? [`stripe_fee ${fmt(was)} → ${fmt(now)}  (fee ${fmt(bt.fee)}: ${parts})`] : []),
      ...("balance_transaction" in patch ? [`balance_transaction → ${bt.id}`] : []),
      ...("available_on" in patch ? [`available_on → ${day}`] : []),
    ];
    console.log(`  ${where} ${found.chargeId}: ${says.join("; ")}`);
    if (APPLY) {
      await directus.request(updateItem("payment_transactions" as never, r.id as never, patch as never));
      if (r.organization?.id) touched.add(r.organization.id);
    }
  }
  for (const orgId of touched) await postLedgerLogged(directus as never, orgId);
  console.log(`${APPLY ? "Changed" : "Would change"} ${changed}; already right ${same}; unread ${unread}.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
