/**
 * Seed 1033 Lenox as an HOA Connect tenant with a landing page that mirrors the
 * bespoke 1033lenox.com index page, using the dynamic block system
 * (block_settings.landing.blocks).
 *
 * Idempotent — safe to re-run:
 *  - images: imported from admin.1033lenox.com by URL, deduped by tag `1033:<srcId>`
 *  - org / hero / settings / admin membership: upserted on natural keys
 *  - landing: rewritten each run from scripts/data/1033-landing.json, so copy any
 *    edit made in the builder back into that file first
 *
 * Target: DIRECTUS_URL + DIRECTUS_STATIC_TOKEN (admin token).
 * Run:    pnpm exec dotenv -- tsx scripts/seed-1033-landing.ts        (writes)
 *         pnpm exec dotenv -- tsx scripts/seed-1033-landing.ts --dry  (no writes; reports)
 *         add --landing to touch only the landing config (backs it up to logs/)
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { normalizeLandingConfig } from "../core/shared/utils/landing";

const URL_BASE = process.env.DIRECTUS_URL;
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const DRY = process.argv.includes("--dry") || process.argv.includes("--dry-run");

if (!URL_BASE || !TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

const SRC_ASSETS = "https://admin.1033lenox.com/assets";

// Peter (peter@huestudios.com) + HOA Admin role (org-level admin).
const PETER_USER_ID = "58968fbb-5a20-4142-b1a7-9b2730300fea";
const HOA_ADMIN_ROLE = "38494e81-9b49-4c64-a197-fcb8097cd433";
// 1033 logo already present in HOA Connect Directus (white, for the dark hero).
const LOGO_FILE_ID = "ee3f6b8e-af07-4d37-af65-ae7aa2d72807";

const ORG_SLUG = "1033-lenox";
const ORG_NAME = "1033 Lenox";

// ── HTTP helpers ────────────────────────────────────────────────────────────
async function dx(endpoint: string, options: RequestInit = {}): Promise<any> {
  const res = await fetch(`${URL_BASE}${endpoint}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${TOKEN}`,
      ...options.headers,
    },
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`HTTP ${res.status} (${options.method || "GET"} ${endpoint}): ${err}`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}
const qs = (o: Record<string, any>) =>
  "?" +
  Object.entries(o)
    .map(([k, v]) => `${k}=${encodeURIComponent(typeof v === "string" ? v : JSON.stringify(v))}`)
    .join("&");

async function findOne(collection: string, filter: any, fields = "id"): Promise<any | null> {
  const res = await dx(`/items/${collection}${qs({ filter, fields, limit: 1 })}`);
  return res?.data?.[0] ?? null;
}

// ── Image import (deduped by tag 1033:<srcId>) ──────────────────────────────
async function importImage(srcId: string, label: string): Promise<string> {
  // Dedup key lives in the (string) title so re-runs reuse the same file.
  const title = `1033:${srcId}`;
  const existing = await dx(`/files${qs({ filter: { title: { _eq: title } }, fields: "id", limit: 1 })}`);
  if (existing?.data?.[0]?.id) {
    console.log(`   ↻ reuse ${srcId} → ${existing.data[0].id} (${label})`);
    return existing.data[0].id;
  }
  if (DRY) {
    console.log(`   + would import image ${srcId} (${label})`);
    return `dry-${srcId}`;
  }
  const res = await dx(`/files/import`, {
    method: "POST",
    body: JSON.stringify({
      url: `${SRC_ASSETS}/${srcId}?key=xlarge`,
      data: { title, tags: ["1033-import"] },
    }),
  });
  const id = res?.data?.id;
  console.log(`   + imported ${srcId} → ${id} (${label})`);
  return id;
}

// ── Source image ids (admin.1033lenox.com) ─────────────────────────────────
const IMG = {
  heroBg: "42b3290e-063e-4412-bf1c-a083498d1887",
};

function readLanding() {
  return normalizeLandingConfig(
    JSON.parse(readFileSync(new URL("./data/1033-landing.json", import.meta.url), "utf8"))
  );
}

/**
 * `--landing`: write only `block_settings.landing`, after saving what is there
 * now to logs/ (git-ignored). Org, hero, theme and membership are left alone.
 */
