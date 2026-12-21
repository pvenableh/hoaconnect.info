/**
 * Demo provisioning — the single source of truth for the "try the app" demo
 * orgs, shared by the CLI seed (scripts/seed-demo.ts) and the nightly
 * reset route (/api/demo/reset). Pure of any framework/env coupling: all IO goes
 * through a caller-supplied Directus base URL + admin token, so it runs the same
 * under tsx (script) and Nitro (route).
 *
 *   seedDemos()        — idempotent create/update of both demo orgs + content.
 *   purgeDemoContent() — delete visitor-added rows so the reset returns a clean
 *                        baseline (seedDemos already rewrites the org's own
 *                        landing/hero/amenities/wallet).
 *
 * Round 3 (reminders, a recurring email, a channel with a DM, a year of paid
 * history for Reports) is written by seedDemos() too — and has to be: the
 * nightly reset purges every demo hoa_emails row, so anything added by hand is
 * gone by morning. The content and arithmetic are in ./round3.ts; the writing
 * is seedRound3() below. Each step checks that its schema has been migrated
 * and says so when it skips, so a database that has not run a Round 3 script
 * still gets the rest of the demo.
 *
 * seedDemoStates() adds one of each payment state (split dues, autopay, a pay
 * link, a bank payment on its way and a returned one, a payment plan), as rows
 * only, from the same planner as the test community (../test-community/payment-states).
 */
import { dmSlug } from "../channels/rules";
import { vendorEndsOn } from "../vendors/contract-end";
import { seedManagerSecondCommunity, seedScenario } from "./scenario";
import { purgeVisitorIdeas, seedDemoIdeas } from "./ideas";
import { purgeDemoSpaces, seedDemoSpaces } from "./spaces";
import { seedDemoPages } from "./pages";
import { seedDemoFinanceLevel, seedDemoFinancialReports } from "./financial-reports";
import { seedDemoConnections } from "./connections";
import { seedDemoCompanion } from "./companion";
import { seedDemoBank } from "./bank";
import { planPaymentStates, writePaymentStates } from "../test-community/payment-states";
import type { ConnectionKeys } from "../../server/utils/connection-secrets";
import { planDemoAllocations, planDemoDeposits, planDemoPayments, SEEDED_CHARGE_NOTES } from "./receipts";
import { resolveReminderSettings } from "../reminders/settings";
import { localIsoDate } from "../org-timezone";
import {
  buildDemoLedger,
  DEMO_ROUND3,
  DEMO_SEED_NOTE,
  DEMO_TIME_ZONE,
  demoReminderSettings,
  expenseKey,
  ledgerWindowStart,
  nextRecurringRun,
  occupiedKey,
  requestKey,
  sameRows,
  type DemoRound3Def,
} from "./round3";

export interface DemoUser {
  email: string;
  password: string;
  first_name: string;
  last_name: string;
}

/** Small capped AI allowance — demo AI works but real spend stays bounded. */
export const DEMO_AI_CREDITS = 8000; // ~$8 at 1000 credits/$; restored each reset.

export const DEMO_SLUGS = ["demo", "demo-classic"] as const;

type Amenity = { title: string; icon: string; description: string };
type Member = { first_name: string; last_name: string; email: string; member_type: string };
export interface DemoDef {
  slug: string;
  name: string;
  theme: "modern" | "classic";
  street_address: string;
  city: string;
  state: string;
  zip: string;
  phone: string;
  email: string;
  geo: { lat: number; lon: number };
  hero: { title: string; subtitle: string; cta_text?: string; cta_link?: string; imageId?: string };
  description: string;
  amenities: Amenity[];
  members: Member[];
}

export const DEMO_DEFS: DemoDef[] = [
  {
    slug: "demo",
    name: "Harborview Lofts",
    theme: "modern",
    street_address: "800 Biscayne Blvd",
    city: "Miami",
    state: "FL",
    zip: "33132",
    phone: "(305) 555-0142",
    email: "board@harborviewlofts.demo",
    geo: { lat: 25.784, lon: -80.187 },
    description:
      "Harborview Lofts is a 96-residence waterfront community in Downtown Miami — floor-to-ceiling glass, a rooftop pool deck, and a walkable bayfront address. This is a live demo of HOA Connect; feel free to click around.",
    hero: { title: "Harborview Lofts", subtitle: "Waterfront loft living on Biscayne Bay.", cta_text: "Resident portal", cta_link: "/demo", imageId: "0effbba2-dd61-4d8e-abdd-d8f31e404e22" },
    amenities: [
      { title: "Rooftop Pool Deck", icon: "waves", description: "A heated rooftop pool and sundeck with panoramic bay and skyline views." },
      { title: "Bayfront Fitness", icon: "dumbbell", description: "A 24/7 fitness studio overlooking the water, with Peloton bikes and free weights." },
      { title: "Resident Lounge", icon: "sofa", description: "A co-working and social lounge with fast Wi-Fi, a coffee bar, and private meeting rooms." },
      { title: "Secure Parking", icon: "car", description: "Gated, assigned garage parking with EV charging stations on every level." },
      { title: "24/7 Concierge", icon: "concierge-bell", description: "A staffed front desk handling packages, guests, and resident requests around the clock." },
      { title: "Pet Friendly", icon: "dog", description: "A pet-washing station and a landscaped dog run — leashed friends welcome throughout." },
    ],
    members: [
      { first_name: "Ava", last_name: "Bennett", email: "ava.bennett@harborviewlofts.demo", member_type: "owner" },
      { first_name: "Marcus", last_name: "Reyes", email: "marcus.reyes@harborviewlofts.demo", member_type: "owner" },
      { first_name: "Priya", last_name: "Nair", email: "priya.nair@harborviewlofts.demo", member_type: "owner" },
      { first_name: "Daniel", last_name: "Okafor", email: "daniel.okafor@harborviewlofts.demo", member_type: "tenant" },
      { first_name: "Sofia", last_name: "Marchetti", email: "sofia.marchetti@harborviewlofts.demo", member_type: "owner" },
    ],
  },
  {
    slug: "demo-classic",
    name: "The Beaumont Residences",
    theme: "classic",
    street_address: "1200 Ocean Drive",
    city: "Miami Beach",
    state: "FL",
    zip: "33139",
    phone: "(305) 555-0188",
    email: "board@thebeaumont.demo",
    geo: { lat: 25.7852, lon: -80.1301 },
    description:
      "The Beaumont Residences is a boutique collection of 24 Art Deco homes on Ocean Drive — a restored 1930s landmark reimagined for modern living. This is a live demo of HOA Connect; explore freely.",
    hero: { title: "The Beaumont Residences", subtitle: "Boutique Art Deco living on Ocean Drive.", cta_text: "Resident portal", cta_link: "/demo-classic", imageId: "e9993e1c-3a9b-4cc0-9c3e-7cdfd2fcf07e" },
    amenities: [
      { title: "Oceanfront Terrace", icon: "sun", description: "A private terrace facing the Atlantic, set for morning coffee and evening gatherings." },
      { title: "Curated Concierge", icon: "concierge-bell", description: "A dedicated concierge for reservations, deliveries, and resident requests." },
      { title: "Wine Room", icon: "wine", description: "A climate-controlled private wine room with individual member storage." },
      { title: "Landmark Architecture", icon: "landmark", description: "A meticulously restored 1936 Streamline Moderne building on the Ocean Drive historic district." },
      { title: "Wellness Suite", icon: "flower", description: "A spa-inspired wellness suite with sauna, steam, and a treatment room." },
      { title: "Valet & Security", icon: "shield-check", description: "Round-the-clock valet and secured, credentialed building access." },
    ],
    members: [
      { first_name: "Eleanor", last_name: "Ashford", email: "eleanor.ashford@thebeaumont.demo", member_type: "owner" },
      { first_name: "James", last_name: "Whitmore", email: "james.whitmore@thebeaumont.demo", member_type: "owner" },
      { first_name: "Camille", last_name: "Laurent", email: "camille.laurent@thebeaumont.demo", member_type: "owner" },
      { first_name: "Theodore", last_name: "Haugh", email: "theodore.haugh@thebeaumont.demo", member_type: "owner" },
    ],
  },
];

