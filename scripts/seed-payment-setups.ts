/**
 * One test community per payment setup, A to D (core/shared/test-community/setup-seeds.ts).
 *
 *   pnpm seed:payment-setups            # dry run: reads, writes nothing
 *   pnpm seed:payment-setups --apply    # creates what is missing
 *
 * Needs `pnpm add:payment-options --apply` first. Create-only: a second run
 * writes nothing. Sends no email. New sign-ins go ONLY to `.env.test-setups`
 * (gitignored, mode 600); passwords are never printed.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { SETUP_COMMUNITIES, SETUP_PEOPLE, seedSetupCommunities, type SetupPersonKey } from "../core/shared/test-community/setup-seeds";

const FILE = ".env.test-setups";
const apply = process.argv.includes("--apply");
const { DIRECTUS_URL, DIRECTUS_STATIC_TOKEN } = process.env;

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

const stored = new Map<string, string>();
if (existsSync(FILE)) {
  for (const line of readFileSync(FILE, "utf8").split("\n")) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line);
    if (m) stored.set(m[1]!, m[2]!);
  }
}
const envKey = (k: SetupPersonKey, part: "EMAIL" | "PASSWORD") => `SETUPS_${k.toUpperCase()}_${part}`;
const fresh = new Map<SetupPersonKey, string>();
// Meets the sign-up rules: upper, lower, number, 8+.
const passwordFor = (k: SetupPersonKey): string => {
  if (!fresh.has(k)) fresh.set(k, stored.get(envKey(k, "PASSWORD")) || `Ps1-${randomBytes(15).toString("base64url")}`);
  return fresh.get(k)!;
};

/** Written before the users are made, so a run that stops partway loses no password. */
function saveSignIns(): void {
  for (const p of SETUP_PEOPLE) {
    stored.set(envKey(p.key, "EMAIL"), p.email);
    if (fresh.has(p.key)) stored.set(envKey(p.key, "PASSWORD"), fresh.get(p.key)!);
  }
  const lines = [...stored].map(([k, v]) => `${k}=${v}`);
  writeFileSync(FILE, `# Local sign-ins for the setup test communities. Gitignored; never share.\n${lines.join("\n")}\n`, { mode: 0o600 });
  chmodSync(FILE, 0o600);
}

async function main(): Promise<void> {
  console.log(`\nSetup test communities ${apply ? "(APPLY)" : "(DRY RUN: nothing is written)"}`);
  const probe = await fetch(`${DIRECTUS_URL}/fields/hoa_organizations/payment_setup`, { headers: { Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}` } });
  if (!probe.ok) throw new Error(`The payment options schema is not there (HTTP ${probe.status}). Run pnpm add:payment-options --apply first.`);

  const r = await seedSetupCommunities(
    { baseUrl: DIRECTUS_URL!, token: DIRECTUS_STATIC_TOKEN!, dry: !apply, log: (m) => console.log(m) },
    {
      passwordFor: (k) => {
        if (!apply) return null;
        const password = passwordFor(k);
        saveSignIns();
        return password;
      },
      today: new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date()),
    },
  );

  const slugs = SETUP_COMMUNITIES.map((c) => `/${c.slug}`).join(", ");
  if (!apply) return console.log(`\nDry run complete: ${r.created} rows would be created. Run with --apply to write.`);
  console.log(r.created ? `\n✓ ${r.created} rows created in ${slugs}.` : `\n✓ Nothing to do: ${slugs} are already there.`);
  if (r.newUsers.length) console.log(`Sign-ins for ${r.newUsers.join(", ")} are in ${FILE}.`);
}

main().catch((e) => {
  console.error("\n❌", e?.message || e);
  process.exit(1);
});
