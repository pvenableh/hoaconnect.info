// core/nuxt.config.ts
// Shared HOA Connect Nuxt LAYER, extended by the app at the repo root via
// `extends: ['./core']`.
// Holds the base plumbing every app inherits: modules, global CSS/theme, runtimeConfig
// (all env-var names unchanged so existing Vercel env keeps working), image/icon config,
// and the `#core` alias used by moved code to reference this layer's files.
// This layer is never built or deployed on its own.
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import tailwindcss from "@tailwindcss/vite";
import { SOLID_SURFACES_PREPAINT_SCRIPT } from "./shared/a11y/solid-surfaces";

// Absolute path to this layer's root, so `#core/...` resolves to core regardless of
// which app is consuming the layer (the consumer's `~`/`@`/`~~` point at the consumer).
const coreDir = fileURLToPath(new URL(".", import.meta.url));

// Stripe test/live mode. An explicit override so the PRODUCTION instance can run in
// Stripe TEST mode — complete Connect onboarding + payment/subscription dry-runs with
// test cards before taking real money — without flipping NODE_ENV. Set STRIPE_MODE=test
// (or =live). Unset → derive from NODE_ENV, so existing deployments are unchanged.
// The server-side counterpart is isStripeLiveMode() in core/server/utils/stripe.ts;
// keep the two in lockstep.
const stripeLiveMode = process.env.STRIPE_MODE
  ? process.env.STRIPE_MODE.toLowerCase() === "live"
  : process.env.NODE_ENV === "production";

// Build identity — the spine of client-side version detection (see useAppVersion +
// /api/version). Resolved ONCE at build/boot time and baked into the client bundle as
// runtimeConfig.public.buildId. After a redeploy the server boots with a fresh id, so a
// still-open tab (carrying the OLD baked id) polls /api/version, sees a mismatch, and
// can prompt the user to refresh. Must therefore be unique-per-deploy and stable within
// a deploy. Preference order: Vercel's per-deploy id → commit SHA → git SHA → dev stamp.
function resolveBuildId(): string {
  if (process.env.VERCEL_DEPLOYMENT_ID) return process.env.VERCEL_DEPLOYMENT_ID;
  if (process.env.VERCEL_GIT_COMMIT_SHA) return process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 8);
  try {
    return execSync("git rev-parse --short HEAD", {
      stdio: ["ignore", "pipe", "ignore"],
    })
      .toString()
      .trim();
  } catch {
    // No git context (e.g. some CI/containers) — fall back to a boot timestamp so the
    // value is still stable for this process and changes on the next build.
    return `build-${Date.now()}`;
  }
}
const buildId = resolveBuildId();

// ---------------------------------------------------------------------------
// Human-facing app version — the "HOA Connect v2.1.1027" label.
//
// MAJOR.MINOR come from the consuming app's package.json; the PATCH is the git
// commit count (`git rev-list --count HEAD`), so the visible number moves on
// every deploy without anyone editing a file. That movement is the point: it is
// the at-a-glance signal that a fresh build shipped.
//
// TAG-FREE BY DESIGN (ported from Earnest, which learned this the hard way). An
// earlier scheme there used `git describe --tags`; Vercel's authenticated clone
// fetches commits but NOT tags, so `describe` failed on every deploy and the
// version silently froze at the static package.json value. Counting commits
// needs only commit history, which `--unshallow` can restore — never tags.
//
// ⚠️ This is only the LABEL. Deploy freshness — the "a new version is
// available" prompt — is driven by `buildId` above and is untouched by any of
// this. Nothing parses `version` as numeric semver, which is what makes the
// sha7 fallback below safe.
function tryGit(cmd: string): string | null {
  try {
    return execSync(cmd, { stdio: ["ignore", "pipe", "ignore"], timeout: 30_000 })
      .toString()
      .trim();
  } catch {
    return null;
  }
}

// Read rather than `import ... from "./package.json"`: this layer has no
// package.json of its own, so the version belongs to whichever app extends it,
// and a static import would bake the repo-root path into the layer.
function readPkgVersion(): string {
  try {
    const raw = readFileSync(resolve(coreDir, "..", "package.json"), "utf8");
    return String(JSON.parse(raw).version || "0.0.0");
  } catch {
    return "0.0.0";
  }
}

