/**
 * Call 43, one time: fill `payment_transactions.landed_bank_account` for payments that already exist, from today's
 * settings (the pay-to, then Operating's first bank account), by running the same derivation the writer runs. A payment
 * that already has the field, or has a record of where it landed, is left as the derivation says.
 *
 *   pnpm tsx --env-file=.env scripts/backfill-payment-landed-bank.ts --org <slug> [--apply]   (dry run without --apply)
 *
 * Only the two test communities (books-test-small, books-test-large). Run `pnpm ledger:rebuild --org <slug>` after.
 */
import { createDirectus, rest, staticToken, readItems } from "@directus/sdk";
import { derivedFrom, readLedgerSources, saveLandedBanks } from "../core/server/utils/ledger-writer";

const ALLOWED = ["books-test-small", "books-test-large"];
const { DIRECTUS_URL, DIRECTUS_STATIC_TOKEN } = process.env;
const args = process.argv.slice(2);
const slug = args.includes("--org") ? args[args.indexOf("--org") + 1] : undefined;
const apply = args.includes("--apply");

async function main() {
  if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) throw new Error("DIRECTUS_URL and DIRECTUS_STATIC_TOKEN are required.");
  if (!slug || !ALLOWED.includes(slug)) throw new Error(`--org must be one of: ${ALLOWED.join(", ")}.`);
  const client = createDirectus(DIRECTUS_URL).with(staticToken(DIRECTUS_STATIC_TOKEN)).with(rest());
  const [org] = (await client.request(readItems("hoa_organizations" as never, { fields: ["id"], filter: { slug: { _eq: slug } }, limit: 1 } as never))) as Array<{ id: string }>;
  if (!org) throw new Error(`No community "${slug}".`);
  const src = await readLedgerSources(client, org.id);
  const derived = derivedFrom(src, new Date(), false);
  const store = derived.landedStore ?? [];
  console.log(`${slug}: ${store.length} direct payment(s) to fill${apply ? "" : " (dry run)"}.`);
  if (apply) console.log(`Saved ${await saveLandedBanks(client, store)}.`);
}
main().catch((e) => {
  console.error(e?.errors?.[0]?.message ?? e);
  process.exit(1);
});