/** Full landing config (normalizeLandingConfig fills the rest on load). */
export function buildLanding(def: DemoDef): Record<string, any> {
  return {
    geo: def.geo,
    blocks: [
      { id: "b_about", type: "about", enabled: true },
      { id: "b_amenities", type: "amenities", enabled: true },
      {
        id: "b_life",
        type: "content",
        enabled: true,
        layout: "text-image",
        eyebrow: "Life here",
        title: def.theme === "modern" ? "Designed for the way you live" : "A rare address, thoughtfully kept",
        body:
          def.theme === "modern"
            ? "From the rooftop deck to the bayfront gym, every shared space is built for connection and calm. Harborview is a small, well-run community where neighbors actually know each other."
            : "The Beaumont pairs the romance of Ocean Drive with the discretion of a private club. Twenty-four homes, impeccably managed, with the character only a true landmark can offer.",
        features: [
          { icon: "lucide:sparkles", title: "Boutique scale", text: "A small community where the board and management know every resident." },
          { icon: "lucide:map-pin", title: "Prime location", text: "Steps from dining, culture, and the water." },
          { icon: "lucide:shield-check", title: "Professionally managed", text: "Attentive, transparent operations residents can trust." },
        ],
        feature_style: "cards",
        feature_columns: 3,
        show_in_menu: true,
      },
      { id: "b_faq", type: "faq", enabled: true },
      { id: "b_contact", type: "contact", enabled: true },
    ],
    faq: [
      { question: "Is this a real building?", answer: "No — this is a fully interactive demo of HOA Connect using a fictional community. Feel free to explore every feature." },
      { question: "How is the community managed?", answer: "By a resident board of directors alongside professional property management, all coordinated inside HOA Connect." },
      { question: "Can I try the resident features?", answer: "Yes. Sign in to the demo to browse the dashboard, announcements, documents, meetings, and more." },
    ],
    inquiry: { enabled: true, recipient_type: "email", email: def.email, user: null },
  };
}

// ── IO ───────────────────────────────────────────────────────────────────────
export interface SeedIO {
  baseUrl: string;
  token: string;
  dry?: boolean;
  log?: (msg: string) => void;
  /** The moment the seed treats as now (dates it writes are relative to it). Tests set it. */
  now?: Date;
  /** Seals the demo connections' empty credentials (./connections.ts). Without it they are not created. */
  connectionKeys?: ConnectionKeys | null;
  /** Waits between retries. Tests pass a stub so nothing really sleeps. */
  sleep?: (ms: number) => Promise<void>;
}

/** Statuses that mean "try again shortly": Directus's load shedding ("Under pressure") and rate limits. */
const RETRY_STATUSES = new Set([429, 502, 503, 504]);
export const SEED_RETRIES = 5;

/**
 * How long to wait before retry `attempt` (1-based): the server's Retry-After
 * when it gives one (seconds), else 1, 2, 4, 8, 16 seconds.
 */
export function seedRetryDelayMs(attempt: number, retryAfter?: string | null): number {
  const told = retryAfter ? Number(retryAfter) : NaN;
  if (Number.isFinite(told) && told >= 0) return Math.min(told, 60) * 1000;
  return 1000 * 2 ** (attempt - 1);
}

/**
 * The seed's Directus client. A refusal under load is retried with backoff,
 * so a busy instance no longer leaves the nightly reset half done: the purge
 * runs first, and a seed that gave up after it left the demo empty. Directus
 * sheds load before it handles a request, so a retried write is not doubled.
 */
