/**
 * Standalone billing WORKER — runs on the scheduled GitHub Actions workflow
 * (.github/workflows/billing-worker.yml), NOT in the Vercel app. Talks directly
 * to Directus (admin token), Stripe (each community's own mode: test when its
 * payments_test_mode is on, else the platform default, test unless
 * BILLING_STRIPE_MODE=live)
 * and SendGrid (REST), and reuses the pure billing engine + the branded email
 * render, so a dues reminder looks like every other HOA Connect email.
 *
 * One run, per organization, in this order (see docs/billing-cron.md):
 *   1. generate   active schedules → engine → insert charges whose key is new,
 *                 then schedule.last_generated_period = newest period emitted
 *   1b. credit    a member's held credit (an overpayment's `credit` rows) is
 *                 applied to their open charges as `credit_applied` rows under
 *                 the transaction it came from (docs/spec-funds.md Q3), before
 *                 late fees, so a charge credit covers is never late
 *   2. late fees  every non-canceled charge → engine → insert late-fee charges;
 *                 open charges past the grace period are flipped to `overdue`
 *   3. autopay    per charge due date, never early (core/shared/billing/autopay.ts):
 *                 notices first (10-day for a changed amount, 3-day reminder),
 *                 then one PaymentIntent (off_session, confirm) on the org's
 *                 CONNECTED account for the member's due charges in scope, priced
 *                 through the quote; the webhook splits the payment. A failure is
 *                 retried once, 3 days later, then the owner and treasurer hear
 *   4. reminders  due in 7 days / due today / past grace → email + push, each
 *                 stage once per charge, one message per member per run
 *   5. ledger     one `billing_run` entry per org when anything happened
 *
 * Idempotent by construction: charges carry an engine key, late fees are
 * detected from the fees already applied, autopay keys each run on
 * its day and reads Stripe's record of past runs, reminders record the stage they sent in payment_requests.metadata.
 *
 *   pnpm billing:worker -- --dry-run                 # report, write nothing
 *   pnpm billing:worker -- --dry-run --org <slug>    # one org
 *   pnpm billing:worker                              # generate + fees + reminders
 *   pnpm billing:worker -- --autopay                 # ...and charge saved methods
 *   pnpm billing:worker -- --autopay --autopay-member <member id>
 *   pnpm billing:worker -- --as-of 2026-10-01        # pretend it is that day
 *
 * Autopay moves money and is OFF unless --autopay is passed. --autopay-member
 * narrows it to one member; use it the first time against a test card.
 *
 * Env: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN, STRIPE_SECRET_KEY_TEST and, for
 *      live communities, STRIPE_SECRET_KEY_LIVE with BILLING_STRIPE_MODE=live
 *      (the platform default; a test community stays on the test key),
 *      PAYMENT_FEE_FIELDS=1 once add-payment-fee-fields is applied,
 *      SENDGRID_API_KEY, FROM_EMAIL, FROM_NAME, APP_URL, BILLING_TZ (default
 *      America/New_York), NUXT_PUBLIC_VAPID_PUBLIC_KEY, NUXT_VAPID_PRIVATE_KEY,
 *      NUXT_VAPID_SUBJECT, DEMO_ALLOW_EMAIL.
 */

import { createDirectus, rest, staticToken, readItems, createItem, createItems, updateItem, readUsers, deleteItem } from "@directus/sdk";
import Stripe from "stripe";
import webpush from "web-push";
// Reused app modules — imported by RELATIVE path (the `#core` alias is Nuxt-only).
import {
  chargesDueForPeriod,
  chargeKey,
  lateFeesToApply,
  planAutopay,
  type AutopayHistory,
  type AutopayAttempt,
  type AutopayNotice,
  type AutopayNoticeRecord,
  type ScheduleLike,
  type BillableLink,
  type ChargeLike,
  type ChargeDraft,
  type LateFeeDraft,
  type MethodLike,
} from "../core/shared/billing/engine";
import { feeSettingsOf } from "../core/shared/billing/fee-settings";
import { LATE_FEE_DEFAULTS, lateFeePolicyOf } from "../core/shared/billing/late-fee-defaults";
import { QUOTE_VERSION, QuoteError, directChargeApplicationFeeCents, quote, type CardFunding, type Quote } from "../core/shared/billing/quote";
import { orgsToBill } from "../core/shared/finance/levels";
import { modeOfOrg, secretKeyEnvFor, type StripeMode } from "../core/shared/billing/stripe-mode";
import { lateFeeFundFor, scheduleFundFor } from "../core/shared/billing/schedule-fund";
import { chargesOnTheirWay, PENDING_TX_FIELDS } from "../core/shared/billing/pending-payments";
import {
  DEFAULT_APPLY_ORDER,
  chargeUpdates,
  heldCreditByTransaction,
  planCreditApplications,
  type ApplyOrder,
} from "../core/shared/funds/allocate";
import { fromCents } from "../core/shared/money/charge-corrections";
import { creditAppliedDedupeKey, fundsDedupeKeysOn, isRecordNotUnique } from "../core/shared/funds/dedupe";
import { metadataOf, stampAfterDelta } from "../core/shared/funds/settle";
import { buildBillingRunEntry } from "../core/shared/ledger/entries";
import { bellAllowed, emailMasterOn } from "../core/shared/notifications/preferences";
import { resolveEmailBranding } from "../core/server/utils/email-branding";
import { buildEmailHtml, buildEmailText } from "../core/server/utils/email-templates-mjml";
import { resolveSender } from "../core/server/utils/sendgrid";
import { essentialEmailAllowed } from "../core/shared/email/email-class";
import { resolveReminderSettings } from "../core/shared/reminders/settings";
import { runWithHeartbeat } from "./lib/job-heartbeat";

// ── Config ──────────────────────────────────────────────────────────────────

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(name);
const opt = (name: string): string | undefined => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

// Unknown arguments abort. A mistyped or unsplit flag ("--dry-run --org x" as
// one token) must not quietly turn a rehearsal into a live run.
{
  const FLAGS = new Set(["--dry-run", "--autopay"]);
  const OPTS = new Set(["--autopay-member", "--org", "--as-of"]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--") continue;
    if (FLAGS.has(a)) continue;
    if (OPTS.has(a) && argv[i + 1] && !argv[i + 1]!.startsWith("--")) { i++; continue; }
    console.error(`❌ Unrecognised argument "${a}". Known: ${[...FLAGS, ...OPTS].join(" ")}`);
    process.exit(1);
  }
}

const DRY_RUN = flag("--dry-run");
const AUTOPAY = flag("--autopay");
const AUTOPAY_MEMBER = opt("--autopay-member") || null;
const ONLY_ORG = opt("--org") || null;
const TZ = process.env.BILLING_TZ || "America/New_York";
const AS_OF = opt("--as-of") || localDate(TZ, new Date());

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
// The platform default; each community's own mode wins (spec-payments-exact §7).
const STRIPE_LIVE = (process.env.BILLING_STRIPE_MODE || "").toLowerCase() === "live";
// payments_test_mode exists once add-payment-fee-fields is applied.
const MODE_FIELDS_ON = process.env.PAYMENT_FEE_FIELDS === "1";
const SENDGRID_API_KEY = process.env.SENDGRID_API_KEY;
const FROM_EMAIL = process.env.FROM_EMAIL || "noreply@hoaconnect.info";
const FROM_NAME = process.env.FROM_NAME || "HOA Connect";
const APP_URL = process.env.APP_URL || "";
const DEMO_ALLOW_EMAIL = ["1", "true", "yes"].includes((process.env.DEMO_ALLOW_EMAIL || "").toLowerCase());
const VAPID_PUBLIC = process.env.NUXT_PUBLIC_VAPID_PUBLIC_KEY || "";
const VAPID_PRIVATE = process.env.NUXT_VAPID_PRIVATE_KEY || "";
const VAPID_SUBJECT = process.env.NUXT_VAPID_SUBJECT || "mailto:support@hoaconnect.info";

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}
if (!/^\d{4}-\d{2}-\d{2}$/.test(AS_OF)) {
  console.error(`❌ --as-of must be YYYY-MM-DD, got ${AS_OF}`);
  process.exit(1);
}
if (AUTOPAY && !DRY_RUN && !process.env[secretKeyEnvFor(STRIPE_LIVE ? "live" : "test")]) {
  console.error("❌ --autopay needs STRIPE_SECRET_KEY_TEST (or _LIVE with BILLING_STRIPE_MODE=live)");
  process.exit(1);
}
if (!DRY_RUN && !SENDGRID_API_KEY) {
  console.warn("⚠️  SENDGRID_API_KEY not set — reminder emails will be skipped");
}