function resolveAppVersion(): string {
  // Explicit override always wins (CI, a manual lever, a Vercel env var).
  const envVer = process.env.NUXT_PUBLIC_APP_VERSION?.trim();
  if (envVer) return envVer;

  const pkgVersion = readPkgVersion();
  // MAJOR.MINOR base from package.json; its static patch is deliberately ignored.
  const [major = "0", minor = "0"] = pkgVersion.split(".");
  const base = `${major}.${minor}`;

  // Vercel/CI usually hand us a shallow clone (the tip N commits only), which
  // would undercount. Try to complete the COMMIT history first — a no-op on a
  // full clone. On Vercel's build container the unshallow typically CANNOT
  // succeed, so re-check afterwards rather than trusting the count blindly.
  let shallow = tryGit("git rev-parse --is-shallow-repository") === "true";
  if (shallow) {
    tryGit("git fetch --unshallow --quiet");
    tryGit("git fetch --deepen=2147483647 --quiet");
    shallow = tryGit("git rev-parse --is-shallow-repository") === "true";
  }

  // Only trust the count when the history is actually COMPLETE. A shallow clone
  // would freeze the label at the clone depth — the "stuck at 2.0.10" bug.
  if (!shallow) {
    const count = tryGit("git rev-list --count HEAD");
    if (count && /^\d+$/.test(count)) return `${base}.${count}`;
  }

  // Shallow and un-deepenable, or no git at all: fall back to the deploy's
  // commit SHA as the patch. It is honest and it CHANGES every deploy, which
  // the frozen count would not.
  const sha = (
    process.env.NUXT_PUBLIC_BUILD_ID ||
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.GITHUB_SHA ||
    tryGit("git rev-parse HEAD") ||
    ""
  ).slice(0, 7);
  if (sha) return `${base}.${sha}`;

  // Last resort — the static package.json version, so the app still boots.
  return pkgVersion;
}

const appVersion = resolveAppVersion();
// Surface the resolved version in build/deploy logs for at-a-glance sanity.
console.log(`[version] app version resolved to ${appVersion}`);

