/**
 * Types the year to date from a community's old books onto its opening (docs/plan-fund-ledger.md call 40; package M.1).
 *
 *   pnpm tsx scripts/set-opening-year-to-date.ts --org <slug> --file ytd.json [--apply]
 *
 * ytd.json: [{ "fund": "<fund id>" | null (Operating), "kind": "income" | "expense" | "waived", "category": "monthly_dues" | "insurance" | ..., "cents": 123456 }, ...]
 * Dry run by default: checks the file, prints the chart lines the opening entry will carry, writes nothing.
 * Refuses a community that keeps no fund ledger (605 Lincoln never) and a missing or draft opening. After an apply,
 * `pnpm ledger:rebuild --org <slug>` posts it (a signed-off month refuses). Sends nothing to anyone.
 * Needs FUND_LEDGER=1, DIRECTUS_URL, DIRECTUS_STATIC_TOKEN.
 */
import { readFileSync } from "node:fs";
import { createDirectus, rest, staticToken, readItems, updateItem } from "@directus/sdk";
import { ledgerScope } from "../core/shared/ledger/books/scope";
import { yearToDateLines } from "../core/shared/ledger/books/year-to-date";

const args = process.argv.slice(2);
const val = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const { DIRECTUS_URL, DIRECTUS_STATIC_TOKEN } = process.env;
if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) throw new Error("DIRECTUS_URL and DIRECTUS_STATIC_TOKEN are required.");
if (process.env.FUND_LEDGER !== "1") throw new Error("FUND_LEDGER=1 is required.");
const slug = val("--org");
const file = val("--file");
if (!slug || !file) throw new Error("--org <slug> and --file <ytd.json> are required.");
const entries = JSON.parse(readFileSync(file, "utf8"));
if (!Array.isArray(entries)) throw new Error("The file must be a list.");
const lines = yearToDateLines(entries); // throws a plain message on a bad line

const client = createDirectus(DIRECTUS_URL).with(staticToken(DIRECTUS_STATIC_TOKEN)).with(rest());
const [org] = (await client.request(readItems("hoa_organizations" as never, { fields: ["id", "slug", "modules", "payment_setup", "books_start_date"], filter: { slug: { _eq: slug } }, limit: 1 } as never))) as any[];
if (!org) throw new Error(`No community "${slug}".`);
const scope = ledgerScope(org, "1");
if (!scope.on) throw new Error(`${slug} keeps no fund ledger (${scope.why}).`);
const [opening] = (await client.request(readItems("books_openings" as never, { fields: ["id", "state"], filter: { organization: { _eq: org.id } }, limit: 1 } as never))) as any[];
if (!opening) throw new Error(`${slug} has no opening yet.`);
if (opening.state !== "open") throw new Error(`${slug}'s opening is still a draft; open it first.`);

console.log(`${slug}: ${lines.length} year-to-date lines (signed cents, debit positive):`);
for (const l of lines) console.log(`  ${l.fund ?? "Operating"}  ${l.account}  ${l.cents}`);
if (!args.includes("--apply")) {
  console.log("Dry run: nothing written. Add --apply to store them.");
} else {
  await client.request(updateItem("books_openings" as never, opening.id as never, { year_to_date: entries } as never));
  console.log("Stored on the opening. Now: pnpm ledger:rebuild --org " + slug);
}