async function landingOnly() {
  const org = await findOne("hoa_organizations", { slug: { _eq: ORG_SLUG } }, "id,settings.id,settings.landing");
  const settingsId = org?.settings?.id;
  if (!settingsId) throw new Error(`No settings found for /${ORG_SLUG}`);
  const before = normalizeLandingConfig(org.settings.landing);
  const landing = readLanding();
  for (const key of Object.keys(landing) as (keyof typeof landing)[]) {
    if (key === "blocks") continue;
    if (JSON.stringify(before[key]) !== JSON.stringify(landing[key])) console.log(`   ~ ${key}`);
  }
  const old = new Map(before.blocks.map((b) => [b.id, JSON.stringify(b)]));
  for (const b of landing.blocks) {
    if (old.get(b.id) !== JSON.stringify(b)) console.log(`   ${old.has(b.id) ? "~" : "+"} ${b.id}`);
    old.delete(b.id);
  }
  for (const id of old.keys()) console.log(`   - ${id}`);
  console.log(`   order: ${landing.blocks.map((b) => b.id).join(" ")}`);
  if (DRY) return console.log("(dry) nothing written");
  mkdirSync("logs", { recursive: true });
  const backup = `logs/1033-landing-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  writeFileSync(backup, JSON.stringify(org.settings.landing, null, 2));
  await dx(`/items/block_settings/${settingsId}`, { method: "PATCH", body: JSON.stringify({ landing }) });
  console.log(`✅ Landing written. Previous config: ${backup}`);
}

async function main() {
  if (process.argv.includes("--landing")) return landingOnly();
  console.log(`🌴 Seeding 1033 Lenox landing ${DRY ? "(DRY RUN)" : ""} → ${URL_BASE}`);

  // 1) Images ----------------------------------------------------------------
  console.log("\n🖼  Images…");
  const f: Record<keyof typeof IMG, string> = {} as any;
  for (const [k, srcId] of Object.entries(IMG)) {
    f[k as keyof typeof IMG] = await importImage(srcId, k);
  }

  // 2) Hero ------------------------------------------------------------------
  console.log("\n🎬 Hero…");
  let heroId = (await findOne("block_hero", { title: { _eq: ORG_NAME } }))?.id || null;
  const heroData = {
    title: ORG_NAME,
    subtitle: "The Smart Life in South Beach",
    background_image: f.heroBg,
    foreground_image: LOGO_FILE_ID,
  };
  if (!DRY) {
    if (heroId) await dx(`/items/block_hero/${heroId}`, { method: "PATCH", body: JSON.stringify(heroData) });
    else heroId = (await dx(`/items/block_hero`, { method: "POST", body: JSON.stringify(heroData) }))?.data?.id;
  }
  console.log(`   ${heroId ? "✓" : "+"} hero ${heroId || "(dry)"}`);

  // 3) Landing config ---------------------------------------------------------
  // One source of truth: scripts/data/1033-landing.json, in the current shape.
  const landing = readLanding();

  // 4) Settings --------------------------------------------------------------
  console.log("\n⚙️  Settings…");
  // block_settings is referenced FROM the org; reuse the org's settings if it exists.
  const existingOrg = await findOne("hoa_organizations", { slug: { _eq: ORG_SLUG } }, "id,settings,hero");
  let settingsId = existingOrg?.settings || null;
  const settingsData = {
    theme: "classic",
    description:
      "1033 Lenox is a 28-unit boutique residence in the heart of Miami Beach's Flamingo Park neighborhood — smart, private living steps from the ocean, the bay, and Lincoln Road.",
    logo: LOGO_FILE_ID,
    landing,
  };
  if (!DRY) {
    if (settingsId) await dx(`/items/block_settings/${settingsId}`, { method: "PATCH", body: JSON.stringify(settingsData) });
    else settingsId = (await dx(`/items/block_settings`, { method: "POST", body: JSON.stringify(settingsData) }))?.data?.id;
  }
  console.log(`   ${settingsId ? "✓" : "+"} settings ${settingsId || "(dry)"} — ${landing.blocks.length} blocks, ${landing.faq.length} FAQs`);

  // 5) Organization ----------------------------------------------------------
  console.log("\n🏢 Organization…");
  const orgData: any = {
    name: ORG_NAME,
    slug: ORG_SLUG,
    legal_name: "1033 Lenox Condominium Association, Inc.",
    type: "residential",
    street_address: "1033 Lenox Ave",
    city: "Miami Beach",
    state: "FL",
    zip: "33139",
    status: "active",
    is_free_account: true,
    show_board: false,
    settings: settingsId,
    hero: heroId,
  };
  let orgId = existingOrg?.id || null;
  if (!DRY) {
    if (orgId) await dx(`/items/hoa_organizations/${orgId}`, { method: "PATCH", body: JSON.stringify(orgData) });
    else orgId = (await dx(`/items/hoa_organizations`, { method: "POST", body: JSON.stringify(orgData) }))?.data?.id;
  }
  console.log(`   ${orgId ? "✓" : "+"} org ${orgId || "(dry)"} — /${ORG_SLUG}`);

  // 6) Admin membership (Peter) ---------------------------------------------
  console.log("\n👤 Admin membership…");
  if (!DRY && orgId) {
    const existingMember = await findOne("hoa_members", {
      _and: [{ user: { _eq: PETER_USER_ID } }, { organization: { _eq: orgId } }],
    });
    const memberData = {
      user: PETER_USER_ID,
      organization: orgId,
      role: HOA_ADMIN_ROLE,
      member_type: "owner",
      status: "active",
      first_name: "Peter",
      last_name: "Hoffman",
      email: "peter@huestudios.com",
    };
    if (existingMember) {
      await dx(`/items/hoa_members/${existingMember.id}`, { method: "PATCH", body: JSON.stringify(memberData) });
      console.log(`   ✓ Peter already admin (${existingMember.id})`);
    } else {
      const m = await dx(`/items/hoa_members`, { method: "POST", body: JSON.stringify(memberData) });
      console.log(`   + Peter added as HOA Admin (${m?.data?.id})`);
    }
  } else {
    console.log("   (dry) would upsert Peter as HOA Admin");
  }

  console.log(`\n✅ Done. Visit /${ORG_SLUG} (classic theme).`);
}

main().catch((e) => {
  console.error("\n❌", e.message);
  process.exit(1);
});