const directus = createDirectus(DIRECTUS_URL).with(staticToken(DIRECTUS_STATIC_TOKEN)).with(rest());
const stripeClients = new Map<StripeMode, Stripe | null>();
/**
 * The community's Stripe client, in its own mode: a test community never
 * reaches the live key, a live one never the test key. Null when that mode's
 * key is not set (its autopay is skipped).
 */
function stripeFor(org: OrgRow): { stripe: Stripe | null; mode: StripeMode } {
  const mode = modeOfOrg(org, STRIPE_LIVE);
  if (!stripeClients.has(mode)) {
    const key = process.env[secretKeyEnvFor(mode)];
    stripeClients.set(
      mode,
      key ? new Stripe(key, { apiVersion: "2024-11-20.acacia" as unknown as Stripe.LatestApiVersion, typescript: true }) : null,
    );
  }
  return { stripe: stripeClients.get(mode)!, mode };
}
const PUSH_ENABLED = !!(VAPID_PUBLIC && VAPID_PRIVATE);
if (PUSH_ENABLED) webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);

// ── Small helpers ───────────────────────────────────────────────────────────

function localDate(tz: string, now: Date): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(now)
      .reduce<Record<string, string>>((acc, p) => ((acc[p.type] = p.value), acc), {});
    return `${parts.year}-${parts.month}-${parts.day}`;
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** ISO date ± days, on UTC parts so the process timezone cannot shift it. */
function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

const id = (v: any): string | null => (v == null ? null : typeof v === "string" ? v : (v.id ?? null));
const money = (n: number) => `$${n.toFixed(2)}`;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const fmtDate = (d?: string | null) =>
  d ? new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";

const items = (collection: string, query: Record<string, any>): Promise<any[]> =>
  directus.request(readItems(collection as any, { limit: -1, ...query } as any)) as Promise<any[]>;

async function insert(collection: string, data: Record<string, any>): Promise<{ id: string } | null> {
  if (DRY_RUN) return null;
  return (await directus.request(createItem(collection as any, data as any))) as { id: string };
}

async function patch(collection: string, rowId: string, data: Record<string, any>): Promise<void> {
  if (DRY_RUN) return;
  await directus.request(updateItem(collection as any, rowId, data as any));
}

// ── Types for the rows we read ──────────────────────────────────────────────

interface OrgRow {
  id: string;
  name: string | null;
  slug: string;
  is_demo?: boolean | null;
  modules?: unknown;
  settings?: any;
  late_fee_enabled?: boolean | null;
  late_fee_amount?: number | null;
  late_fee_kind?: "flat" | "percent" | null;
  late_fee_repeat?: "once" | "monthly" | null;
  late_fee_cap?: number | null;
  payment_grace_period_days?: number | null;
  stripe_connect_account_id?: string | null;
  connect_charges_enabled?: boolean | null;
  allocation_order?: string | null;
  payments_test_mode?: boolean | null;
  state?: string | null;
  convenience_fee_payer?: string | null;
  convenience_fee_bank_cents?: number | null;
  convenience_fee_card_bps?: number | null;
}

interface ChargeRow extends ChargeLike {
  title?: string | null;
  metadata?: any;
  reminder_sent?: boolean | null;
}

interface MemberRow {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
  user?: string | null;
  /** Phase 3a's flag: a hard-bounced address gets no reminder. */
  email_bounced?: boolean | null;
}

interface RunCounts {
  charges: number;
  chargesAmount: number;
  lateFees: number;
  lateFeesAmount: number;
  autopayAttempted: number;
  autopaySucceeded: number;
  autopayAmount: number;
  reminders: number;
}

// ── 1. Generate ─────────────────────────────────────────────────────────────

/**
 * Links for a schedule: the org's hoa_member_units rows, narrowed by the
 * schedule's audience ({ all: true } or { units: [ids] }) and, for a legacy
 * per-member schedule, by its `member`.
 *
 * `unit_rate` for per_unit_rate schedules: hoa_units carries no rate field
 * yet, so every unit rates 1 (the schedule amount, per unit). Adding a unit
 * field is a schema change; the worker will read it from here once it exists.
 */
function linksFor(schedule: any, links: BillableLink[]): BillableLink[] {
  const audience = schedule.audience && typeof schedule.audience === "object" ? schedule.audience : null;
  const units: string[] | null = Array.isArray(audience?.units) ? audience.units.map(String) : null;
  const member = id(schedule.member);
  return links.filter((l) => (!units || units.includes(l.unit)) && (!member || l.member === member));
}

function existingKeysFor(charges: ChargeRow[], schedulesById: Map<string, any>): Set<string> {
  const keys = new Set<string>();
  for (const c of charges) {
    if (c.source !== "schedule" || !c.source_id || !c.unit || !c.period_start) continue;
    const split = schedulesById.get(c.source_id)?.amount_source === "ownership_pct";
    keys.add(chargeKey(c.source_id, id(c.unit)!, c.period_start.slice(0, 7), split ? c.member : null));
  }
  return keys;
}

async function generate(org: OrgRow, schedules: any[], funds: any[], links: BillableLink[], charges: ChargeRow[], counts: RunCounts): Promise<ChargeRow[]> {
  const schedulesById = new Map(schedules.map((s) => [s.id, s]));
  const existingKeys = existingKeysFor(charges, schedulesById);
  const inserted: ChargeRow[] = [];

  for (const s of schedules) {
    if (s.status !== "active") continue;
    // A closed fund, or one that is not this community's, takes no new charges.
    const target = scheduleFundFor(org.id, funds, s.fund);
    if (!target.ok) {
      console.log(`   schedule "${s.title}" skipped: ${target.reason}`);
      continue;
    }
    const schedule: ScheduleLike = { ...s, amount: Number(s.amount) };
    const drafts: ChargeDraft[] = chargesDueForPeriod(schedule, linksFor(s, links), AS_OF, { existingKeys });
    if (!drafts.length) continue;

    let newest = s.last_generated_period ?? "";
    for (const d of drafts) {
      const row = {
        status: "active",
        organization: org.id,
        member: d.member,
        unit: d.unit,
        request_type: d.request_type,
        title: d.title,
        description: d.prorated ? `Prorated for a partial period (${d.period_start} – ${d.period_end}).` : null,
        amount: d.amount,
        due_date: d.due_date,
        amount_paid: 0,
        amount_remaining: d.amount,
        period_start: d.period_start,
        period_end: d.period_end,
        source: d.source,
        source_id: d.source_id,
        fund: target.fund,
      };
      const created = await insert("payment_requests", row);
      inserted.push({ ...(row as any), id: created?.id ?? `dry:${d.key}` });
      existingKeys.add(d.key);
      counts.charges++;
      counts.chargesAmount += d.amount;
      if (d.period > newest) newest = d.period;
      console.log(`   ${DRY_RUN ? "would insert" : "inserted"} ${d.title} · unit ${d.unit} · member ${d.member} · ${money(d.amount)} due ${d.due_date}${d.prorated ? " (prorated)" : ""}`);
    }

    await patch("payment_schedules", s.id, {
      last_generated_period: newest,
      total_payments_generated: Number(s.total_payments_generated ?? 0) + drafts.length,
      last_payment_gnerated_at: new Date().toISOString(),
    });
    console.log(`   schedule "${s.title}" → last_generated_period ${newest}`);
  }
  return inserted;
}