export function makeClient({ baseUrl, token, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log }: SeedIO) {
  return async function dx(endpoint: string, options: RequestInit = {}): Promise<any> {
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(`${baseUrl}${endpoint}`, {
        ...options,
        // A FormData body (a file upload) sets its own multipart content type.
        headers: { ...(options.body instanceof FormData ? {} : { "Content-Type": "application/json" }), Authorization: `Bearer ${token}`, ...options.headers },
      });
      if (!res.ok) {
        const err = await res.text();
        if (RETRY_STATUSES.has(res.status) && attempt <= SEED_RETRIES) {
          const wait = seedRetryDelayMs(attempt, res.headers.get("retry-after"));
          log?.(`  … HTTP ${res.status} on ${options.method || "GET"} ${endpoint.split("?")[0]}, retry ${attempt} of ${SEED_RETRIES} in ${wait / 1000}s`);
          await sleep(wait);
          continue;
        }
        throw new Error(`HTTP ${res.status} (${options.method || "GET"} ${endpoint}): ${err}`);
      }
      const text = await res.text();
      return text ? JSON.parse(text) : null;
    }
  };
}
const qs = (o: Record<string, any>) =>
  "?" + Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(typeof v === "string" ? v : JSON.stringify(v))}`).join("&");

/**
 * Provision (idempotently) both demo orgs + the shared demo-admin user.
 * Safe to re-run — this is exactly what the nightly reset calls.
 */
export async function seedDemos(io: SeedIO, user: DemoUser): Promise<void> {
  const dx = makeClient(io);
  const dry = !!io.dry;
  const log = io.log || (() => {});
  const findOne = async (collection: string, filter: any, fields = "id") =>
    (await dx(`/items/${collection}${qs({ filter, fields, limit: 1 })}`))?.data?.[0] || null;
  const ctx: Round3Ctx = { dx, findOne, dry, log, now: io.now ?? new Date(), fields: new Map() };

  // is_demo field.
  try {
    await dx(`/fields/hoa_organizations/is_demo`);
  } catch {
    log(`+ creating hoa_organizations.is_demo${dry ? " (dry)" : ""}`);
    if (!dry)
      await dx(`/fields/hoa_organizations`, {
        method: "POST",
        body: JSON.stringify({
          field: "is_demo",
          type: "boolean",
          meta: { interface: "boolean", special: ["cast-boolean"], note: "Public try-the-app demo org.", width: "half" },
          schema: { default_value: false },
        }),
      });
  }

  // HOA Admin role + demo user.
  const role = (await dx(`/roles${qs({ filter: { name: { _eq: "HOA Admin" } }, fields: "id", limit: 1 })}`))?.data?.[0];
  if (!role) throw new Error("HOA Admin role not found");
  const roleId = role.id;

  let demoUserId: string;
  const existingUser = (await dx(`/users${qs({ filter: { email: { _eq: user.email } }, fields: "id", limit: 1 })}`))?.data?.[0];
  if (existingUser) demoUserId = existingUser.id;
  else {
    log(`+ demo user ${user.email}${dry ? " (dry)" : ""}`);
    demoUserId = dry ? "DRY_USER" : (await dx(`/users`, { method: "POST", body: JSON.stringify({ ...user, role: roleId, status: "active" }) }))?.data?.id;
  }

  // The demo communities are running, not setting up (docs/spec-setup-progress.md):
  // stamped once, a year before the seed's day, where the field exists.
  const canLaunch = await hasField(ctx, "hoa_organizations", "launched_at");
  const launchedAt = new Date(ctx.now.getTime() - 365 * 86_400_000).toISOString();

  for (const def of DEMO_DEFS) {
    log(`── ${def.name} (${def.slug}, ${def.theme}) ──`);
    const base: Record<string, unknown> = {
      name: def.name, slug: def.slug, street_address: def.street_address, city: def.city, state: def.state, zip: def.zip,
      phone: def.phone, email: def.email, type: "residential", show_board: true, status: "active",
      subscription_status: "trial", is_free_account: true, is_demo: true,
    };
    let org = await findOne("hoa_organizations", { slug: { _eq: def.slug } }, canLaunch ? "id,folder,settings,hero,modules,launched_at" : "id,folder,settings,hero,modules");
    if (canLaunch && !org?.launched_at) {
      base.launched_at = launchedAt;
      log(`+ launched_at ${launchedAt.slice(0, 10)}${dry ? " (dry)" : ""}`);
    }
    if (org) {
      if (!dry) await dx(`/items/hoa_organizations/${org.id}`, { method: "PATCH", body: JSON.stringify(base) });
    } else {
      log(`+ org ${def.name}${dry ? " (dry)" : ""}`);
      if (dry) org = { id: "DRY_ORG" };
      else org = (await dx(`/items/hoa_organizations`, { method: "POST", body: JSON.stringify(base) }))?.data;
    }
    // The demo community keeps its books at Track (docs/spec-finance-levels.md, Decided 3).
    if (!String(org.id).startsWith("DRY_")) await seedDemoFinanceLevel(ctx, org.id, org.modules);
    if (dry) {
      // Round 3 reads what is there and says what it would write; every write
      // it makes goes through mut(), which logs instead of sending on a dry run.
      if (!String(org.id).startsWith("DRY_")) {
        await seedRound3(ctx, def, { orgId: org.id, settingsId: org.settings ?? null, adminUserId: demoUserId, roleId });
        if (def.slug === "demo") await runScenario(ctx, org.id, demoUserId);
        if (def.slug === "demo") await runIdeas(ctx, io, { orgId: org.id, adminUserId: demoUserId, heroImageId: def.hero.imageId ?? null });
        await seedHomes(ctx, def, org.id, demoUserId);
    // After Homes, whose unit links say which unit each login's spaces go to.
    if (def.slug === "demo") await runSpaces(ctx, { orgId: org.id, adminUserId: demoUserId });
        if (def.slug === "demo") await runPages(ctx, io, { orgId: org.id, adminUserId: demoUserId, heroImageId: def.hero.imageId ?? null });
        if (def.slug === "demo") await runConnections(ctx, { orgId: org.id, adminUserId: demoUserId, keys: io.connectionKeys ?? null });
        // After the scenario, whose project and meetings its cards are tied to.
        await runCompanion(ctx, { orgId: org.id, orgName: def.name, adminUserId: demoUserId });
        await settlePastDue(ctx, org.id);
        await seedDemoPayments(ctx, org.id);
        await seedDemoStates(ctx, def, org.id, demoUserId);
        // After Payments and Funds: the sample bank's deposit row waits for the demo's closed deposit.
        if (def.slug === "demo") await runBank(ctx, { orgId: org.id, adminUserId: demoUserId, keys: io.connectionKeys ?? null });
        if (def.slug === "demo") await runFinancialReports(ctx, { orgId: org.id, adminUserId: demoUserId });
      }
      continue;
    }

    // Folder.
    if (!org.folder) {
      const folder = await dx(`/folders`, { method: "POST", body: JSON.stringify({ name: def.name }) });
      await dx(`/items/hoa_organizations/${org.id}`, { method: "PATCH", body: JSON.stringify({ folder: folder.data.id }) });
    }
    org = await findOne("hoa_organizations", { slug: { _eq: def.slug } }, "id,folder,settings,hero");

    // Settings (theme + landing).
    const settingsPayload = { organization: org.id, theme: def.theme, description: def.description, landing: buildLanding(def), status: "published" };
    if (org.settings) await dx(`/items/block_settings/${org.settings}`, { method: "PATCH", body: JSON.stringify(settingsPayload) });
    else {
      const created = await dx(`/items/block_settings`, { method: "POST", body: JSON.stringify(settingsPayload) });
      await dx(`/items/hoa_organizations/${org.id}`, { method: "PATCH", body: JSON.stringify({ settings: created.data.id }) });
    }

    // Hero (background_image only when we have a demo asset id, so a re-seed
    // never clears a manually-set photo).
    const heroPayload: Record<string, any> = { title: def.hero.title, subtitle: def.hero.subtitle, cta_text: def.hero.cta_text || null, cta_link: def.hero.cta_link || null, status: "published" };
    if (def.hero.imageId) heroPayload.background_image = def.hero.imageId;
    if (org.hero) await dx(`/items/block_hero/${org.hero}`, { method: "PATCH", body: JSON.stringify(heroPayload) });
    else {
      const created = await dx(`/items/block_hero`, { method: "POST", body: JSON.stringify(heroPayload) });
      await dx(`/items/hoa_organizations/${org.id}`, { method: "PATCH", body: JSON.stringify({ hero: created.data.id }) });
    }

    // Amenities (replace).
    const existingAmenities = (await dx(`/items/hoa_amenities${qs({ filter: { organization: { _eq: org.id } }, fields: "id", limit: 100 })}`))?.data || [];
    if (existingAmenities.length) await dx(`/items/hoa_amenities`, { method: "DELETE", body: JSON.stringify(existingAmenities.map((a: any) => a.id)) });
    for (const [i, a] of def.amenities.entries())
      await dx(`/items/hoa_amenities`, { method: "POST", body: JSON.stringify({ status: "published", sort: i + 1, organization: org.id, title: a.title, icon: a.icon, description: a.description }) });

    // Demo-admin membership.
    if (!(await findOne("hoa_members", { user: { _eq: demoUserId }, organization: { _eq: org.id } })))
      await dx(`/items/hoa_members`, { method: "POST", body: JSON.stringify({ user: demoUserId, organization: org.id, role: roleId, first_name: user.first_name, last_name: user.last_name, email: user.email, member_type: "owner", status: "active" }) });

    // Resident directory members.
    for (const m of def.members) {
      if (await findOne("hoa_members", { organization: { _eq: org.id }, email: { _eq: m.email } })) continue;
      await dx(`/items/hoa_members`, { method: "POST", body: JSON.stringify({ organization: org.id, first_name: m.first_name, last_name: m.last_name, email: m.email, member_type: m.member_type, status: "active" }) });
    }

    // AI wallet (capped).
    const walletPayload = { organization: org.id, balance_credits: DEMO_AI_CREDITS, allowance_credits: DEMO_AI_CREDITS, purchased_credits: 0, included_credits: DEMO_AI_CREDITS, auto_refill_enabled: false };
    const wallet = await findOne("ai_wallets", { organization: { _eq: org.id } });
    if (wallet) await dx(`/items/ai_wallets/${wallet.id}`, { method: "PATCH", body: JSON.stringify(walletPayload) });
    else await dx(`/items/ai_wallets`, { method: "POST", body: JSON.stringify(walletPayload) });

    // Round 3. Last, so the rest of the demo is already restored if it fails; the
    // org is read again because its settings row may have been made above.
    const fresh = await findOne("hoa_organizations", { id: { _eq: org.id } }, "id,settings");
    await seedRound3(ctx, def, { orgId: org.id, settingsId: fresh?.settings ?? null, adminUserId: demoUserId, roleId });
    // The six-login scenario lives on Harborview Lofts only.
    if (def.slug === "demo") await runScenario(ctx, org.id, demoUserId);
    // The demo manager also works the second demo community.
    if (def.slug === "demo-classic") await runScenario(ctx, org.id, demoUserId, true);
    // After the scenario, whose logins the ideas are by.
    if (def.slug === "demo") await runIdeas(ctx, io, { orgId: org.id, adminUserId: demoUserId, heroImageId: def.hero.imageId ?? null });
    // After the scenario, which adds the six logins' members.
    await seedHomes(ctx, def, org.id, demoUserId);
    // After Homes, whose unit links say which unit each login's spaces go to.
    if (def.slug === "demo") await runSpaces(ctx, { orgId: org.id, adminUserId: demoUserId });
    // After the scenario (its decisions and document folders), Ideas (the category) and Spaces (the garage map): the pages' live blocks name them.
    if (def.slug === "demo") await runPages(ctx, io, { orgId: org.id, adminUserId: demoUserId, heroImageId: def.hero.imageId ?? null });
    // Building access and cameras, from the demo adapter: no network, no real credentials.
    if (def.slug === "demo") await runConnections(ctx, { orgId: org.id, adminUserId: demoUserId, keys: io.connectionKeys ?? null });
    // After the scenario, whose project and meetings its cards are tied to (the purge recreated them under new ids).
    await runCompanion(ctx, { orgId: org.id, orgName: def.name, adminUserId: demoUserId });
    // Last: whatever the runs above left behind that the calendar has since passed.
    await settlePastDue(ctx, org.id);
    // After every step that writes paid charges (the ledger and the scenario).
    await seedDemoPayments(ctx, org.id);
    // After Homes and Funds, which the payment states name.
    await seedDemoStates(ctx, def, org.id, demoUserId);
    // After Payments and Funds: the sample bank's deposit row waits for the demo's closed deposit.
    if (def.slug === "demo") await runBank(ctx, { orgId: org.id, adminUserId: demoUserId, keys: io.connectionKeys ?? null });
    // After Payments: reports are reference files beside the books and read nothing from them.
    if (def.slug === "demo") await runFinancialReports(ctx, { orgId: org.id, adminUserId: demoUserId });
  }
}

/** Best-effort, as the other demo steps: a failure is logged and the rest of the demo stands. */
async function runFinancialReports(c: Round3Ctx, t: { orgId: string; adminUserId: string }): Promise<void> {
  try {
    await seedDemoFinancialReports(c, t);
  } catch (e: any) {
    c.log(`  Financial reports skipped: ${e?.message ?? e}`);
  }
}

/**
 * A demo that has sat for days still shows dates that have gone by: a vendor whose
 * contract ended is "still marked active" (the Today notice), a send that was due is
 * still "Scheduled". Put those rows where the calendar says they are: a vendor past
 * its end date becomes inactive, a past scheduled send (the recurring newsletter was
 * moved forward above) becomes sent at its scheduled time. Best-effort and scoped to
 * this org; the rows the scenario plants in the future are not touched.
 */
/**
 * A payment for every paid charge the seed wrote (receipts.ts), so a resident's
 * charge page has a receipt with a method and reference. Reads the seed's
 * charges and the payments that are the seed's or point at them, then writes
 * only what is missing and clears the seed's own payments whose charge is gone.
 * Best-effort and scoped to the demo org id.
 */
async function seedDemoPayments(c: Round3Ctx, orgId: string): Promise<void> {
  try {
    // The receivables fields (docs/spec-receivables.md §2) exist only once the operator has applied the schema.
    const receivables = await hasField(c, "payment_transactions", "method");
    const charges =
      (await c.dx(`/items/payment_requests${qs({ filter: { organization: { _eq: orgId }, notes: { _in: [...SEEDED_CHARGE_NOTES] } }, fields: "id,organization,member,unit,title,amount,amount_paid,paid_at,status,notes,fund,due_date,request_type", limit: -1 })}`))?.data ?? [];
    const ids = charges.map((r: any) => String(r.id));
    const payments =
      (await c.dx(`/items/payment_transactions${qs({ filter: { organization: { _eq: orgId }, _or: [{ notes: { _eq: DEMO_SEED_NOTE } }, ...(ids.length ? [{ payment_request: { _in: ids } }] : [])] }, fields: `id,payment_request,status,notes,date_created${receivables ? ",method,stripe_payment_intent_id" : ""}`, limit: -1 })}`))?.data ?? [];
    const plan = planDemoPayments(charges, payments, { receivables });
    if (!plan.create.length && !plan.remove.length && !plan.redate.length && !plan.annotate?.length) {
      c.log(`  = demo payments already current (${payments.length})`);
      await seedDemoAllocations(c, orgId, charges);
      await seedDemoDeposits(c, orgId, receivables);
      return;
    }
    if (plan.redate.length) await mut(c, `payments: date ${plan.redate.length} older ones to their paid day`, "PATCH", "/items/payment_transactions", plan.redate);
    if (plan.annotate?.length) await mut(c, `payments: ${plan.annotate.length} offline ones get a method, reference and day received`, "PATCH", "/items/payment_transactions", plan.annotate);
    if (plan.remove.length) await mut(c, `payments: clear ${plan.remove.length} without their charge`, "DELETE", "/items/payment_transactions", plan.remove);
    for (let i = 0; i < plan.create.length; i += 100) {
      const chunk = plan.create.slice(i, i + 100);
      const made: any[] = (await mut(c, `payments: + ${chunk.length} for paid charges`, "POST", "/items/payment_transactions", chunk.map(({ date_created: _d, ...row }) => row)))?.data ?? [];
      // Directus stamps date_created on create; set it to the day the charge was paid.
      const dated = made.map((row, k) => ({ id: row.id, date_created: chunk[k]!.date_created })).filter((r) => r.id);
      if (dated.length) await mut(c, `payments: date ${dated.length} to their paid day`, "PATCH", "/items/payment_transactions", dated);
    }
    await seedDemoAllocations(c, orgId, charges);
    await seedDemoDeposits(c, orgId, receivables);
  } catch (e) {
    c.log(`  Demo payments skipped: ${(e as Error).message}`);
  }
}

/**
 * One of each payment state, held by the demo's directory owners (not the demo
 * logins, so the scenario's balances stay as they are). Rows only: nothing
 * reaches Stripe, the pay link opens nothing, and the autopay method covers
 * dues for a household with none open. Best-effort, each part only where its
 * schema is applied; the reserve amount moved is seedDemoFunds' transfer.
 */
export async function seedDemoStates(c: Round3Ctx, def: DemoDef, orgId: string, adminUserId: string): Promise<void> {
  try {
    if (!(await hasField(c, "payment_allocations", "fund"))) return;
    const read = async (collection: string, filter: Record<string, unknown>, fields: string): Promise<any[]> =>
      (await c.dx(`/items/${collection}${qs({ filter, fields, limit: -1 })}`))?.data ?? [];
    const funds = await read("finance_funds", { organization: { _eq: orgId } }, "id,kind");
    const operating = funds.find((f) => f.kind === "operating")?.id;
    const reserve = funds.find((f) => f.kind === "reserve")?.id;
    if (!operating || !reserve) {
      c.log("  payment states skipped: no Operating and Reserve funds yet");
      return;
    }

    const emails = def.members.filter((m) => m.member_type === "owner").map((m) => m.email);
    const members = await read("hoa_members", { organization: { _eq: orgId }, email: { _in: emails } }, "id,email,first_name,last_name");
    const links = await read("hoa_member_units", { member_id: { _in: members.map((m) => m.id) } }, "member_id,unit_id");
    const people = emails.flatMap((email) => {
      const m = members.find((x) => x.email === email);
      const unit = m ? idOf(links.find((l) => idOf(l.member_id) === m.id)?.unit_id) : null;
      return m && unit ? [{ member: String(m.id), unit, name: `${m.first_name} ${m.last_name}` }] : [];
    });
    if (people.length < 4) {
      c.log("  payment states skipped: fewer than four owners have a home yet");
      return;
    }

    const plans = await hasField(c, "payment_plans", "status");
    const schedules = await hasField(c, "payment_schedules", "schedule_group");
    const fixtures = planPaymentStates({
      orgId,
      orgName: def.name,
      today: localIsoDate(DEMO_TIME_ZONE, c.now),
      now: c.now,
      intentPrefix: "demo_pi_",
      account: null,
      funds: { operating, reserve },
      people: { autopay: people[0], payLink: people[1], pending: people[2], returned: people[3], ...(plans ? { plan: people[1] } : {}) },
      card: { customerId: `demo_cus_${def.slug}`, paymentMethodId: `demo_pm_${def.slug}`, brand: "visa", last4: "4242" },
      payLink: (await hasField(c, "pay_links", "code_hash")) ? "inert" : null,
      reserve: null,
      requestedBy: adminUserId.startsWith("DRY_") ? null : adminUserId,
    }).filter((f) => schedules || f.collection !== "payment_schedules");
    const { created } = await writePaymentStates(
      { read, write: (label, method, endpoint, body) => mut(c, label, method, endpoint, body) },
      fixtures,
      { today: localIsoDate(DEMO_TIME_ZONE, c.now), refresh: true },
    );
    if (!created) c.log(`  = demo payment states already current (${fixtures.length})`);
  } catch (e) {
    c.log(`  Payment states skipped: ${(e as Error).message}`);
  }
}

/**
 * One closed deposit that matches its bank total and one open deposit, over
 * the seed's offline payments (docs/spec-receivables.md §2; planDemoDeposits).
 * Skipped until the receivables schema is applied (no `deposit` field), and a
 * rerun writes nothing once the seed has deposits of its own.
 */
async function seedDemoDeposits(c: Round3Ctx, orgId: string, receivables: boolean): Promise<void> {
  if (!receivables || !(await hasField(c, "payment_transactions", "deposit"))) return;
  const existing = (await c.dx(`/items/payment_deposits${qs({ filter: { organization: { _eq: orgId }, notes: { _eq: DEMO_SEED_NOTE } }, fields: "id", limit: -1 })}`))?.data ?? [];
  const payments =
    (await c.dx(`/items/payment_transactions${qs({ filter: { organization: { _eq: orgId }, notes: { _eq: DEMO_SEED_NOTE }, status: { _eq: "succeeded" } }, fields: "id,status,amount,notes,method,received_on,deposit", limit: -1 })}`))?.data ?? [];
  const plan = planDemoDeposits({ organization: orgId, payments, existing });
  if (!plan.create.length) {
    c.log(`  = demo deposits already current (${existing.length})`);
    return;
  }
  for (const d of plan.create) {
    const made = await mut(c, `deposit: ${d.key} (${plan.assign[d.key].length} payments)`, "POST", "/items/payment_deposits", d.row);
    const id = made?.data?.id;
    if (id && plan.assign[d.key].length) {
      await mut(c, `deposit: file ${plan.assign[d.key].length} payments in it`, "PATCH", "/items/payment_transactions", plan.assign[d.key].map((tid) => ({ id: tid, deposit: id })));
    }
  }
}

/**
 * The fund rows each seeded payment still lacks (docs/spec-funds.md section 2),
 * split by planDemoAllocations as a real payment's are, so the demo's fund
 * balances, statements and charge pages read from allocations. Only the seed's
 * own succeeded payments with no allocation yet; a rerun writes nothing.
 * Skipped where the funds collections have not been created, or the community
 * has no Operating fund (seedDemoFunds makes it with the ledger).
 */
async function seedDemoAllocations(c: Round3Ctx, orgId: string, charges: any[]): Promise<void> {
  if (!(await hasField(c, "payment_allocations", "fund"))) return;
  const operating = (await c.dx(`/items/finance_funds${qs({ filter: { organization: { _eq: orgId }, kind: { _eq: "operating" } }, fields: "id", limit: 1 })}`))?.data?.[0];
  if (!operating?.id) {
    c.log("  allocations skipped: the community has no Operating fund yet");
    return;
  }
  const payments =
    (await c.dx(`/items/payment_transactions${qs({ filter: { organization: { _eq: orgId }, notes: { _eq: DEMO_SEED_NOTE }, status: { _eq: "succeeded" } }, fields: "id,organization,member,payment_request,status,amount,notes,date_created", limit: -1 })}`))?.data ?? [];
  const allocated = payments.length
    ? (await c.dx(`/items/payment_allocations${qs({ filter: { organization: { _eq: orgId }, transaction: { _in: payments.map((p: any) => p.id) } }, fields: "transaction", limit: -1 })}`))?.data ?? []
    : [];
  const writes = planDemoAllocations({
    payments,
    charges,
    allocated: allocated.map((a: any) => a.transaction),
    operatingFundId: String(operating.id),
  });
  if (!writes.length) {
    c.log(`  = demo allocations already current (${allocated.length})`);
    return;
  }
  for (let i = 0; i < writes.length; i += 100) {
    await mut(c, `allocations: + ${Math.min(100, writes.length - i)} for the seed's payments`, "POST", "/items/payment_allocations", writes.slice(i, i + 100));
  }
}

