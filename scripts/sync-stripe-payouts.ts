/**
 * Backfill a community's recent Stripe payouts into `stripe_payouts`
 * (docs/spec-payments-desk.md §7.2, package 4.5a): each payout stored as the
 * webhook stores it, and each paid automatic payout itemised (its payments get
 * `payout`, the rest goes to `items`). Uses core/server/utils/payouts.ts, the
 * same code the webhook runs.
 *
 *   pnpm exec dotenv -- tsx scripts/sync-stripe-payouts.ts --org <slug|id>            # dry run: prints what it would write
 *   pnpm exec dotenv -- tsx scripts/sync-stripe-payouts.ts --org <slug|id> --apply    # writes it
 *   … --limit 20                                                                       # how many recent payouts (default 20, max 100)
 *
 * TEST MODE ONLY: reads with STRIPE_SECRET_KEY_TEST and refuses a live key;
 * refuses a community that is not in test mode. Reads payouts only: it never
 * creates a payout or changes a payout schedule. Idempotent: a payout already
 * stored and itemised writes nothing.
 */
import Stripe from "stripe";
import { createDirectus, readItems, rest, staticToken } from "@directus/sdk";
// Relative imports: the `#core` alias is Nuxt-only.
import { testModeKeyOrRefuse } from "../core/server/utils/wallet-domains";
import { postLedgerLogged } from "../core/server/utils/ledger-writer";
import { bookPayout } from "../core/server/utils/payouts";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const argOf = (flag: string) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};
const ONLY = argOf("--org");
const LIMIT = Math.min(100, Math.max(1, Number(argOf("--limit") ?? 20) || 20));

let key: string;
try {
  key = testModeKeyOrRefuse(process.env.STRIPE_SECRET_KEY_TEST, "sync-stripe-payouts");
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
if (!ONLY) {
  console.error("--org <slug|id> is required.");
  process.exit(2);
}
const { DIRECTUS_URL, DIRECTUS_STATIC_TOKEN } = process.env;
if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("DIRECTUS_URL and DIRECTUS_STATIC_TOKEN are required.");
  process.exit(2);
}
const stripe = new Stripe(key, { apiVersion: "2024-11-20.acacia" as unknown as Stripe.LatestApiVersion });
const directus = createDirectus(DIRECTUS_URL).with(staticToken(DIRECTUS_STATIC_TOKEN)).with(rest());
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const usd = (c: number) => `$${(c / 100).toFixed(2)}`;

async function main() {
  const [org] = (await directus.request(
    readItems("hoa_organizations" as never, {
      filter: UUID.test(ONLY!) ? { id: { _eq: ONLY } } : { slug: { _eq: ONLY } },
      fields: ["id", "slug", "name", "payments_test_mode", "stripe_connect_account_id"],
      limit: 1,
    } as never),
  )) as Array<{ id: string; slug: string; name: string; payments_test_mode?: boolean | null; stripe_connect_account_id?: string | null }>;
  if (!org) {
    console.error(`No community "${ONLY}".`);
    process.exit(2);
  }
  if (!org.payments_test_mode) {
    console.error(`Refused: ${org.slug} is not in payments test mode. sync-stripe-payouts runs in test mode only.`);
    process.exit(1);
  }
  const account = org.stripe_connect_account_id;
  if (!account) {
    console.error(`${org.slug} has no connected Stripe account.`);
    process.exit(2);
  }

  const list = await stripe.payouts.list({ limit: LIMIT }, { stripeAccount: account });
  console.log(`${APPLY ? "APPLY" : "DRY RUN"} · test mode · ${org.slug} (${account}) · ${list.data.length} payout(s)`);
  let stored = 0;
  let unchanged = 0;
  for (const p of list.data) {
    if (p.livemode) {
      console.log(`  ! ${p.id}: live payout, skipped`);
      continue;
    }
    const r = await bookPayout({ directus, stripe, payout: p as never, account, write: APPLY });
    const what = r.skipped ? `skipped (${r.skipped})` : r.created ? "new" : r.changed?.length ? `update ${r.changed.join(", ")}` : "already stored";
    if (r.created || r.changed?.length) stored++;
    else unchanged++;
    const arrival = p.arrival_date ? new Date(p.arrival_date * 1000).toISOString().slice(0, 10) : "—";
    console.log(`  ${p.id} ${usd(p.amount)} ${r.status ?? p.status} ${p.automatic ? "automatic" : "manual"} arrives ${arrival}: ${what}`);
    const it = r.itemised;
    if (it) {
      console.log(
        `      ${it.named}/${it.payments} payment(s) named (${it.linked.length} to link) · gross $${it.gross.toFixed(2)} − fees $${it.fees.toFixed(2)} · refunds $${it.refunds.toFixed(2)} · other $${it.other.toFixed(2)} · ${it.items.length} item(s)`,
      );
      for (const i of it.items) console.log(`        · ${i.type} ${i.ref ?? i.bt} $${i.amount.toFixed(2)}`);
    }
  }
  if (APPLY && stored) await postLedgerLogged(directus as never, org.id);
  console.log(`${APPLY ? "Wrote" : "Would write"} ${stored}; unchanged ${unchanged}.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
