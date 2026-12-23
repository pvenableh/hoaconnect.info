/**
 * Make or reset the two fund-ledger test communities (docs/plan-fund-ledger.md, package R.2).
 *
 *   pnpm seed:books-test               # dry run: reads, writes nothing
 *   pnpm seed:books-test -- --apply    # makes / resets both
 *   pnpm seed:books-test -- --apply --year 2025   # the same, for a year that is over (to try a year close)
 *
 * books-test-small (under $150,000 a year) and books-test-large (above), each with a person for
 * admin, treasurer, board member, president, manager, accountant, adviser owner and owner.
 * Sign-ins go ONLY to `.env.test-books` (gitignored, mode 600); the committed `.env.test-books.example`
 * shows the shape. Passwords are never printed. Every address is on example.com. Nothing emails anyone.
 * It writes to these two slugs only, and refuses a community that is not in test mode.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { BOOKS_COMMUNITIES, BOOKS_PEOPLE, booksEnvKey, booksMail, seedBooksCommunity, type BooksRoleKey } from "../core/shared/test-community/books-seed";

const FILE = ".env.test-books";
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const { DIRECTUS_URL, DIRECTUS_STATIC_TOKEN } = process.env;
if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}
const stored = new Map<string, string>();
if (existsSync(FILE)) for (const line of readFileSync(FILE, "utf8").split("\n")) {
  const m = /^([A-Z_]+)=(.*)$/.exec(line);
  if (m) stored.set(m[1]!, m[2]!);
}
const fresh = new Map<string, string>();
const passwordFor = (slug: string) => (key: BooksRoleKey): string | null => {
  if (!apply) return null;
  const k = booksEnvKey(slug, key, "PASSWORD");
  if (!fresh.has(k)) fresh.set(k, stored.get(k) || `Bk1-${randomBytes(15).toString("base64url")}`);
  return fresh.get(k)!;
};

console.log(`\nBooks test communities ${apply ? "(APPLY)" : "(DRY RUN: nothing is written)"}\n`);
(async () => {
  // --year YYYY seeds a year that is already over (so a year close can be tried); the default is this year.
  const asked = args.indexOf("--year") >= 0 ? Number(args[args.indexOf("--year") + 1]) : NaN;
  const year = Number.isInteger(asked) && asked > 2000 && asked <= new Date().getUTCFullYear() ? asked : new Date().getUTCFullYear();
  for (const c of BOOKS_COMMUNITIES) {
    console.log(`\n== ${c.slug}`);
    const r = await seedBooksCommunity({ baseUrl: DIRECTUS_URL, token: DIRECTUS_STATIC_TOKEN, dry: !apply, log: (m) => console.log(m) }, c, { passwordFor: passwordFor(c.slug), year });
    console.log(`  ✓ ${r.orgId}: ${JSON.stringify(r.counts)}`);
  }
  if (apply) {
    const lines: string[] = [];
    for (const c of BOOKS_COMMUNITIES) for (const p of BOOKS_PEOPLE) lines.push(`${booksEnvKey(c.slug, p.key, "EMAIL")}=${booksMail(c.slug, p.key)}`, `${booksEnvKey(c.slug, p.key, "PASSWORD")}=${fresh.get(booksEnvKey(c.slug, p.key, "PASSWORD"))}`);
    writeFileSync(FILE, `# Local sign-ins for the books test communities. Gitignored; never share.\n${lines.join("\n")}\n`, { mode: 0o600 });
    chmodSync(FILE, 0o600);
    console.log(`\n✓ Sign-ins are in ${FILE}.`);
  } else console.log("\nDry run complete. Run with --apply to write.");
})().catch((e) => {
  console.error("\n❌", e.message);
  process.exit(1);
});