/** The funds a demo community shows: Operating carries the opening balance, a Reserve holds a transfer. */
async function seedDemoFunds(c: Round3Ctx, orgId: string, openingBalance: number, asOf: string): Promise<void> {
  if (!(await hasField(c, "finance_funds", "opening_balance"))) return;
  const funds: any[] = (await c.dx(`/items/finance_funds${qs({ filter: { organization: { _eq: orgId } }, fields: "id,kind,name,opening_balance,opening_balance_date", limit: 50 })}`))?.data ?? [];
  let operating = funds.find((f) => f.kind === "operating");
  if (!operating) {
    const made = await mut(c, `fund: Operating, opening $${openingBalance} as of ${asOf}`, "POST", "/items/finance_funds", {
      organization: orgId, name: "Operating", kind: "operating", status: "active", owner_visible: true, sort: 0,
      opening_balance: openingBalance, opening_balance_date: asOf,
    });
    operating = made?.data;
  } else if (Number(operating.opening_balance ?? 0) !== openingBalance || String(operating.opening_balance_date ?? "").slice(0, 10) !== asOf) {
    await mut(c, `fund Operating: opening $${openingBalance} as of ${asOf}`, "PATCH", `/items/finance_funds/${operating.id}`, { opening_balance: openingBalance, opening_balance_date: asOf });
  }
  let reserve = funds.find((f) => f.kind === "reserve");
  if (!reserve) {
    const made = await mut(c, "fund: Reserve", "POST", "/items/finance_funds", {
      organization: orgId, name: "Reserve", kind: "reserve", status: "active", owner_visible: true, sort: 1,
      purpose: "Long-term repairs and replacements.", target_amount: 60000, opening_balance: 12000, opening_balance_date: asOf,
    });
    reserve = made?.data;
  }
  if (!operating?.id || !reserve?.id) return;
  const reason = "Monthly reserve contribution";
  const have = (await c.dx(`/items/fund_transfers${qs({ filter: { organization: { _eq: orgId }, reason: { _eq: reason } }, fields: "id", limit: 1 })}`))?.data ?? [];
  if (!have.length) {
    await mut(c, "fund transfer: $1,500 Operating to Reserve", "POST", "/items/fund_transfers", {
      organization: orgId, from_fund: operating.id, to_fund: reserve.id, amount: 1500, reason, kind: "fund_move", status: "done",
      date: new Date(c.now.getTime() - 14 * 86400000).toISOString().slice(0, 10), reference: "Demo",
    });
  }
}