// ── 1b. Credit ──────────────────────────────────────────────────────────────

const APPLY_ORDERS: readonly ApplyOrder[] = ["due_date_then_type", "due_date_only", "fees_last"];
const OPEN = new Set(["active", "overdue", "partially_paid"]);

/**
 * The one place held credit is applied (Q3): each member's unapplied credit
 * goes onto their open charges in the community's apply order, oldest credit
 * first, as `credit_applied` rows under the transaction the credit came from
 * (planCreditApplications); the charges move by the same lines, here and in
 * `charges`, so late fees and autopay see what is still owed. One read: the
 * org's allocation rows with no charge. Until a run applies it, the owner's
 * Pay amount nets the credit (GET /api/org/money/my-charges, creditCoverage).
 */
async function applyHeldCredit(org: OrgRow, funds: any[], charges: ChargeRow[]): Promise<void> {
  const operating = lateFeeFundFor(funds);
  if (!operating) return;
  const rows = await items("payment_allocations", {
    filter: { organization: { _eq: org.id }, payment_request: { _null: true } },
    fields: ["transaction", "member", "payment_request", "amount", "date"],
  });
  const credits = heldCreditByTransaction(rows);
  if (!credits.length) return;

  const open = charges.filter((c) => OPEN.has(String(c.status)) && c.member && !String(c.id).startsWith("dry:"));
  const byId = new Map(open.map((c) => [String(c.id), c as any]));
  const order = APPLY_ORDERS.includes(org.allocation_order as ApplyOrder) ? (org.allocation_order as ApplyOrder) : DEFAULT_APPLY_ORDER;
  const plans = planCreditApplications(
    credits,
    open.map((c: any) => ({
      id: String(c.id),
      memberId: String(c.member),
      fundId: id(c.fund),
      remainingCents: Math.max(0, Math.round(Number(c.amount ?? 0) * 100) - Math.round(Number(c.amount_paid ?? 0) * 100)),
      dueDate: c.due_date ?? null,
      requestType: c.request_type ?? null,
      createdAt: c.date_created ?? null,
    })),
    order,
    operating,
  );

  const today = AS_OF;
  const nowIso = new Date().toISOString();
  const dedupe = fundsDedupeKeysOn();
  const heldBefore = new Map(credits.map((c) => [`${c.transactionId}|${c.memberId}`, c.cents]));
  for (const plan of plans) {
    const used = plan.lines.filter((l) => l.chargeId).reduce((s, l) => s + l.amountCents, 0);
    if (!DRY_RUN) {
      const held = heldBefore.get(`${plan.transactionId}|${plan.memberId}`) ?? 0;
      try {
        // One request: the pair lands together or not at all.
        await directus.request(
          createItems("payment_allocations" as any, plan.lines.map((l) => ({
            organization: org.id,
            transaction: plan.transactionId,
            payment_request: l.chargeId,
            fund: l.fundId,
            member: plan.memberId,
            kind: l.kind,
            amount: fromCents(l.amountCents),
            date: today,
            refund_ref: null,
            ...(dedupe ? { dedupe_key: creditAppliedDedupeKey(plan.transactionId, held, l) } : {}),
          })) as any),
        );
      } catch (e) {
        if (!isRecordNotUnique(e)) throw e;
        // An overlapping run applied this credit (payment_allocations.dedupe_key)
        // and moves the charges; take its numbers for the steps after this one.
        const ids = [...new Set(plan.lines.map((l) => l.chargeId).filter((x): x is string => !!x))];
        const fresh = ids.length
          ? await items("payment_requests", { filter: { id: { _in: ids } }, fields: ["id", "amount_paid", "amount_remaining", "status", "paid_at", "metadata"] })
          : [];
        for (const r of fresh) Object.assign(byId.get(String(r.id)) ?? {}, r);
        console.log(`   credit from transaction ${plan.transactionId} already applied by another run · member ${plan.memberId}`);
        continue;
      }
    }
    const touched = [...new Set(plan.lines.map((l) => l.chargeId).filter((x): x is string => !!x))].map((cid) => byId.get(cid)).filter(Boolean);
    for (const u of chargeUpdates(plan.lines, touched.map((c: any) => ({ id: String(c.id), amount: c.amount, amount_paid: c.amount_paid, due_date: c.due_date ?? null })), nowIso)) {
      const c = byId.get(u.id);
      const paidAt = u.status === "paid" ? c?.paid_at || nowIso : null;
      // A charge settled from its allocations (core/shared/funds/settle.ts)
      // records which allocation total its amount_paid reflects; moved here by
      // these lines, that total moves with it.
      const delta = plan.lines.filter((l) => l.chargeId === u.id).reduce((s, l) => s + l.amountCents, 0);
      const metadata = stampAfterDelta(c?.metadata, delta);
      const next = { amount_paid: u.amount_paid, amount_remaining: u.amount_remaining, status: u.status, paid_at: paidAt, ...(metadata ? { metadata } : {}) };
      await patch("payment_requests", u.id, next);
      if (c) Object.assign(c, next);
    }
    console.log(`   ${DRY_RUN ? "would apply" : "applied"} ${money(used / 100)} credit · member ${plan.memberId} · from transaction ${plan.transactionId}`);
  }
}

// ── 2. Late fees ────────────────────────────────────────────────────────────

async function applyLateFees(org: OrgRow, funds: any[], charges: ChargeRow[], counts: RunCounts, onTheirWay: Set<string>): Promise<ChargeRow[]> {
  const policy = lateFeePolicyOf(org);
  // A charge with a bank payment on its way is not late while it clears (spec-payments-exact §3).
  const drafts: LateFeeDraft[] = lateFeesToApply(charges, policy, AS_OF, onTheirWay);
  const inserted: ChargeRow[] = [];
  // Q4: a late fee lands in Operating, whatever the parent charge's fund.
  const operating = lateFeeFundFor(funds);

  for (const d of drafts) {
    const row = {
      status: "active",
      organization: org.id,
      member: d.member,
      unit: d.unit,
      request_type: d.request_type,
      title: d.title,
      amount: d.amount,
      due_date: d.due_date,
      amount_paid: 0,
      amount_remaining: d.amount,
      // `once` fees carry no period; monthly ones carry the month they belong
      // to, which is how the engine sees them next month.
      period_start: d.period === "once" ? null : `${d.period}-01`,
      period_end: null,
      source: d.source,
      source_id: d.source_id,
      fund: operating,
    };
    const created = await insert("payment_requests", row);
    inserted.push({ ...(row as any), id: created?.id ?? `dry:${d.key}` });
    counts.lateFees++;
    counts.lateFeesAmount += d.amount;
    console.log(`   ${DRY_RUN ? "would apply" : "applied"} ${money(d.amount)} late fee on charge ${d.charge} (member ${d.member})`);
  }

  // Open charges past the grace period read as overdue from here on.
  const grace = Math.max(0, Math.floor(policy.grace_days ?? LATE_FEE_DEFAULTS.graceDays));
  for (const c of charges) {
    if (c.request_type === "late_fee" || !c.due_date || onTheirWay.has(c.id)) continue;
    const open = (c.status === "active" || c.status === "partially_paid") && Number(c.amount_remaining ?? 0) > 0;
    if (open && addDays(c.due_date, grace) < AS_OF) {
      await patch("payment_requests", c.id, { status: "overdue" });
      c.status = "overdue";
    }
  }
  return inserted;
}

// ── 3. Autopay ──────────────────────────────────────────────────────────────

interface AutopayMethodRow extends MethodLike {
  stripe_customer_id?: string | null;
  stripe_payment_method_id?: string | null;
  last4?: string | null;
  brand?: string | null;
}

