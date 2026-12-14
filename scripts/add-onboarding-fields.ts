/**
 * Phase 5's schema change, applied once (package 5.1a,
 * docs/spec-payments-onboarding.md §9): `hoa_units.address` and
 * `account_number`, `hoa_members.import_ref`,
 * `hoa_organizations.payments_launch`, the `setup_imports` and `launch_kits`
 * collections, and the launch send's choices where a choice list is closed. The
 * work is in scripts/lib/onboarding-fields.ts.
 *
 * Run with: pnpm add:onboarding-fields            (dry run: reads only)
 *           pnpm add:onboarding-fields --apply    (writes)
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token).
 *
 * If an apply stops part way (Directus answers 503 "Under pressure" at times),
 * run it again: every step checks first, so it only does what is left.
 *
 * After the apply: `pnpm snapshot:layout` (the app reads the new collections
 * and fields only once the layout knows them), then `pnpm generate:types`.
 */
import { runOnboardingFields, type OnboardingApi } from "./lib/onboarding-fields";

const DIRECTUS_URL = process.env.DIRECTUS_URL?.replace(/\/$/, "");
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const APPLY = process.argv.includes("--apply");

if (!DIRECTUS_URL || !TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

const api: OnboardingApi = async (path, init = {}) => {
  const method = init.method ?? "GET";
  if (!APPLY && method !== "GET") throw new Error(`Dry run: refused ${method} ${path}`);
  const res = await fetch(`${DIRECTUS_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  if (!res.ok) throw new Error(`${method} ${path.split("?")[0]}: HTTP ${res.status} ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text).data : null;
};

console.log(`🚀 add-onboarding-fields${APPLY ? "" : " (dry run: nothing is written; --apply to write)"}`);
console.log(`📡 ${DIRECTUS_URL}`);

runOnboardingFields({ api, apply: APPLY })
  .then(({ changes }) => {
    console.log(`\n✅ Done: ${changes.length} change(s)${APPLY ? " made" : " would be made"}.`);
    console.log("After the apply: pnpm snapshot:layout, then pnpm generate:types.");
  })
  .catch((e) => {
    console.error("❌", e instanceof Error ? e.message : e);
    process.exit(1);
  });