async function settlePastDue(c: Round3Ctx, orgId: string): Promise<void> {
  try {
    const today = c.now.toISOString().slice(0, 10);
    const vendors = (await c.dx(`/items/hoa_vendors${qs({ filter: { organization: { _eq: orgId }, status: { _eq: "active" } }, fields: "id,contract_end,active_until", limit: 200 })}`))?.data ?? [];
    for (const v of vendors) {
      const ends = vendorEndsOn(v);
      if (ends && ends < today) await mut(c, `vendor ${v.id}: contract ended ${ends}, now inactive`, "PATCH", `/items/hoa_vendors/${v.id}`, { status: "inactive" });
    }
    const emails = (await c.dx(`/items/hoa_emails${qs({ filter: { organization: { _eq: orgId }, status: { _eq: "scheduled" }, scheduled_at: { _lt: c.now.toISOString() } }, fields: "id,scheduled_at", limit: 200 })}`))?.data ?? [];
    for (const e of emails) await mut(c, `email ${e.id}: past its send time, now sent`, "PATCH", `/items/hoa_emails/${e.id}`, { status: "sent", sent_at: e.scheduled_at });
  } catch (e) {
    c.log(`  Past-due settling skipped: ${(e as Error).message}`);
  }
}

// ── Homes: units and who lives in them ───────────────────────────────────────

/** Each demo's units, in the order residents are housed. A few stay vacant. */
export const DEMO_UNITS: Record<string, string[]> = {
  demo: ["101", "102", "103", "104", "201", "202", "203", "204", "301", "302", "303", "304"],
  "demo-classic": ["1A", "1B", "2A", "2B", "3A", "3B"],
};

/**
 * Who gets which unit: every owner or tenant without a current unit, by name,
 * takes the next unit nobody lives in. Pure, so the order is testable and a
 * rerun links nobody twice. The demo admin is staff here, not a resident.
 */
export function planHomes(
  units: Array<{ id: string; unit_number: string }>,
  members: Array<{ id: string; first_name?: string | null; last_name?: string | null; member_type?: string | null; user?: string | null }>,
  linkedMembers: Set<string>,
  occupiedUnits: Set<string>,
  adminUserId: string,
): Array<{ memberId: string; unitId: string; memberType: "owner" | "tenant" }> {
  const free = units.filter((u) => !occupiedUnits.has(u.id));
  const residents = members
    .filter((m) => (m.member_type === "owner" || m.member_type === "tenant") && m.user !== adminUserId && !linkedMembers.has(m.id))
    .sort((a, b) => `${a.last_name ?? ""} ${a.first_name ?? ""}`.localeCompare(`${b.last_name ?? ""} ${b.first_name ?? ""}`));
  return residents.slice(0, free.length).map((m, i) => ({
    memberId: m.id,
    unitId: free[i]!.id,
    memberType: m.member_type as "owner" | "tenant",
  }));
}