interface AutopayState {
  methods: AutopayMethodRow[];
  history: AutopayHistory;
}

/** One spelling of "who and what" for a notice: the saved method as the owner knows it. */
const methodLabel = (m: AutopayMethodRow): string =>
  `${m.type === "us_bank_account" ? `${m.brand || "bank account"} account` : m.brand || "card"} ending ${m.last4 ?? "????"}`;

/** Every autopay PaymentIntent of the community, succeeded or not: the record of what ran. Stripe is the source; its idempotency keys cover the search lag. */
async function autopayAttempts(org: OrgRow): Promise<AutopayAttempt[]> {
  const { stripe } = stripeFor(org);
  if (!stripe || !org.stripe_connect_account_id) return [];
  const found = await stripe.paymentIntents
    .search({ query: `metadata['autopay']:'true' AND metadata['organization_id']:'${org.id}'`, limit: 100 }, { stripeAccount: org.stripe_connect_account_id })
    .autoPagingToArray({ limit: 1000 });
  const out: AutopayAttempt[] = [];
  for (const pi of found) {
    const md = pi.metadata ?? {};
    if (!md.member_id || !md.autopay_date) continue;
    out.push({
      member: md.member_id,
      date: md.autopay_date,
      retryOf: md.autopay_retry_of || null,
      status: pi.status === "succeeded" ? "succeeded" : pi.status === "processing" ? "processing" : "failed",
      amountCents: Number(md.autopay_subtotal_cents ?? md.subtotal_cents ?? pi.amount) || 0,
      charges: String(md.charge_ids ?? "").split(",").filter(Boolean),
      authorizedAt: md.autopay_authorized_at || null,
    });
  }
  return out;
}

/** Notices already sent, as stamped on the charges they name (`metadata.autopay_notices`). */
function sentNotices(charges: ChargeRow[]): AutopayNoticeRecord[] {
  const seen = new Map<string, AutopayNoticeRecord>();
  for (const c of charges) {
    const list = c.metadata && typeof c.metadata === "object" && Array.isArray(c.metadata.autopay_notices) ? c.metadata.autopay_notices : [];
    for (const n of list as AutopayNoticeRecord[]) seen.set(`${n.member}|${n.kind}|${n.runOn}|${n.amountCents}|${[...n.charges].sort().join(",")}`, n);
  }
  return [...seen.values()];
}

async function loadAutopay(org: OrgRow, charges: ChargeRow[]): Promise<AutopayState | null> {
  const methods = ((await items("payment_methods", {
    filter: { organization: { _eq: org.id }, is_autopay: { _eq: true }, status: { _eq: "active" } },
    fields: ["id", "member", "is_autopay", "autopay_day", "status", "type", "last4", "brand", "stripe_customer_id", "stripe_payment_method_id", ...(MODE_FIELDS_ON ? ["autopay_scope", "autopay_ceiling", "autopay_authorized_at"] : [])],
  })) as AutopayMethodRow[]).map((m) => ({ ...m, member: id(m.member)!, autopay_ceiling: m.autopay_ceiling == null ? null : Number(m.autopay_ceiling) }));
  if (!methods.length) return null;
  let attempts: AutopayAttempt[];
  try {
    attempts = await autopayAttempts(org);
  } catch (e) {
    // Without the record of past runs a changed amount cannot be told from an unchanged one: run nothing.
    console.warn(`   autopay: Stripe search failed, autopay skipped this pass (${(e as Error).message})`);
    return null;
  }
  return { methods, history: { attempts, notices: sentNotices(charges) } };
}

/** The community's price for a run, with the saved method's type (spec-payments-exact §1.1, §4). Null when it cannot be priced. */
async function priceRun(org: OrgRow, m: AutopayMethodRow, charges: ChargeRow[], run: { member: string; charges: string[] }, operatingFundId: string | null, fundingCache: Map<string, CardFunding>): Promise<Quote | null> {
  let funding = fundingCache.get(m.id);
  if (!funding) {
    funding = "unknown";
    const { stripe } = stripeFor(org);
    if (m.type !== "us_bank_account" && stripe && org.stripe_connect_account_id && m.stripe_payment_method_id) {
      try {
        const pm = await stripe.paymentMethods.retrieve(m.stripe_payment_method_id, { stripeAccount: org.stripe_connect_account_id });
        funding = (pm.card?.funding as CardFunding | undefined) ?? "unknown";
      } catch {
        /* unknown funding prices like a credit card */
      }
    }
    fundingCache.set(m.id, funding);
  }
  const open = charges.filter((c) => c.member === run.member && ["active", "partially_paid", "overdue"].includes(String(c.status)) && !c.id.startsWith("dry:"));
  try {
    return quote({
      charges: open.map((c) => ({
        id: c.id,
        fundId: id((c as any).fund),
        remainingCents: Math.round(Number(c.amount_remaining ?? 0) * 100),
        dueDate: c.due_date ?? null,
        requestType: c.request_type,
        createdAt: (c as any).date_created ?? null,
        title: String(c.title ?? ""),
        source: c.source ?? null,
      })),
      chargeIds: run.charges,
      heldCreditCents: 0, // held credit was applied to the charges earlier in this pass
      method: m.type === "us_bank_account" ? "us_bank_account" : "card",
      cardFunding: funding,
      communityState: org.state ?? null,
      fee: feeSettingsOf(org),
      order: APPLY_ORDERS.includes(org.allocation_order as ApplyOrder) ? (org.allocation_order as ApplyOrder) : DEFAULT_APPLY_ORDER,
      operatingFundId,
    });
  } catch (e) {
    if (e instanceof QuoteError) return null;
    throw e;
  }
}

/** Treasurer's user ids (current term); empty when the seat is empty. */
async function treasurerUserIds(orgId: string): Promise<string[]> {
  try {
    const seats = await items("hoa_board_members", {
      filter: {
        _and: [
          { hoa_member: { organization: { _eq: orgId }, status: { _eq: "active" } } },
          { status: { _eq: "published" } },
          { title: { _eq: "treasurer" } },
          { _or: [{ term_start: { _lte: AS_OF } }, { term_start: { _null: true } }] },
          { _or: [{ term_end: { _gte: AS_OF } }, { term_end: { _null: true } }] },
        ],
      },
      fields: [{ hoa_member: ["user"] }],
    });
    return [...new Set(seats.map((s) => id(s.hoa_member?.user)).filter((x): x is string => !!x))];
  } catch {
    return [];
  }
}

const longDate = (d: string) => fmtDate(d);

function noticeCopy(n: AutopayNotice, who: string, label: string, q: Quote | null, orgName: string): { subject: string; lead: string } {
  const amount = q ? money(q.totalCents / 100) : money(n.amountCents / 100);
  const fee = q && q.feeCents > 0 ? ` (${money(q.subtotalCents / 100)} plus a ${money(q.feeCents / 100)} payment fee)` : "";
  switch (n.kind) {
    case "ten_day":
      return {
        subject: `Autopay: ${amount} will be charged on ${longDate(n.runOn)}`,
        lead: `On ${longDate(n.runOn)}, ${orgName} will charge ${amount}${fee} to your ${label} for autopay. This is a notice of the amount and date. You can turn autopay off before then from your Payments page.`,
      };
    case "three_day":
      return {
        subject: `Reminder: autopay charges ${amount} on ${longDate(n.runOn)}`,
        lead: `A reminder: on ${longDate(n.runOn)}, ${orgName} will charge ${amount}${fee} to your ${label} for autopay.`,
      };
    case "over_ceiling":
      return {
        subject: `Autopay did not charge ${money(n.amountCents / 100)}: over your limit`,
        lead: `${who} has ${money(n.amountCents / 100)} due, which is over the autopay limit. Nothing was charged. The charges stay open until they are paid.`,
      };
    case "failed_stop":
      return {
        subject: "Autopay stopped after a failed payment",
        lead: `${who}'s autopay charge of ${money(n.amountCents / 100)} failed, and so did the retry. Autopay will not try these charges again; they stay open until they are paid.`,
      };
  }
}