export default defineNuxtConfig({
  // Nuxt 4 compatibility
  compatibilityDate: "2024-11-01",
  future: {
    compatibilityVersion: 4,
  },

  devtools: { enabled: true },

  // Dedicated, collision-free alias for layer-internal references. `~~`/`@@` resolve to
  // the *consuming* app's root, so moved code references this layer via `#core/...`.
  alias: {
    "#core": coreDir,
  },

  modules: [
    "nuxt-auth-utils",
    "@nuxt/icon",
    "@nuxt/image",
    "@nuxt/fonts",
    "@nuxtjs/seo",
    "@vueuse/nuxt",
    "@vee-validate/nuxt",
    "shadcn-nuxt",
  ],

  // vue-sonner ships its own stylesheet (toast positioning/animation/structure);
  // without it toasts render unstyled at the page bottom. Load it before our CSS
  // so our theme tokens (--normal-bg etc. in ui/sonner) can override on top.
  // main.css is referenced by absolute path so it resolves to the layer, not the app.
  css: [fileURLToPath(import.meta.resolve("vue-sonner/style.css")), resolve(coreDir, "app/assets/css/main.css")],

  // Copies every Reduce Transparency / Increase Contrast rule behind the in-app
  // "Solid surfaces" switch (`data-a11y-solid` on <html>): iOS exposes neither
  // setting to a page. See the plugin's header.
  postcss: {
    plugins: {
      [resolve(coreDir, "build/postcss-solid-surfaces.ts")]: {},
    },
  },

  runtimeConfig: {
    // Server-only keys (never exposed to client-side)
    directusServerToken: process.env.DIRECTUS_STATIC_TOKEN,
    // nuxt-auth-utils sealed session cookie (`nuxt-auth-session`), sealed with a
    // secret Nuxt derives from `appSecret`: set NUXT_APP_SECRET (≥ 32 chars).
    // Without an explicit maxAge it's a browser-SESSION cookie that dies on
    // browser close/restart; setting maxAge makes it a PERSISTENT cookie
    // matching the 7-day Directus refresh token, so a restart no longer logs
    // the user out. (Earnest parity §4.) The session still ends maxAge after
    // sign-in: see core/server/middleware/auth-session-lifetime.ts.
    session: {
      maxAge: 60 * 60 * 24 * 7,
      // Secure outside dev. In dev it is not, because iPhone Safari (and the iOS
      // simulator) will not keep a Secure cookie on http://localhost, so a
      // phone could not stay signed in to a local server.
      cookie: { sameSite: "lax", ...(process.env.NODE_ENV === "production" ? {} : { secure: false }) },
    },
    directus: {
      url: process.env.DIRECTUS_URL,
      staticToken: process.env.DIRECTUS_STATIC_TOKEN,
    },
    // Web push (VAPID). The PRIVATE key is server-only and must never be
    // exposed; the public one is published under `public` below so the browser
    // can subscribe. Generate a pair with `npx web-push generate-vapid-keys`.
    // Leave both empty and web push cleanly disables itself everywhere — the
    // account UI hides it and every send path becomes a no-op.
    vapidPrivateKey: process.env.NUXT_VAPID_PRIVATE_KEY || "",
    vapidSubject: process.env.NUXT_VAPID_SUBJECT || "mailto:support@hoaconnect.info",
    // OpenWeatherMap key (server-only) — powers the landing Weather widget via
    // /api/landing/weather. One platform key covers all tenants; if unset the
    // weather widget hides gracefully.
    openWeatherApiKey: process.env.OPENWEATHER_API_KEY,
    // Anthropic (Claude) key for the metered AI assistant ("Draft with AI" +
    // credit economy). Server-only; if unset the AI routes return 503 and the
    // composer's Draft-with-AI button hides.
    anthropicApiKey: process.env.ANTHROPIC_API_KEY,
    // Public "try the app" demo. Shared demo-admin creds used by /api/demo/login
    // (and seed-demo.ts). When either is unset the demo login route is disabled.
    demoUserEmail: process.env.DEMO_USER_EMAIL,
    demoUserPassword: process.env.DEMO_USER_PASSWORD,
    // Guardrail switch: when "true", is_demo orgs may send REAL emails (so the
    // owner can test delivery); otherwise demo email is simulated/logged only.
    demoAllowEmail: process.env.DEMO_ALLOW_EMAIL,
    // Voyage AI embedding key (server-only) — powers doc/bylaw RAG retrieval.
    // A separate vendor (own key/billing; does NOT consume Anthropic tokens),
    // metered into the same AI wallet as an `embed` feature. When unset every RAG
    // surface auto-hides (isRagConfigured() === false) and the assistant runs
    // exactly as before.
    voyageApiKey: process.env.VOYAGE_API_KEY,
    // Connections (docs/spec-connections.md, "Encryption"): the AES-256-GCM key
    // that seals provider credentials, 32 bytes base64, one per environment.
    // PREVIOUS is set only during a rotation, so rows sealed with the old key
    // still open while scripts/reseal-connection-secrets.ts reseals them.
    // Server-only (never under `public`); missing or wrong length fails closed
    // (core/server/utils/connection-secrets.ts).
    connectionsSecretKey: process.env.CONNECTIONS_SECRET_KEY || "",
    connectionsSecretKeyPrevious: process.env.CONNECTIONS_SECRET_KEY_PREVIOUS || "",
    // Pay links (docs/spec-pay-link.md §2.2): the HMAC key that signs every
    // pay-link token and derives every short code. 32+ random bytes, base64,
    // one per environment. PREVIOUS is set only during a rotation. Server-only
    // (never under `public`); unset or shorter than 32 bytes turns pay links
    // off everywhere (core/server/utils/pay-links.ts).
    payLinkSecret: process.env.PAY_LINK_SECRET || "",
    payLinkSecretPrevious: process.env.PAY_LINK_SECRET_PREVIOUS || "",
    // Plaid (docs/spec-bank-accounts.md §9): server-only, empty until the operator
    // has an account. PLAID_ENV is `sandbox` or `production`; PLAID_REDIRECT_URI is
    // the exact URI registered with Plaid for OAuth banks (/bank/oauth).
    plaidClientId: process.env.PLAID_CLIENT_ID || "",
    plaidSecret: process.env.PLAID_SECRET || "",
    plaidEnv: process.env.PLAID_ENV || "",
    plaidRedirectUri: process.env.PLAID_REDIRECT_URI || "",
    // QuickBooks Online (docs/spec-quickbooks.md, "What the operator supplies"):
    // server-only, empty until the operator has an Intuit app. QUICKBOOKS_ENVIRONMENT
    // is `sandbox` or `production`; QUICKBOOKS_REDIRECT_URI is the exact URI registered
    // with Intuit (/api/quickbooks/callback).
    quickbooksClientId: process.env.QUICKBOOKS_CLIENT_ID || "",
    quickbooksClientSecret: process.env.QUICKBOOKS_CLIENT_SECRET || "",
    quickbooksEnvironment: process.env.QUICKBOOKS_ENVIRONMENT || "",
    quickbooksRedirectUri: process.env.QUICKBOOKS_REDIRECT_URI || "",
    quickbooksWebhookVerifierToken: process.env.QUICKBOOKS_WEBHOOK_VERIFIER_TOKEN || "",
    // SendGrid configuration
    sendgridApiKey: process.env.SENDGRID_API_KEY,
    // SendGrid Signed Event Webhook verification key (base64 DER public key from
    // Settings → Mail Settings → Signed Event Webhook). When set, /api/email/
    // activity rejects unsigned/forged posts; when unset, events are accepted
    // unverified (with a warning) so the webhook works before signing is enabled.
    sendgridWebhookPublicKey: process.env.SENDGRID_WEBHOOK_PUBLIC_KEY,
    // Optional downstream consumer for the raw SendGrid event batch (fan-out).
    // When set, /api/email/activity forwards each batch verbatim here (e.g. the
    // legacy 1033 Lenox Directus flow trigger), so a single SendGrid Event
    // Webhook can serve both apps. The downstream applies its own category
    // filter. Unset = no forwarding.
    emailActivityForwardUrl: process.env.EMAIL_ACTIVITY_FORWARD_URL,
    // Timeout (ms) for that forward. The 1033 flow trigger responds slowly when
    // synchronous (cold start + inline ops); the request body is sent
    // immediately, so the downstream still fires even if we stop waiting. Tune
    // from Vercel without a redeploy. Default 15s.
    emailActivityForwardTimeoutMs: process.env.EMAIL_ACTIVITY_FORWARD_TIMEOUT_MS,
    // Optional category filter for the fan-out. When set, only events whose
    // `category` array contains an entry including this substring are forwarded,
    // and a batch with zero matches is NOT POSTed at all. This keeps a finicky
    // downstream (the 1033 Lenox flow's `_some` condition throws "Value is
    // required" on non-matching batches) from ever receiving a batch it can't
    // match. Unset = forward the raw batch verbatim (downstream self-filters).
    emailActivityForwardCategory: process.env.EMAIL_ACTIVITY_FORWARD_CATEGORY,
    // A SECOND, independent fan-out target (e.g. WeddingConnect), forwarded the
    // same way as the first with its own category filter — so one shared SendGrid
    // Event Webhook can serve a third app without disturbing the 1033 Lenox forward
    // above. Unset = no second forward. Auth the downstream via a token in its URL
    // (e.g. …/api/email/activity?k=<secret>), since we send no custom headers.
    emailActivityForwardUrl2: process.env.EMAIL_ACTIVITY_FORWARD_URL_2,
    emailActivityForwardCategory2: process.env.EMAIL_ACTIVITY_FORWARD_CATEGORY_2,
    // Stripe configuration
    stripeSecretKeyTest: process.env.STRIPE_SECRET_KEY_TEST,
    stripeSecretKeyLive: process.env.STRIPE_SECRET_KEY_LIVE,
    // Base webhook secret + optional per-mode secrets. When running test mode on a
    // prod deploy, set STRIPE_WEBHOOK_SECRET_TEST (the test endpoint's whsec) so the
    // live secret can stay in place — the server picks by mode, falling back to base.
    stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
    stripeWebhookSecretTest: process.env.STRIPE_WEBHOOK_SECRET_TEST,
    stripeWebhookSecretLive: process.env.STRIPE_WEBHOOK_SECRET_LIVE,
    // The Connect endpoint's secret (events on connected accounts: account.updated,
    // payout.*). Stripe keeps those on a separate endpoint with its own secret.
    stripeWebhookSecretConnectTest: process.env.STRIPE_WEBHOOK_SECRET_CONNECT_TEST,
    stripeWebhookSecretConnectLive: process.env.STRIPE_WEBHOOK_SECRET_CONNECT_LIVE,
    // Recurring Stripe Price ids for paid add-ons (see core/shared/billing/addons.ts).
    // Per-mode so test + live can coexist. Toggling an add-on adds/removes a
    // subscription item on the org's band subscription.
    stripeAddonStoragePriceTest: process.env.STRIPE_PRICE_ADDON_STORAGE_100_TEST,
    stripeAddonStoragePriceLive: process.env.STRIPE_PRICE_ADDON_STORAGE_100_LIVE,
    // The same add-on for a community billed yearly (Stripe won't mix intervals
    // on one subscription): $100/year.
    stripeAddonStoragePriceYearlyTest: process.env.STRIPE_PRICE_ADDON_STORAGE_100_YEARLY_TEST,
    stripeAddonStoragePriceYearlyLive: process.env.STRIPE_PRICE_ADDON_STORAGE_100_YEARLY_LIVE,
    // The connection add-ons (docs/spec-connections.md, Decided 5): one per
    // category, monthly and yearly, per mode. Unset until the operator creates
    // the prices in Stripe; the toggle answers 503 until then.
    stripeAddonConnectionAccessPriceTest: process.env.STRIPE_PRICE_ADDON_CONNECTION_ACCESS_TEST,
    stripeAddonConnectionAccessPriceLive: process.env.STRIPE_PRICE_ADDON_CONNECTION_ACCESS_LIVE,
    stripeAddonConnectionAccessPriceYearlyTest: process.env.STRIPE_PRICE_ADDON_CONNECTION_ACCESS_YEARLY_TEST,
    stripeAddonConnectionAccessPriceYearlyLive: process.env.STRIPE_PRICE_ADDON_CONNECTION_ACCESS_YEARLY_LIVE,
    stripeAddonConnectionCamerasPriceTest: process.env.STRIPE_PRICE_ADDON_CONNECTION_CAMERAS_TEST,
    stripeAddonConnectionCamerasPriceLive: process.env.STRIPE_PRICE_ADDON_CONNECTION_CAMERAS_LIVE,
    stripeAddonConnectionCamerasPriceYearlyTest: process.env.STRIPE_PRICE_ADDON_CONNECTION_CAMERAS_YEARLY_TEST,
    stripeAddonConnectionCamerasPriceYearlyLive: process.env.STRIPE_PRICE_ADDON_CONNECTION_CAMERAS_YEARLY_LIVE,
    // The phone add-ons (docs/spec-phone-line.md §11.1): the Phone line ($19/$190)
    // and the Custom voice ($6/$60), monthly and yearly, per mode. The toggle
    // answers 503 until the prices exist.
    stripeAddonPhoneLinePriceTest: process.env.STRIPE_PRICE_ADDON_PHONE_LINE_TEST,
    stripeAddonPhoneLinePriceLive: process.env.STRIPE_PRICE_ADDON_PHONE_LINE_LIVE,
    stripeAddonPhoneLinePriceYearlyTest: process.env.STRIPE_PRICE_ADDON_PHONE_LINE_YEARLY_TEST,
    stripeAddonPhoneLinePriceYearlyLive: process.env.STRIPE_PRICE_ADDON_PHONE_LINE_YEARLY_LIVE,
    stripeAddonPhoneVoicePriceTest: process.env.STRIPE_PRICE_ADDON_PHONE_VOICE_TEST,
    stripeAddonPhoneVoicePriceLive: process.env.STRIPE_PRICE_ADDON_PHONE_VOICE_LIVE,
    stripeAddonPhoneVoicePriceYearlyTest: process.env.STRIPE_PRICE_ADDON_PHONE_VOICE_YEARLY_TEST,
    stripeAddonPhoneVoicePriceYearlyLive: process.env.STRIPE_PRICE_ADDON_PHONE_VOICE_YEARLY_LIVE,
    // The phone line's platform credentials (server only; one Twilio account
    // holds a sub-account per community) and the ElevenLabs key for custom
    // voices. PHONE_MONTHLY_LIMIT_USD overrides the $15 default spend limit.
    twilioAccountSid: process.env.TWILIO_ACCOUNT_SID,
    twilioAuthToken: process.env.TWILIO_AUTH_TOKEN,
    elevenlabsApiKey: process.env.ELEVENLABS_API_KEY,
    phoneMonthlyLimitUsd: process.env.PHONE_MONTHLY_LIMIT_USD,
    // Stripe Connect: platform fee taken on resident dues routed through a
    // connected (Express) account, as a percentage of the charge. Default 2%.
    // Confirm the final rate with the business before going live.
    stripeConnectFeePercent: process.env.STRIPE_CONNECT_FEE_PERCENT || "2",

    public: {
      directus: {
        url: process.env.DIRECTUS_URL,
        websocketUrl: process.env.DIRECTUS_WEBSOCKET_URL,
      },
      // Role IDs for permission checking
      // App Administrator - full system access
      directusRoleAppAdmin: process.env.NUXT_PUBLIC_DIRECTUS_ROLE_APP_ADMIN || "c4903b32-db6f-4479-a627-55be7f328321",
      // HOA Admin - organization-level admin access
      directusRoleHoaAdmin: process.env.NUXT_PUBLIC_DIRECTUS_ROLE_HOA_ADMIN || "38494e81-9b49-4c64-a197-fcb8097cd433",
      // HOA Member - regular member access (front-facing only)
      directusRoleMember: process.env.NUXT_PUBLIC_DIRECTUS_ROLE_MEMBER || "558b04ed-fdcc-48c2-9cd0-977cccf988b9",
      // Property Manager - external management staff with admin-granted, org-scoped access
      directusRolePropertyManager: process.env.NUXT_PUBLIC_DIRECTUS_ROLE_PROPERTY_MANAGER || "b3c5a96f-ca24-41f1-8c1f-5683db384844",
      // Platform Support - HOA Connect staff: reads the operator console (/ops) and works the
      // support inbox, no money actions. Fixed id, created by scripts/create-platform-support-role.ts.
      // Until that script has run nobody holds it, so the id matches no one.
      directusRolePlatformSupport: process.env.NUXT_PUBLIC_DIRECTUS_ROLE_PLATFORM_SUPPORT || "85410c80-18b7-40eb-b066-4393b969add4",
      // Legacy - keeping for backwards compatibility
      directusRoleAdmin: process.env.NUXT_PUBLIC_DIRECTUS_ROLE_ADMIN,
      directusRoleUser: process.env.NUXT_PUBLIC_DIRECTUS_ROLE_USER,
      // Legacy - can be removed after migration
      directusUrl: process.env.DIRECTUS_URL,
      // The platform's own domain. Its APEX serves marketing, `app.` and the
      // per-org subdomains serve the product, and anything else is a customer's
      // custom domain. Marketing-host detection derives from this (see
      // isMarketingHost) rather than a separate env var, so the two can't drift.
      mainDomain: process.env.NUXT_PUBLIC_MAIN_DOMAIN || "hoaconnect.info",
      // Mapbox public token (pk.*) for static location maps on org landing pages.
      // Set NUXT_PUBLIC_MAPBOX_TOKEN in the environment (kept out of the repo).
      mapboxToken: process.env.NUXT_PUBLIC_MAPBOX_TOKEN || "",
      appUrl: process.env.APP_URL || "http://localhost:3000",
      fromEmail: process.env.FROM_EMAIL,
      siteTitle: "HOA Connect - Premier Property Management App",
      siteSubtitle: "",
      siteDescription:
        "Premier Property Management App for Property Owners and Property Managers. Streamline your property management with HOA Connect.",
      // Stripe public key — chosen by STRIPE_MODE (see stripeLiveMode above).
      stripePublicKey: stripeLiveMode
        ? process.env.STRIPE_PUBLIC_KEY_LIVE
        : process.env.STRIPE_PUBLIC_KEY_TEST,
      // Surfaced so the UI can show an unmistakable "Stripe test mode" badge when
      // the instance is transacting against test Stripe (esp. on the prod URL).
      stripeTestMode: !stripeLiveMode,
      // Both publishable keys (public by design): a community in test mode
      // (hoa_organizations.payments_test_mode, spec-payments-exact §7) loads
      // Stripe.js with the test key even when the platform is live.
      stripePublicKeyTest: process.env.STRIPE_PUBLIC_KEY_TEST,
      stripePublicKeyLive: process.env.STRIPE_PUBLIC_KEY_LIVE,
      // Agency billing: flat per-seat Price IDs for the agency plan (one Product,
      // monthly + yearly recurring Prices). See docs/stripe-setup.md.
      agencyPriceIdMonthly: process.env.STRIPE_AGENCY_PRICE_ID_MONTHLY || "",
      agencyPriceIdYearly: process.env.STRIPE_AGENCY_PRICE_ID_YEARLY || "",
      companyName: "HOA Connect",
      // Stripe Connect platform fee % (display only; the server recomputes the
      // authoritative fee from the private stripeConnectFeePercent).
      stripeConnectFeePercent: process.env.STRIPE_CONNECT_FEE_PERCENT || "2",
      // Default branding assets (Directus file IDs)
      // These are used when no organization is active or org has no custom branding
      defaultIconId: process.env.NUXT_PUBLIC_DEFAULT_ICON_ID || "",
      defaultLogoId: process.env.NUXT_PUBLIC_DEFAULT_LOGO_ID || "",
      // Human-facing release line (shown in the update prompt / About). Derived at
      // build time by resolveAppVersion() above — MAJOR.MINOR from package.json,
      // patch counted from git — so it is never hand-edited. Detection itself keys
      // off buildId, not this string.
      appVersion,
      // Per-deploy build identity baked into the client bundle. Compared against the
      // live value from GET /api/version to detect that a new version has shipped.
      buildId,
      // Web push applicationServerKey. Public by definition — it ships to every
      // browser that subscribes. Empty ⇒ push is disabled (see vapidPrivateKey).
      vapidPublicKey: process.env.NUXT_PUBLIC_VAPID_PUBLIC_KEY || "",
    },
  },

  experimental: {
    // A lazy route chunk that 404s has already broken the app by the time we
    // could ask permission, so reload immediately rather than surfacing an error.
    emitRouteChunkError: "automatic-immediate",
    // How often an open client re-checks the build manifest for a new deploy.
    // Fires `app:manifest:update`, signal 1 of three (see app-update.client.ts).
    checkOutdatedBuildInterval: 5 * 60_000,
  },

  // The platform host's sitemap lists only its public pages (plan session 15).
  // @nuxtjs/sitemap otherwise lists every route in app/pages, and nearly all of
  // them are behind sign-in (/dashboard, /ops/*, /settings/*…) or only work from
  // an emailed link (/auth/reset-password, /unsubscribe, /accept-invite). An
  // allowlist rather than an exclude list, so a new sign-in page stays out
  // without anyone remembering to add it here.
  //
  // `/` must stay: the module applies this filter AFTER sitemap-tenant.ts has
  // swapped a community domain's URLs for its own landing at `/`, so dropping it
  // would empty every community's sitemap. On the platform host `/` sends a
  // visitor to sign-in, which is where a search result should land anyway.
  sitemap: {
    include: ["/", "/signup", "/auth/login", "/auth/register"],
    // @nuxtjs/sitemap 9.2 stopped linking the stylesheet by default; kept so
    // /sitemap.xml is unchanged.
    xsl: "/__sitemap__/style.xsl",
  },

  // Bundled and on by default since @nuxtjs/seo 6: /llms.txt, a Markdown copy
  // of every page, and polling for old build assets. Off: they add public URLs
  // and requests this app never had.
  aiReady: false,
  skewProtection: false,

  routeRules: {
    // The service worker must NEVER be served from cache: a cached sw.js pins a
    // device to an old worker, and this one is responsible for push delivery and
    // for purging stale caches on activate.
    "/sw.js": {
      headers: { "cache-control": "no-cache, max-age=0, must-revalidate" },
    },
    // The build manifest is the file that tells a client it is stale — an edge
    // serving a cached copy defeats the entire mechanism.
    "/_nuxt/builds/latest.json": {
      headers: { "cache-control": "no-cache, max-age=0, must-revalidate" },
    },
    // Pay links (docs/spec-pay-link.md §4, §10 S5): the address is the
    // credential, so it is never cached, referred on, indexed or framed.
    "/pay/**": {
      headers: { "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex", "content-security-policy": "frame-ancestors 'none'" },
    },
    "/p/**": {
      headers: { "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex", "content-security-policy": "frame-ancestors 'none'" },
    },
  },

  vite: {
    // Cast: @tailwindcss/vite types against vite 7 while @nuxt/schema bundles
    // its own vite type identities — structurally identical, nominally not.
    plugins: [tailwindcss() as never],
  },

  build: {
    transpile: ["gsap", "swiper"],
  },

  app: {
    head: {
      charset: "utf-8",
      htmlAttrs: {
        lang: "en",
      },
      meta: [
        {
          name: "viewport",
          content:
            "width=device-width, initial-scale=1.0, maximum-scale=5, viewport-fit=cover",
        },
        // Installed/standalone PWA feel. `default` status bar adapts to the
        // app's own background so light + dark both read correctly (the manifest
        // already declares display:standalone + maskable icons). theme-color is
        // set per-org in useOrgBranding.
        { name: "mobile-web-app-capable", content: "yes" },
        { name: "apple-mobile-web-app-capable", content: "yes" },
        { name: "apple-mobile-web-app-status-bar-style", content: "default" },
        // The Home Screen name iOS offers on Add to Home Screen. A community's
        // host overrides it with the community's name in useOrgBranding, the
        // same name its manifest gives.
        { name: "apple-mobile-web-app-title", content: "HOA Connect" },
      ],
      link: [
        {
          rel: "preconnect",
          href: process.env.DIRECTUS_URL || "",
        },
        {
          rel: "dns-prefetch",
          href: process.env.DIRECTUS_URL || "",
        },
        // Note: manifest, favicon, and apple-touch-icon are set dynamically
        // via useOrgBranding composable to support multi-tenant branding
      ],
      // Solid surfaces (Appearance): stamped before first paint on every page,
      // so a person who turned it on never sees the glass flash in.
      script: [{ innerHTML: SOLID_SURFACES_PREPAINT_SCRIPT, tagPosition: "head" }],
    },
    pageTransition: { name: "page", mode: "out-in" },
    layoutTransition: { name: "layout", mode: "out-in" },
  },

  veeValidate: {
    autoImports: true,
    componentNames: {
      Form: "VeeForm",
      Field: "VeeField",
      FieldArray: "VeeFieldArray",
      ErrorMessage: "VeeErrorMessage",
    },
  },

  icon: {
    serverBundle: "remote",
    clientBundle: {
      scan: true,
    },
    collections: ["heroicons-outline", "heroicons-solid", "lucide"],
  },

  image: {
    quality: 80,
    format: ["webp", "avif", "png", "jpg"],
    screens: {
      xs: 320,
      sm: 640,
      md: 768,
      lg: 1024,
      xl: 1280,
      xxl: 1536,
    },
    providers: {
      directus: {
        provider: "~/providers/directus",
        options: {
          baseURL: process.env.DIRECTUS_URL,
        },
      },
    },
  },

  seo: {
    fallbackTitle: false,
    // Off: it adds icon links for every icon file in public/, a second
    // apple-touch-icon beside the community's own from useOrgBranding.
    metaDataFiles: false,
  },

  // Off. No page calls defineOgImage: every share image is a plain og:image
  // from useSeoMeta (a community's upload, or /og-image.jpg). nuxt-og-image 7
  // (in @nuxtjs/seo 6) also fails the build on the satori and @nuxt/fonts
  // versions here, and it no longer ships the "NuxtSeo" template this named.
  ogImage: {
    enabled: false,
  },

  typescript: {
    strict: false,
    typeCheck: false,
    shim: false,
  },
});