/** Units for the demo, and each resident linked to one, so a unit tile has a name and a balance. */
async function seedHomes(c: Round3Ctx, def: DemoDef, orgId: string, adminUserId: string): Promise<void> {
  const wanted = DEMO_UNITS[def.slug];
  if (!wanted) return;
  try {
    const read = async (collection: string, filter: Record<string, any>, fields: string): Promise<any[]> =>
      (await c.dx(`/items/${collection}${qs({ filter, fields, limit: -1 })}`))?.data || [];
    c.log("  Homes:");
    const have = await read("hoa_units", { organization: { _eq: orgId } }, "id,unit_number,status");
    const byNumber = new Map(have.map((u) => [String(u.unit_number), u]));
    for (const n of wanted) {
      if (byNumber.has(n)) continue;
      const row = await mut(c, `unit ${n}`, "POST", "/items/hoa_units", { organization: orgId, unit_number: n, status: "active" });
      byNumber.set(n, row?.data ?? { id: `DRY_UNIT_${n}`, unit_number: n, status: "active" });
    }
    const units = [...byNumber.values()]
      .filter((u) => u.status !== "archived" && u.status !== "inactive")
      .sort((a, b) => String(a.unit_number).localeCompare(String(b.unit_number), undefined, { numeric: true }));
    const today = c.now.toISOString().slice(0, 10);
    const links = (await read("hoa_member_units", { unit_id: { organization: { _eq: orgId } } }, "member_id,unit_id,end_date"))
      .filter((l) => !l.end_date || l.end_date >= today);
    const members = await read("hoa_members", { organization: { _eq: orgId }, status: { _eq: "active" } }, "id,first_name,last_name,member_type,user");
    const plan = planHomes(
      units.map((u) => ({ id: u.id, unit_number: String(u.unit_number) })),
      members,
      new Set(links.map((l) => idOf(l.member_id)).filter(Boolean) as string[]),
      new Set(links.map((l) => idOf(l.unit_id)).filter(Boolean) as string[]),
      adminUserId,
    );
    if (!plan.length) c.log("  – everyone already has a home");
    const since = new Date(c.now.getTime() - 365 * 86_400_000).toISOString().slice(0, 10);
    for (const p of plan) {
      await mut(c, `home ${p.memberType} → unit ${units.find((u) => u.id === p.unitId)?.unit_number}`, "POST", "/items/hoa_member_units", {
        member_id: p.memberId, unit_id: p.unitId, member_type: p.memberType, is_primary_unit: true, start_date: since,
      });
    }
  } catch (e) {
    c.log(`  Homes skipped: ${(e as Error).message}`);
  }
}

/** The scenario is extra: if it fails, the demo itself is already restored, so say so and go on. */
async function runScenario(ctx: Round3Ctx, orgId: string, adminUserId: string, second = false): Promise<void> {
  try {
    if (second) await seedManagerSecondCommunity(ctx, { orgId, adminUserId });
    else await seedScenario(ctx, { orgId, adminUserId });
  } catch (e) {
    ctx.log(`  Scenario skipped: ${(e as Error).message}`);
  }
}

/** The Ideas board (./ideas.ts), extra in the same way as the scenario. */
async function runIdeas(ctx: Round3Ctx, io: SeedIO, t: { orgId: string; adminUserId: string; heroImageId: string | null }): Promise<void> {
  const bytes = async (endpoint: string) => {
    const res = await fetch(`${io.baseUrl}${endpoint}`, { headers: { Authorization: `Bearer ${io.token}` } });
    if (!res.ok) throw new Error(`HTTP ${res.status} (GET ${endpoint})`);
    return new Uint8Array(await res.arrayBuffer());
  };
  try {
    await seedDemoIdeas({ ...ctx, bytes }, t);
  } catch (e) {
    ctx.log(`  Ideas skipped: ${(e as Error).message}`);
  }
}

/** Spaces (./spaces.ts), extra in the same way. The garage plan is drawn with sharp, loaded only here. */
async function runSpaces(ctx: Round3Ctx, t: { orgId: string; adminUserId: string }): Promise<void> {
  const renderPlan = async (svg: string) => {
    const sharp = (await import("sharp")).default;
    return new Uint8Array(await sharp(Buffer.from(svg)).png({ compressionLevel: 9, palette: true }).toBuffer());
  };
  try {
    await seedDemoSpaces({ ...ctx, renderPlan }, t);
  } catch (e) {
    ctx.log(`  Spaces skipped: ${(e as Error).message}`);
  }
}

/** Pages (./pages.ts), extra in the same way. The About page's photo is the hero photo, re-encoded by Directus. */
async function runPages(ctx: Round3Ctx, io: SeedIO, t: { orgId: string; adminUserId: string; heroImageId: string | null }): Promise<void> {
  const bytes = async (endpoint: string) => {
    const res = await fetch(`${io.baseUrl}${endpoint}`, { headers: { Authorization: `Bearer ${io.token}` } });
    if (!res.ok) throw new Error(`HTTP ${res.status} (GET ${endpoint})`);
    return new Uint8Array(await res.arrayBuffer());
  };
  try {
    await seedDemoPages({ ...ctx, bytes }, t);
  } catch (e) {
    ctx.log(`  Pages skipped: ${(e as Error).message}`);
  }
}

/** Connections (./connections.ts), extra in the same way. */
async function runConnections(ctx: Round3Ctx, t: { orgId: string; adminUserId: string; keys: ConnectionKeys | null }): Promise<void> {
  try {
    await seedDemoConnections(ctx, t);
  } catch (e) {
    ctx.log(`  Connections skipped: ${(e as Error).message}`);
  }
}

/** The assistant's memories, waiting cards and lessons (./companion.ts), best-effort in the same way. Demo orgs only; nothing is sent or run. */
async function runCompanion(ctx: Round3Ctx, t: { orgId: string; orgName: string; adminUserId: string }): Promise<void> {
  try {
    await seedDemoCompanion(ctx, t);
  } catch (e) {
    ctx.log(`  Assistant companion skipped: ${(e as Error).message}`);
  }
}

/** The sample bank feed (./bank.ts), best-effort in the same way; skipped until `pnpm create:bank` is applied. */
async function runBank(ctx: Round3Ctx, t: { orgId: string; adminUserId: string; keys: ConnectionKeys | null }): Promise<void> {
  try {
    await seedDemoBank(ctx, t);
  } catch (e) {
    ctx.log(`  Bank feed skipped: ${(e as Error).message}`);
  }
}

// ── Round 3 ──────────────────────────────────────────────────────────────────

interface Round3Ctx {
  dx: (endpoint: string, options?: RequestInit) => Promise<any>;
  findOne: (collection: string, filter: any, fields?: string) => Promise<any>;
  dry: boolean;
  log: (msg: string) => void;
  now: Date;
  /** `collection.field` → does it exist? One probe per field per run. */
  fields: Map<string, boolean>;
}

interface Round3Target {
  orgId: string;
  /** The org's block_settings row (reminders live on it); null when it has none. */
  settingsId: string | null;
  adminUserId: string;
  /** The HOA Admin role id. */
  roleId: string;
}

const idOf = (v: any): string | null => (v == null ? null : typeof v === "string" ? v : (v.id ?? null));

/**
 * The ONLY way Round 3 writes. On a dry run it logs what it would have done and
 * returns null; otherwise it sends the request. Keeping every write behind one
 * function is what makes "--dry never writes" a property of the code rather than
 * of each call site remembering to check.
 */