/** Email one notice to the owner (and the treasurer for the staff kinds). True when the owner's copy went out. */
async function sendAutopayNotice(org: OrgRow, n: AutopayNotice, member: MemberRow | undefined, m: AutopayMethodRow, q: Quote | null): Promise<boolean> {
  const orgName = org.name || org.slug;
  const who = `${member?.first_name ?? ""} ${member?.last_name ?? ""}`.trim() || n.member;
  const { subject, lead } = noticeCopy(n, who, methodLabel(m), q, orgName);
  if (DRY_RUN) {
    console.log(`   would send autopay ${n.kind} → ${who} · ${subject}`);
    return false;
  }
  if (org.is_demo && !DEMO_ALLOW_EMAIL) {
    console.log(`   [demo] suppressed autopay ${n.kind} → ${who}`);
    return false;
  }
  const settings = org.settings && typeof org.settings === "object" ? org.settings : null;
  const orgForEmail = { ...org, settings };
  const branding = resolveEmailBranding(orgForEmail as any, null, { appUrl: APP_URL });
  const sender = resolveSender(orgForEmail, "transactional");
  const from = { email: sender.fromAddress || FROM_EMAIL, name: sender.fromName || FROM_NAME };
  const payUrl = APP_URL ? `${APP_URL}/${org.slug}/payments` : "";

  const recipients: { email: string; name?: string; owner: boolean }[] = [];
  const owner = member?.user ? (await directus.request(readUsers({ filter: { id: { _eq: member.user } } as any, fields: ["id", "email"] as any, limit: 1 })) as any[])[0] : null;
  const ownerEmail = owner?.email || member?.email || null;
  if (ownerEmail && essentialEmailAllowed(member)) recipients.push({ email: ownerEmail, name: member?.first_name || undefined, owner: true });
  if (n.to === "owner_and_treasurer") {
    const ids = await treasurerUserIds(org.id);
    if (ids.length) {
      const staff = (await directus.request(readUsers({ filter: { id: { _in: ids } } as any, fields: ["email", "first_name"] as any, limit: -1 }))) as any[];
      for (const u of staff) if (u.email && u.email !== ownerEmail) recipients.push({ email: u.email, name: u.first_name || undefined, owner: false });
    } else {
      console.log(`   autopay: no treasurer seat filled for ${org.slug}; ${n.kind} goes to the owner only`);
    }
  }
  if (!SENDGRID_API_KEY || !recipients.length) return false;

  let ownerDelivered = false;
  for (const r of recipients) {
    const content = `<p style="margin:0 0 12px">${esc(r.owner ? lead.replace(who + "'s", "your").replace(who + " has", "you have") : lead)}</p>${
      payUrl && r.owner ? `<p style="margin:24px 0 4px"><a href="${esc(payUrl)}" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:12px 24px;border-radius:9999px;font-weight:600;font-size:15px">Open payments</a></p>` : ""
    }`;
    const base = { organization: orgForEmail as any, subject, content, emailType: "notice", recipientFirstName: r.name, directusUrl: DIRECTUS_URL } as any;
    try {
      await sendViaSendgrid({
        to: r.email,
        toName: r.name,
        from,
        replyTo: sender.replyTo ? { email: sender.replyTo.email } : undefined,
        subject,
        html: buildEmailHtml({ ...base, appUrl: APP_URL, headerText: branding.headerText, footerImage: branding.footerImage, homepageUrl: branding.homepageUrl }),
        text: buildEmailText(base),
        orgId: org.id,
        sandbox: MODE_FIELDS_ON && org.payments_test_mode === true,
      });
      if (r.owner) ownerDelivered = true;
      console.log(`   emailed autopay ${n.kind} → ${r.email}`);
    } catch (e) {
      console.warn(`   autopay notice email FAILED → ${r.email}: ${(e as Error).message}`);
    }
  }
  return ownerDelivered;
}

/** Record a sent notice on the charges it names, so a second pass sends nothing. */
async function stampNotice(n: AutopayNotice): Promise<void> {
  const record: AutopayNoticeRecord = { member: n.member, kind: n.kind, runOn: n.runOn, amountCents: n.amountCents, charges: n.charges, sentOn: AS_OF };
  for (const cid of n.charges) {
    const fresh = (await items("payment_requests", { filter: { id: { _eq: cid } }, fields: ["id", "metadata"] }))[0];
    const prev = metadataOf(fresh?.metadata) as Record<string, any>;
    await patch("payment_requests", cid, { metadata: { ...prev, autopay_notices: [...(Array.isArray(prev.autopay_notices) ? prev.autopay_notices : []), record] } });
  }
}

/** Charges waiting on an autopay notice: due, but not late (core/shared/billing/autopay.ts). Computed before late fees. */
function autopayHeld(state: AutopayState | null, charges: ChargeRow[], onTheirWay: Set<string>): Set<string> {
  if (!AUTOPAY || !state) return new Set();
  return new Set(planAutopay(AS_OF, state.methods, charges, state.history, { onTheirWay }).held);
}

async function runAutopay(
  org: OrgRow,
  charges: ChargeRow[],
  members: Map<string, MemberRow>,
  counts: RunCounts,
  onTheirWay: Set<string>,
  state: AutopayState | null,
  operatingFundId: string | null,
): Promise<void> {
  if (!state) return;
  const { methods, history } = state;
  const plan = planAutopay(AS_OF, methods, charges, history, { onTheirWay });
  const runs = plan.runs.filter((r) => !AUTOPAY_MEMBER || r.member === AUTOPAY_MEMBER);
  const notices = plan.notices.filter((n) => !AUTOPAY_MEMBER || n.member === AUTOPAY_MEMBER);
  const methodById = new Map(methods.map((m) => [m.id, m]));
  const funding = new Map<string, CardFunding>();

  // Notices first: a changed amount moves its run, so what runs below is only what the plan allows today.
  for (const n of notices) {
    const m = methodById.get(n.method)!;
    const q = n.kind === "ten_day" || n.kind === "three_day" ? await priceRun(org, m, charges, n, operatingFundId, funding) : null;
    if (!AUTOPAY || DRY_RUN) {
      console.log(`   autopay: would send ${n.kind} notice · member ${n.member} · ${money(n.amountCents / 100)} for ${n.runOn}${AUTOPAY ? "" : " (pass --autopay to run)"}`);
      continue;
    }
    if (await sendAutopayNotice(org, n, members.get(n.member), m, q)) await stampNotice(n);
  }
  if (!runs.length) {
    console.log(`   autopay: nothing to charge today (${methods.length} method(s), ${notices.length} notice(s))`);
    return;
  }

  for (const run of runs) {
    const m = methodById.get(run.method)!;
    const who = members.get(run.member);
    const label = who ? `${who.first_name ?? ""} ${who.last_name ?? ""}`.trim() || run.member : run.member;
    const line = `${label} · ${run.charges.length} charge(s) · ${money(run.total)} via ${m.id}${run.retryOf ? ` (retry of ${run.retryOf})` : ""}`;

    if (!AUTOPAY || DRY_RUN) {
      console.log(`   autopay: would charge ${line}${AUTOPAY ? "" : " (pass --autopay to run)"}`);
      continue;
    }
    if (org.is_demo) {
      console.log(`   autopay: [demo] skipped ${line}`);
      continue;
    }
    if (!org.stripe_connect_account_id || !org.connect_charges_enabled) {
      console.warn(`   autopay: org has no active connected account; skipped ${line}`);
      continue;
    }
    if (!m.stripe_customer_id || !m.stripe_payment_method_id) {
      console.warn(`   autopay: method ${m.id} has no Stripe customer/payment method; skipped ${line}`);
      continue;
    }

    const { stripe, mode } = stripeFor(org);
    if (!stripe) {
      console.warn(`   autopay: no ${mode}-mode Stripe key set; skipped ${line}`);
      continue;
    }
    // Priced through the quote with the saved method's type (spec §1.1): the fee is the owner's, the total is what Stripe is asked for.
    const q = await priceRun(org, m, charges, run, operatingFundId, funding);
    if (!q) {
      console.warn(`   autopay: could not price ${line}; skipped`);
      continue;
    }
    counts.autopayAttempted++;
    try {
      // Direct charge on the connected account: the customer and the saved
      // method live there (see payment_methods.stripe_customer_id). Stripe bills
      // the connected account, so the platform keeps only what is left of the
      // owner's fee after Stripe's cost (spec §1.4).
      const pi = await stripe.paymentIntents.create(
        {
          amount: q.totalCents,
          currency: "usd",
          customer: m.stripe_customer_id,
          payment_method: m.stripe_payment_method_id,
          off_session: true,
          confirm: true,
          application_fee_amount: directChargeApplicationFeeCents(q) || undefined,
          description: `Autopay ${run.runOn} — ${org.name ?? org.slug}`,
          receipt_email: who?.email || undefined,
          metadata: {
            app: "hoaconnect", // Hue's shared Stripe account — see core/shared/billing/stripe-app.ts
            organization_id: org.id,
            member_id: run.member,
            charge_ids: run.charges.join(","),
            payment_method_row: m.id,
            autopay: "true",
            autopay_date: run.runOn,
            ...(run.retryOf ? { autopay_retry_of: run.retryOf } : {}),
            autopay_subtotal_cents: String(run.totalCents),
            ...(m.autopay_authorized_at ? { autopay_authorized_at: String(m.autopay_authorized_at) } : {}),
            connect_account_id: org.stripe_connect_account_id,
            subtotal_cents: String(q.subtotalCents),
            convenience_fee_cents: String(q.feeCents),
            absorbed_fee_cents: String(q.absorbedFeeCents),
            fee_payer: feeSettingsOf(org).payer,
            fee_reason: q.feeReason,
            quote_version: QUOTE_VERSION,
          },
        },
        {
          stripeAccount: org.stripe_connect_account_id,
          idempotencyKey: run.retryOf ? `autopay:${org.id}:${run.member}:${run.retryOf}:retry` : `autopay:${org.id}:${run.member}:${run.runOn}`,
        },
      );
      if (pi.status === "succeeded" || pi.status === "processing") {
        counts.autopaySucceeded++;
        counts.autopayAmount += run.total;
        console.log(`   autopay: ${pi.status} ${pi.id} · ${line}`);
      } else {
        console.warn(`   autopay: ${pi.status} ${pi.id} · ${line}`);
      }
    } catch (e) {
      const err = e as Stripe.errors.StripeError;
      console.warn(`   autopay: FAILED ${line}: ${err.code ?? err.type ?? ""} ${err.message}`);
    }
  }
}

// ── 4. Reminders ────────────────────────────────────────────────────────────

type Stage = "due_soon" | "due" | "past_grace";
const STAGE_ORDER: Stage[] = ["due_soon", "due", "past_grace"];

function stageFor(c: ChargeRow, grace: number): Stage | null {
  if (!c.due_date) return null;
  const due = c.due_date.slice(0, 10);
  if (addDays(due, grace) < AS_OF) return "past_grace";
  if (due <= AS_OF) return "due";
  if (addDays(due, -7) <= AS_OF) return "due_soon";
  return null;
}

async function sendViaSendgrid(msg: {
  to: string;
  toName?: string;
  from: { email: string; name: string };
  replyTo?: { email: string };
  subject: string;
  html: string;
  text: string;
  orgId: string;
  /** A test community's mail is validated by SendGrid and delivered to no one. */
  sandbox?: boolean;
}): Promise<void> {
  const res = await fetch("https://api.sendgrid.com/v3/mail/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${SENDGRID_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      personalizations: [{ to: [{ email: msg.to, ...(msg.toName ? { name: msg.toName } : {}) }] }],
      from: msg.from,
      subject: msg.subject,
      content: [
        { type: "text/plain", value: msg.text },
        { type: "text/html", value: msg.html },
      ],
      categories: ["HOA Connect", "billing-reminder", `org:${msg.orgId}`],
      custom_args: { org_id: msg.orgId },
      ...(msg.sandbox ? { mail_settings: { sandbox_mode: { enable: true } } } : {}),
      ...(msg.replyTo ? { reply_to: msg.replyTo } : {}),
    }),
  });
  if (!res.ok) throw new Error(`SendGrid ${res.status}: ${await res.text()}`);
}

async function pushToUser(userId: string, payload: Record<string, unknown>): Promise<number> {
  if (!PUSH_ENABLED) return 0;
  const subs = await items("push_subscriptions", { filter: { user: { _eq: userId } }, fields: ["id", "endpoint", "p256dh", "auth"] });
  let sent = 0;
  for (const sub of subs) {
    try {
      await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh ?? "", auth: sub.auth ?? "" } }, JSON.stringify(payload));
      sent++;
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) await directus.request(deleteItem("push_subscriptions" as any, sub.id)).catch(() => {});
    }
  }
  return sent;
}

const SUBJECTS: Record<Stage, (org: string) => string> = {
  due_soon: (org) => `Your ${org} dues are due in a week`,
  due: (org) => `Your ${org} dues are due`,
  past_grace: (org) => `Past due: your ${org} balance`,
};

/**
 * `withoutAccountOnly`: the reminder engine owns this community's dues
 * reminders (its dues rule is on), and it reaches people through their app
 * account. A member with no account is still the worker's to remind, by email,
 * or nobody would.
 */
async function sendReminders(
  org: OrgRow,
  charges: ChargeRow[],
  members: Map<string, MemberRow>,
  counts: RunCounts,
  opts: { withoutAccountOnly?: boolean } = {}
): Promise<void> {
  const grace = Math.max(0, Math.floor(org.payment_grace_period_days ?? LATE_FEE_DEFAULTS.graceDays));
  const isOpen = (c: ChargeRow) => ["active", "partially_paid", "overdue"].includes(c.status ?? "") && Number(c.amount_remaining ?? 0) > 0;

  // Latest applicable stage per charge, sent at most once. Earlier stages the
  // charge skipped (a charge generated already overdue) are marked with it, so
  // a member never gets three emails about one bill on the same morning.
  const byMember = new Map<string, { charge: ChargeRow; stage: Stage }[]>();
  for (const c of charges) {
    if (!isOpen(c) || c.id.startsWith("dry:")) continue;
    if (opts.withoutAccountOnly && members.get(c.member)?.user) continue;
    const stage = stageFor(c, grace);
    if (!stage) continue;
    const sent = (c.metadata && typeof c.metadata === "object" && c.metadata.reminders) || {};
    if (sent[stage]) continue;
    const list = byMember.get(c.member) ?? [];
    list.push({ charge: c, stage });
    byMember.set(c.member, list);
  }
  if (!byMember.size) return;

  const users = new Map<string, any>();
  const userIds = [...new Set([...byMember.keys()].map((m) => members.get(m)?.user).filter(Boolean))] as string[];
  if (userIds.length) {
    const rows = (await directus.request(
      readUsers({ filter: { id: { _in: userIds } } as any, fields: ["id", "email", "first_name", "notification_preferences"] as any, limit: -1 }),
    )) as any[];
    for (const u of rows) users.set(u.id, u);
  }

  const settings = org.settings && typeof org.settings === "object" ? org.settings : null;
  const orgForEmail = { ...org, settings };
  const branding = resolveEmailBranding(orgForEmail as any, null, { appUrl: APP_URL });
  // One sender rule for every path (core/server/utils/sendgrid.ts): the org's
  // name, its address only once the domain is verified, its reply-to.
  const sender = resolveSender(orgForEmail, "transactional");
  const from = { email: sender.fromAddress || FROM_EMAIL, name: sender.fromName || FROM_NAME };
  const orgName = org.name || org.slug;
  const payUrl = APP_URL ? `${APP_URL}/${org.slug}/payments` : "";

  for (const [memberId, list] of byMember) {
    const member = members.get(memberId);
    const user = member?.user ? users.get(member.user) : null;
    const email = user?.email || member?.email || null;
    // The most urgent stage in the batch names the message.
    const stage = list.map((l) => l.stage).sort((a, b) => STAGE_ORDER.indexOf(b) - STAGE_ORDER.indexOf(a))[0]!;
    const total = list.reduce((s, l) => s + Number(l.charge.amount_remaining ?? 0), 0);
    const subject = SUBJECTS[stage](orgName);
    const who = `${member?.first_name ?? ""} ${member?.last_name ?? ""}`.trim() || memberId;

    if (org.is_demo && !DEMO_ALLOW_EMAIL) {
      console.log(`   [demo] suppressed reminder → ${who} · ${stage} · ${money(total)}`);
      continue;
    }
    const emailAllowed = essentialEmailAllowed(member);
    if (!emailAllowed) {
      // Essential mail still skips a dead address; the bell and push below
      // still fire, so the member is reminded in the app.
      console.log(`   skipped email → ${who}: address bounced`);
    }
    if (DRY_RUN) {
      console.log(`   would remind ${who} (${email ?? "no email"}) · ${stage} · ${list.length} charge(s) · ${money(total)}`);
      counts.reminders++;
      continue;
    }

    const rowsHtml = list
      .map(
        (l) =>
          `<tr><td style="padding:6px 0">${esc(l.charge.title ?? "Charge")}</td><td style="padding:6px 12px;color:#6b7280">due ${esc(fmtDate(l.charge.due_date))}</td><td style="padding:6px 0;text-align:right;font-weight:600">${money(Number(l.charge.amount_remaining ?? 0))}</td></tr>`,
      )
      .join("");
    const lead =
      stage === "past_grace"
        ? "Your account has a past-due balance. Paying now avoids further late fees."
        : stage === "due"
          ? "Your dues are due today."
          : "A friendly heads-up: your dues are due in a week.";
    const content = `<p style="margin:0 0 12px">${lead}</p><table style="width:100%;border-collapse:collapse;margin:0 0 12px">${rowsHtml}<tr><td colspan="2" style="padding:10px 0 0;border-top:1px solid #e5e7eb;font-weight:600">Total due</td><td style="padding:10px 0 0;border-top:1px solid #e5e7eb;text-align:right;font-weight:700">${money(total)}</td></tr></table>${
      payUrl
        ? `<p style="margin:24px 0 4px"><a href="${esc(payUrl)}" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:12px 24px;border-radius:9999px;font-weight:600;font-size:15px">Pay now</a></p>`
        : ""
    }`;
    const base = { organization: orgForEmail as any, subject, content, emailType: "notice", recipientFirstName: member?.first_name || undefined, directusUrl: DIRECTUS_URL } as any;

    let delivered = false;
    // The app's master switch (`_email`), not Directus's `email_notifications` (Session H).
    if (email && SENDGRID_API_KEY && emailMasterOn(user?.notification_preferences) && emailAllowed) {
      try {
        await sendViaSendgrid({
          to: email,
          toName: member?.first_name || undefined,
          from,
          replyTo: sender.replyTo ? { email: sender.replyTo.email } : undefined,
          subject,
          html: buildEmailHtml({ ...base, appUrl: APP_URL, headerText: branding.headerText, footerImage: branding.footerImage, homepageUrl: branding.homepageUrl }),
          text: buildEmailText(base),
          orgId: org.id,
          sandbox: MODE_FIELDS_ON && org.payments_test_mode === true,
        });
        delivered = true;
        console.log(`   emailed ${who} <${email}> · ${stage} · ${money(total)}`);
      } catch (e) {
        console.warn(`   email FAILED → ${who}: ${(e as Error).message}`);
      }
    }
    if (user?.id && bellAllowed(user.notification_preferences, "payment")) {
      const n = await pushToUser(user.id, {
        title: subject.slice(0, 80),
        body: `${money(total)} across ${list.length} charge${list.length === 1 ? "" : "s"}.`,
        url: payUrl || `/${org.slug}/payments`,
        tag: `billing:${org.id}:${memberId}`,
        org: { id: org.id, slug: org.slug, name: org.name },
      });
      if (n > 0) {
        delivered = true;
        console.log(`   pushed ${who} (${n} device${n === 1 ? "" : "s"})`);
      }
    }
    if (!delivered) {
      console.log(`   no channel for ${who} (${email ?? "no email"}) — reminder not sent`);
      continue;
    }

    counts.reminders++;
    const stamp = new Date().toISOString();
    for (const l of list) {
      // Merged into a fresh read: a payment settled since this run read the
      // charge stamped metadata.allocated_cents (core/shared/funds/settle.ts),
      // which the run's snapshot would put back stale.
      const fresh = DRY_RUN ? null : (await items("payment_requests", { filter: { id: { _eq: l.charge.id } }, fields: ["id", "metadata"] }))[0];
      const prev = metadataOf(fresh ? fresh.metadata : l.charge.metadata) as Record<string, any>;
      const reminders = { ...(prev.reminders ?? {}) };
      for (const s of STAGE_ORDER) {
        if (STAGE_ORDER.indexOf(s) <= STAGE_ORDER.indexOf(l.stage) && !reminders[s]) reminders[s] = s === l.stage ? stamp : "skipped";
      }
      await patch("payment_requests", l.charge.id, { reminder_sent: true, reminder_sent_at: stamp, metadata: { ...prev, reminders } });
    }
  }
}

// ── Per-org run ─────────────────────────────────────────────────────────────

/**
 * Does QuickBooks lead this community (docs/spec-quickbooks.md §4)? Its link is
 * not frozen and its mode is `quickbooks_leads`. Before the schema the
 * collection answers 403 and that means no link, never a failed run. The same
 * test as core/server/utils/quickbooks.ts `accountingLead`, which needs Nuxt.
 */
async function quickbooksLeads(orgId: string): Promise<boolean> {
  try {
    const rows = await items("quickbooks_links", {
      filter: { organization: { _eq: orgId }, mode: { _eq: "quickbooks_leads" }, status: { _neq: "frozen" } },
      fields: ["id"],
      limit: 1,
    });
    return rows.length > 0;
  } catch (e: any) {
    if (e?.errors?.[0]?.extensions?.code === "FORBIDDEN" || e?.response?.status === 403) return false;
    throw e;
  }
}

async function runOrg(org: OrgRow): Promise<RunCounts> {
  const counts: RunCounts = { charges: 0, chargesAmount: 0, lateFees: 0, lateFeesAmount: 0, autopayAttempted: 0, autopaySucceeded: 0, autopayAmount: 0, reminders: 0 };
  console.log(`\n🏘  ${org.name ?? org.slug} (${org.slug})${org.is_demo ? " [demo]" : ""}`);

  const [schedules, funds, memberRows, linkRows, chargeRows, qbLeads] = await Promise.all([
    items("payment_schedules", {
      filter: { organization: { _eq: org.id } },
      fields: ["id", "title", "amount", "frequency", "cadence", "amount_source", "audience", "generate_days_ahead", "start_date", "end_date", "last_generated_period", "status", "member", "total_payments_generated", "fund"],
    }),
    items("finance_funds", { filter: { organization: { _eq: org.id } }, fields: ["id", "organization", "kind", "status", "date_created"] }),
    items("hoa_members", { filter: { organization: { _eq: org.id }, status: { _eq: "active" } }, fields: ["id", "first_name", "last_name", "email", "user", "email_bounced"] }),
    items("hoa_member_units", {
      // Status is filtered here, not in the query: `_neq` never matches a NULL.
      filter: { unit_id: { organization: { _eq: org.id } } },
      fields: ["member_id", "unit_id", "start_date", "end_date", "ownership_percentage", "is_primary_unit", "member_type", "status"],
    }),
    items("payment_requests", {
      filter: { organization: { _eq: org.id } },
      fields: ["id", "member", "unit", "request_type", "status", "amount", "amount_paid", "amount_remaining", "due_date", "source", "source_id", "period_start", "title", "metadata", "reminder_sent", "fund", "date_created", "paid_at"],
    }),
    quickbooksLeads(org.id),
  ]);

  const members = new Map<string, MemberRow>(memberRows.map((m) => [m.id, { ...m, user: id(m.user) }]));
  const links: BillableLink[] = linkRows
    .filter((l) => l.status !== "archived")
    .map((l) => ({
      member: id(l.member_id)!,
      unit: id(l.unit_id)!,
      start_date: l.start_date,
      end_date: l.end_date,
      ownership_percentage: l.ownership_percentage == null ? null : Number(l.ownership_percentage),
      is_primary_unit: l.is_primary_unit,
      member_type: l.member_type,
      unit_rate: 1,
    }))
    .filter((l) => l.member && l.unit && members.has(l.member));
  const charges: ChargeRow[] = chargeRows.filter((c) => c.status !== "canceled").map((c) => ({ ...c, member: id(c.member)!, unit: id(c.unit), amount: c.amount == null ? null : Number(c.amount), amount_remaining: c.amount_remaining == null ? null : Number(c.amount_remaining) }));
  console.log(`   schedules=${schedules.filter((s) => s.status === "active").length}/${schedules.length} members=${members.size} links=${links.length} charges=${charges.length}`);

  // QuickBooks leads: its invoices are the charges and its fees are the fees (Q6).
  // Nothing is generated (a schedule saved meanwhile bills nobody), no held
  // credit is applied (an unapplied QuickBooks payment is applied in QuickBooks,
  // and the mirror books it when it is: applying it here too would count it
  // twice), and no late fee is added. No charge is autopaid and no dues
  // reminder or late-fee notice goes out, for a mirrored charge (QuickBooks
  // invoices and reminds) or one the app made before connecting (it stays as it
  // was; no new money or notice moves through it): Decided 12.
  if (qbLeads) {
    console.log("   QuickBooks leads this community: no charges generated, no credit applied, no late fees, no autopay, no reminders");
    return counts;
  }
  const generated = await generate(org, schedules, funds, links, charges, counts);
  charges.push(...generated);
  await applyHeldCredit(org, funds, charges);
  // Bank payments still clearing (`pending`, spec-payments-exact §3): their charges get no late fee and no autopay.
  const onTheirWay = chargesOnTheirWay(
    await items("payment_transactions", { filter: { organization: { _eq: org.id }, status: { _eq: "pending" } }, fields: [...PENDING_TX_FIELDS], limit: -1 }),
  );
  // A charge waiting on an autopay notice is due but not late (spec §4): it joins the clearing set for late fees and the overdue flip.
  const autopayState = await loadAutopay(org, charges.filter((c) => c.source !== "quickbooks"));
  const heldByNotice = autopayHeld(autopayState, charges.filter((c) => c.source !== "quickbooks"), onTheirWay);
  const fees = await applyLateFees(org, funds, charges, counts, new Set([...onTheirWay, ...heldByNotice]));
  charges.push(...fees);
  await runAutopay(org, charges.filter((c) => c.source !== "quickbooks"), members, counts, onTheirWay, autopayState, lateFeeFundFor(funds));
  // Once a board turns on the reminder engine's dues rule (Phase 5a,
  // core/shared/reminders/), it sends this community's dues reminders to
  // everyone with an app account — hourly, on the community's clock — and
  // stamps `metadata.reminders` the same way, so neither repeats a stage the
  // other sent. Members without an account stay here: the engine can't reach them.
  const engineOwnsDues = resolveReminderSettings(org.settings?.reminders).rules.dues.enabled;
  if (engineOwnsDues) console.log("   reminders: members with an account → the reminder engine; without → here");
  await sendReminders(org, charges, members, counts, { withoutAccountOnly: engineOwnsDues });

  const entry = buildBillingRunEntry({
    organizationId: org.id,
    organizationName: org.name,
    asOf: AS_OF,
    counts,
    dryRun: DRY_RUN,
    occurredAt: new Date().toISOString(),
  });
  if (entry) {
    // Written directly: core/server/utils/audit-log.ts needs Nuxt auto-imports.
    // Retrieval indexing is left to `backfill:ledger-embeddings`, as that file says.
    await directus.request(createItem("org_audit_log" as any, entry as any));
    console.log(`   ledger: ${entry.summary}`);
  }
  console.log(`   charges=${counts.charges} lateFees=${counts.lateFees} autopay=${counts.autopaySucceeded}/${counts.autopayAttempted} reminders=${counts.reminders}`);
  return counts;
}

async function main() {
  console.log(`💵 Billing worker — ${DRY_RUN ? "DRY RUN" : "live"} · as of ${AS_OF} (${TZ}) · stripe ${STRIPE_LIVE ? "LIVE" : "test"} by default (a test community stays test) · autopay ${AUTOPAY && !DRY_RUN ? (AUTOPAY_MEMBER ? `member ${AUTOPAY_MEMBER}` : "ON") : "off"}`);

  const filter: Record<string, any> = ONLY_ORG
    ? /^[0-9a-f-]{36}$/i.test(ONLY_ORG)
      ? { id: { _eq: ONLY_ORG } }
      : { slug: { _eq: ONLY_ORG } }
    : { status: { _eq: "active" } };
  const orgs: OrgRow[] = await items("hoa_organizations", {
    filter,
    fields: [
      "id", "name", "slug", "is_demo", { settings: ["*"] },
      "late_fee_enabled", "late_fee_amount", "late_fee_kind", "late_fee_repeat", "late_fee_cap", "payment_grace_period_days",
      "stripe_connect_account_id", "connect_charges_enabled", "allocation_order", "modules",
      "state",
      ...(MODE_FIELDS_ON ? ["payments_test_mode", "convenience_fee_payer", "convenience_fee_bank_cents", "convenience_fee_card_bps"] : []),
    ],
  });
  if (!orgs.length) {
    console.error(`❌ No organization matched${ONLY_ORG ? ` "${ONLY_ORG}"` : ""}`);
    process.exit(1);
  }

  // A Records org keeps no dues, late fees or autopay (docs/spec-finance-levels.md §4).
  const billable = orgsToBill(orgs);
  if (billable.length < orgs.length) console.log(`   skipping ${orgs.length - billable.length} org(s) with payments off (Records level or toggle)`);

  const totals: RunCounts = { charges: 0, chargesAmount: 0, lateFees: 0, lateFeesAmount: 0, autopayAttempted: 0, autopaySucceeded: 0, autopayAmount: 0, reminders: 0 };
  for (const org of billable) {
    try {
      const c = await runOrg(org);
      for (const k of Object.keys(totals) as (keyof RunCounts)[]) totals[k] += c[k];
    } catch (e) {
      console.error(`   ❌ ${org.slug}: ${(e as Error).message}`);
    }
  }
  console.log(`\n✅ Done${DRY_RUN ? " (dry run — nothing written)" : ""}. orgs=${billable.length} charges=${totals.charges} (${money(totals.chargesAmount)}) lateFees=${totals.lateFees} autopay=${totals.autopaySucceeded}/${totals.autopayAttempted} reminders=${totals.reminders}`);
}

// Records the run in ops_job_heartbeats (the console's health page); dry runs aren't.
runWithHeartbeat("billing-worker", DRY_RUN, main).catch((err) => {
  console.error("❌ Billing worker failed:", err);
  process.exit(1);
});