async function mut(c: Round3Ctx, label: string, method: "POST" | "PATCH" | "DELETE", endpoint: string, body?: unknown): Promise<any> {
  if (c.dry) {
    c.log(`  (dry) ${label}`);
    return null;
  }
  c.log(`  ${label}`);
  return c.dx(endpoint, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

/** Has this field been migrated? Cached for the run. */
async function hasField(c: Round3Ctx, collection: string, field: string): Promise<boolean> {
  const key = `${collection}.${field}`;
  const known = c.fields.get(key);
  if (known !== undefined) return known;
  let ok = true;
  try {
    await c.dx(`/fields/${collection}/${field}`);
  } catch {
    ok = false;
  }
  c.fields.set(key, ok);
  return ok;
}

/** Make the demo show reminders, a recurring email, a channel with a DM, and a year of Reports. */
async function seedRound3(c: Round3Ctx, def: DemoDef, t: Round3Target): Promise<void> {
  const cfg = DEMO_ROUND3[def.slug as keyof typeof DEMO_ROUND3];
  if (!cfg) return;
  c.log(`  Round 3:`);
  await seedReminders(c, t);
  await seedChannels(c, cfg, t);
  await seedRecurringEmail(c, cfg, t);
  await seedLedger(c, def, cfg, t);
}

/** Every reminder rule on, as the board would leave it after approving each one's copy. */
async function seedReminders(c: Round3Ctx, t: Round3Target): Promise<void> {
  if (!(await hasField(c, "block_settings", "reminders"))) {
    c.log("  – reminders: block_settings.reminders is not there (pnpm create:reminder-log) — skipped");
    return;
  }
  if (!t.settingsId) {
    c.log("  – reminders: the org has no settings row — skipped");
    return;
  }
  const want = demoReminderSettings(t.adminUserId, c.now);
  const have = (await c.dx(`/items/block_settings/${t.settingsId}${qs({ fields: "reminders" })}`))?.data?.reminders;
  // Compare what the tick would read, not the approval stamps — those change every night.
  if (JSON.stringify(resolveReminderSettings(have)) === JSON.stringify(resolveReminderSettings(want))) {
    c.log("  = reminders already on");
    return;
  }
  await mut(c, "reminders: every rule ON", "PATCH", `/items/block_settings/${t.settingsId}`, { reminders: want });
}

/** Create `channel`/`user`'s membership row unless it is there. */
async function ensureChannelMember(c: Round3Ctx, channelId: string, userId: string, hoaMemberId: string | null, role: "admin" | "member", invitedBy: string): Promise<void> {
  if (await c.findOne("hoa_channel_members", { channel: { _eq: channelId }, user: { _eq: userId } })) return;
  await mut(c, `+ channel member ${userId.slice(0, 8)} (${role})`, "POST", "/items/hoa_channel_members", {
    channel: channelId,
    user: userId,
    hoa_member: hoaMemberId,
    role,
    invited_by: invitedBy,
  });
}

/** Find the channel by slug and make it published, or create it. Returns its id (null on a dry run that would create it). */
async function ensureChannel(c: Round3Ctx, orgId: string, slug: string, create: Record<string, any>, label: string): Promise<string | null> {
  const found = await c.findOne("hoa_channels", { organization: { _eq: orgId }, slug: { _eq: slug } }, "id,status");
  if (!found) return idOf((await mut(c, `+ ${label}`, "POST", "/items/hoa_channels", { ...create, slug, organization: orgId, status: "published" }))?.data);
  // A visitor can archive or delete it; the reset puts it back.
  if (found.status !== "published") await mut(c, `${label}: back to published`, "PATCH", `/items/hoa_channels/${found.id}`, { status: "published" });
  return found.id;
}

/**
 * A community channel and a direct message between the demo admin and one
 * directory member.
 *
 * A DM needs two USERS, and the directory members are only rows. So the chosen
 * member gets a Directus user (HOA Admin, like the demo admin — a DM is between
 * people who can use channels, dm.post.ts) with a random password nobody holds:
 * the demo login is the one fixed account, so this one can be messaged but never
 * signed into. It is linked to the member's row.
 */
async function seedChannels(c: Round3Ctx, cfg: DemoRound3Def, t: Round3Target): Promise<void> {
  if (t.adminUserId.startsWith("DRY_")) {
    c.log("  – channels: the demo user does not exist yet — skipped");
    return;
  }
  const adminMember = await c.findOne("hoa_members", { user: { _eq: t.adminUserId }, organization: { _eq: t.orgId } });
  const adminMemberId: string | null = adminMember?.id ?? null;

  // The DM's other person.
  const peer = await c.findOne("hoa_members", { organization: { _eq: t.orgId }, email: { _eq: cfg.dmPeerEmail } }, "id,first_name,last_name,user,role");
  let peerUserId: string | null = null;
  if (peer) {
    peerUserId = idOf(peer.user);
    if (!peerUserId) {
      const existing = (await c.dx(`/users${qs({ filter: { email: { _eq: cfg.dmPeerUserEmail } }, fields: "id", limit: 1 })}`))?.data?.[0];
      peerUserId = existing?.id ?? null;
    }
    if (!peerUserId) {
      const made = await mut(c, `+ user ${cfg.dmPeerUserEmail} (no one holds the password)`, "POST", "/users", {
        email: cfg.dmPeerUserEmail,
        first_name: peer.first_name,
        last_name: peer.last_name,
        password: `${globalThis.crypto.randomUUID()}${globalThis.crypto.randomUUID()}`,
        role: t.roleId,
        status: "active",
      });
      peerUserId = idOf(made?.data);
    }
    if (peerUserId && (idOf(peer.user) !== peerUserId || idOf(peer.role) !== t.roleId)) {
      await mut(c, `${peer.first_name} ${peer.last_name}: linked to their user, HOA Admin`, "PATCH", `/items/hoa_members/${peer.id}`, { user: peerUserId, role: t.roleId });
    }
  } else {
    c.log(`  – channels: ${cfg.dmPeerEmail} is not in the directory yet — only the channel`);
  }

  // The community channel.
  const channelId = await ensureChannel(
    c,
    t.orgId,
    cfg.channel.slug,
    { name: cfg.channel.name, description: cfg.channel.description, is_private: false, is_default: false },
    `channel #${cfg.channel.slug}`
  );
  if (channelId) {
    await ensureChannelMember(c, channelId, t.adminUserId, adminMemberId, "admin", t.adminUserId);
    if (peerUserId) await ensureChannelMember(c, channelId, peerUserId, peer?.id ?? null, "member", t.adminUserId);
  }

  // The direct message.
  if (!peerUserId) {
    if (peer) c.log("  – DM: follows once the user above exists");
    return;
  }
  if (!(await hasField(c, "hoa_channels", "is_dm"))) {
    c.log("  – DM: hoa_channels.is_dm is not there (pnpm add:channel-phase7) — skipped");
    return;
  }
  const dmId = await ensureChannel(
    c,
    t.orgId,
    dmSlug(t.adminUserId, peerUserId),
    { name: "Direct message", description: null, is_private: true, is_dm: true, is_default: false },
    "direct message"
  );
  if (dmId) {
    // Plain members, as dm.post.ts writes them: nobody in a DM can add or remove anyone.
    await ensureChannelMember(c, dmId, t.adminUserId, adminMemberId, "member", t.adminUserId);
    await ensureChannelMember(c, dmId, peerUserId, peer?.id ?? null, "member", t.adminUserId);
  }
}

/**
 * One recurring newsletter, scheduled for the next first Monday at 9:00. It has
 * to come from here: purgeDemoContent() deletes every demo hoa_emails row each
 * night, and the seed runs right after it.
 *
 * Nothing real goes out. When the series comes due the send path refuses a
 * demo org's mail (shouldBlockDemoEmail in sendgrid.ts) and reports success, so
 * the occurrence completes and rolls forward like any other.
 */
async function seedRecurringEmail(c: Round3Ctx, cfg: DemoRound3Def, t: Round3Target): Promise<void> {
  if (!(await hasField(c, "hoa_emails", "recurrence_rule"))) {
    c.log("  – email: hoa_emails.recurrence_rule is not there — skipped");
    return;
  }
  const phase4 = await hasField(c, "hoa_emails", "recurrence_timezone");
  const hasClass = await hasField(c, "hoa_emails", "email_class");
  const at = nextRecurringRun(c.now, DEMO_TIME_ZONE).toISOString();
  const payload: Record<string, any> = {
    organization: t.orgId,
    subject: cfg.email.subject,
    content: cfg.email.content,
    email_type: "newsletter",
    content_mode: "visual",
    greeting: cfg.email.greeting,
    salutation: cfg.email.salutation,
    include_board_footer: true,
    status: "scheduled",
    scheduled_at: at,
    next_run_at: at,
    // The first Monday, every month. Before Phase 4 there is no nth-weekday rule, so a plain monthly.
    recurrence_rule: phase4 ? "monthly_nth_weekday" : "monthly",
    visibility: "private",
    recipient_filter: "all",
    recipient_ids: null,
    web_slug: cfg.email.webSlug,
    ...(phase4 ? { recurrence_timezone: DEMO_TIME_ZONE } : {}),
    ...(hasClass ? { email_class: "community" } : {}),
  };

  const existing = await c.findOne("hoa_emails", { organization: { _eq: t.orgId }, web_slug: { _eq: cfg.email.webSlug } }, "id,status,scheduled_at,recurrence_rule");
  if (!existing) {
    await mut(c, `+ recurring email "${cfg.email.subject}" (next ${at})`, "POST", "/items/hoa_emails", payload);
    return;
  }
  // A send in flight is delivering from this row; leave it be.
  if (existing.status === "sending" || existing.status === "paused") {
    c.log(`  – email: ${existing.status}, left alone`);
    return;
  }
  if (existing.status === "scheduled" && existing.recurrence_rule === payload.recurrence_rule && Date.parse(existing.scheduled_at) === Date.parse(at)) {
    c.log("  = recurring email already scheduled");
    return;
  }
  await mut(c, `recurring email: rescheduled for ${at}`, "PATCH", `/items/hoa_emails/${existing.id}`, payload);
}

/**
 * Twelve months of paid dues and paid expenses, so Reports has a year to draw.
 *
 * The seed owns ONLY the rows it stamped (DEMO_SEED_NOTE in `notes`). Anything
 * else in the org — the billing engine's own overdue charges, an expense a
 * visitor typed — is left exactly as it is, and a month a member's dues are
 * already billed for by someone else is not billed again here. Its own rows are
 * replaced wholesale, but only when they differ from what would be written, so a
 * repeat run on the same day writes nothing; and only after re-reading that the
 * org really is a demo.
 */
async function seedLedger(c: Round3Ctx, def: DemoDef, cfg: DemoRound3Def, t: Round3Target): Promise<void> {
  const org = (await c.dx(`/items/hoa_organizations/${t.orgId}${qs({ fields: "id,is_demo" })}`))?.data;
  if (!org || org.is_demo !== true) throw new Error(`Refusing to replace payments of ${t.orgId}: not a demo org`);

  const emails = def.members.map((m) => m.email);
  const rows: Array<{ id: string; member_type?: string; email?: string }> =
    (await c.dx(`/items/hoa_members${qs({ filter: { organization: { _eq: t.orgId }, email: { _in: emails } }, fields: "id,member_type,email", limit: 100 })}`))?.data || [];
  rows.sort((a, b) => String(a.email).localeCompare(String(b.email)));

  const read = async (collection: string, filter: Record<string, any>, fields: string): Promise<any[]> =>
    (await c.dx(`/items/${collection}${qs({ filter: { organization: { _eq: t.orgId }, ...filter }, fields, limit: 1000 })}`))?.data || [];
  const mine = { notes: { _eq: DEMO_SEED_NOTE } };

  // Dues someone else billed: those (member, month)s are theirs.
  const billedByOthers = (await read("payment_requests", { request_type: { _eq: "monthly_dues" } }, "member,due_date,notes")).filter((r) => r.notes !== DEMO_SEED_NOTE);
  const want = buildDemoLedger(cfg, t.orgId, rows, c.now, new Set(billedByOthers.map((r) => occupiedKey(r.member, r.due_date))));

  const haveRequests = await read("payment_requests", mine, "id,member,request_type,title,amount,amount_paid,paid_at,status");
  const haveExpenses = await read("payment_expenses", mine, "id,category,title,vendor,amount,expense_date,status");

  const requestsSame = sameRows(haveRequests.map(requestKey), want.requests.map(requestKey));
  const expensesSame = sameRows(haveExpenses.map(expenseKey), want.expenses.map(expenseKey));

  const replace = async (collection: string, have: any[], rowsToWrite: any[]) => {
    if (have.length) {
      // Ids come from the org-and-marker-filtered read above, so this cannot reach another tenant or a row the seed did not write.
      await mut(c, `ledger: clear ${have.length} ${collection}`, "DELETE", `/items/${collection}`, have.map((r) => r.id));
      // More than the read returned? Keep clearing until none of its own are left.
      for (let pass = 0; pass < 20 && !c.dry && have.length >= 1000; pass++) {
        have = await read(collection, mine, "id");
        if (!have.length) break;
        await mut(c, `ledger: clear ${have.length} more ${collection}`, "DELETE", `/items/${collection}`, have.map((r) => r.id));
      }
    }
    for (let i = 0; i < rowsToWrite.length; i += 100) {
      await mut(c, `ledger: + ${Math.min(100, rowsToWrite.length - i)} ${collection}`, "POST", `/items/${collection}`, rowsToWrite.slice(i, i + 100));
    }
  };
  if (!requestsSame) await replace("payment_requests", haveRequests, want.requests);
  if (!expensesSame) await replace("payment_expenses", haveExpenses, want.expenses);
  if (requestsSame && expensesSame) c.log(`  = ledger already current (${want.requests.length} charges, ${want.expenses.length} expenses)`);
  else c.log(`  ledger${c.dry ? " would be" : ""}: ${want.requests.length} paid charges + ${want.expenses.length} paid expenses`);
  if (billedByOthers.length) c.log(`  ledger: left ${billedByOthers.length} dues charge(s) billed by someone else as they are`);

  // The balance the community held when the window opened now lives on its
  // Operating fund (docs/spec-funds.md Q10); the org's own fields are not touched.
  await seedDemoFunds(c, t.orgId, cfg.openingBalance, ledgerWindowStart(c.now));
}

/**
 * Delete visitor-added rows in each demo org so a reset returns to baseline.
 * Additive collections only — the org's own landing/hero/amenities/members/wallet
 * are rewritten by seedDemos(). Each collection is best-effort (a missing one is
 * skipped) and strictly scoped to the demo org id (tenant-safe).
 *
 * `hoa_emails` is in the list, which is why the demo's recurring email is made
 * by seedDemos() (it runs right after this) rather than by hand. Channels, the
 * DM and the paid ledger are not purged: seedDemos() keeps those current itself.
 */
/** Archive the unread notices that point at rows just deleted (as withdrawItemNotifications does). */
export async function archiveNoticesFor(dx: (path: string, init?: RequestInit) => Promise<any>, collection: string, ids: string[]): Promise<number> {
  let archived = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    try {
      const rows = (await dx(`/notifications${qs({ filter: { collection: { _eq: collection }, item: { _in: chunk }, status: { _eq: "inbox" } }, fields: "id", limit: -1 })}`))?.data || [];
      if (!rows.length) continue;
      await dx(`/notifications`, { method: "PATCH", body: JSON.stringify({ keys: rows.map((r: any) => r.id), data: { status: "archived" } }) });
      archived += rows.length;
    } catch {
      /* best-effort: a notice left behind is noise, not a failed reset */
    }
  }
  return archived;
}

export async function purgeDemoContent(io: SeedIO): Promise<Record<string, number>> {
  const dx = makeClient(io);
  const log = io.log || (() => {});
  const removed: Record<string, number> = {};
  const COLLECTIONS = ["hoa_invitations", "hoa_announcements", "hoa_documents", "hoa_emails", "hoa_projects", "hoa_meetings", "hoa_requests"];

  for (const def of DEMO_DEFS) {
    const org = (await dx(`/items/hoa_organizations${qs({ filter: { slug: { _eq: def.slug } }, fields: "id", limit: 1 })}`))?.data?.[0];
    if (!org) continue;
    // Visitors' ideas, with their photos; the seeded ones stay and the seed puts them back.
    try {
      const n = await purgeVisitorIdeas(dx, String(org.id), !!io.dry);
      if (n) removed.hoa_ideas = (removed.hoa_ideas || 0) + n;
    } catch {
      /* no Ideas collections here yet */
    }
    // Every space row (the seed writes the demo's back), its map images and the cars' links to it.
    try {
      for (const [k, n] of Object.entries(await purgeDemoSpaces(dx, String(org.id), !!io.dry))) removed[k] = (removed[k] || 0) + n;
    } catch {
      /* no Spaces collections here yet */
    }
    for (const col of COLLECTIONS) {
      try {
        const rows = (await dx(`/items/${col}${qs({ filter: { organization: { _eq: org.id } }, fields: "id", limit: 500 })}`))?.data || [];
        if (rows.length && !io.dry) {
          const ids = rows.map((r: any) => String(r.id));
          await dx(`/items/${col}`, { method: "DELETE", body: JSON.stringify(ids) });
          // Their unread notices go too: each reset recreates the row under a new
          // id, so a notice for the old one could never be opened or marked read,
          // and one piled up a day ("Please acknowledge: Water shut-off" ×7).
          // Their comments too: they name the row by id, with nothing to cascade.
          const said = (await dx(`/items/hoa_comments${qs({ filter: { organization: { _eq: org.id }, target_collection: { _eq: col }, target_id: { _in: ids } }, fields: "id", limit: -1 })}`))?.data || [];
          if (said.length) {
            await dx("/items/hoa_comments", { method: "DELETE", body: JSON.stringify(said.map((c: any) => c.id)) });
            removed.hoa_comments = (removed.hoa_comments || 0) + said.length;
          }
          removed.notifications = (removed.notifications || 0) + (await archiveNoticesFor(dx, col, ids));
        }
        removed[col] = (removed[col] || 0) + rows.length;
      } catch {
        /* collection may not exist / not have organization — skip */
      }
    }
  }
  log(`purged: ${JSON.stringify(removed)}`);
  return removed;
}
