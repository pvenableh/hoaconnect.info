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
 *   2b. interest  with interest on (docs/spec-payments-desk.md §19.3): each
 *                 late dues or assessment charge gets an `interest` line per
 *                 whole month not yet posted, keyed `interest:<charge>:<YYYY-MM>`
 *                 (its `dedupe_key`). Steps 2 and 2b are one plan
 *                 (collection-rules.ts `planFeesAndInterest`), the one the
 *                 collections desk's "will post" list shows the day before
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
 *      SENDGRID_API_KEY, FROM_EMAIL, FROM_NAME, APP_URL, BILLING_TZ (default
 *      America/New_York), NUXT_PUBLIC_VAPID_PUBLIC_KEY, NUXT_VAPID_PRIVATE_KEY,
 *      NUXT_VAPID_SUBJECT, DEMO_ALLOW_EMAIL.
 */

import { paymentOptionsOn } from "../core/server/utils/payment-options";
import * as sdk from "@directus/sdk";
import { postLedger } from "../core/server/utils/ledger-writer";
import { createDirectus, rest, staticToken, readItems, createItem, createItems, createNotification, updateItem, updateUser, readUsers, deleteItem } from "@directus/sdk";
import Stripe from "stripe";
import webpush from "web-push";
// Reused app modules — imported by RELATIVE path (the `#core` alias is Nuxt-only).
import {
  existingScheduleKeys,
  splitsByOwner,
  type UnitFacts,
  installmentLabel,
  periodLabel,
  periodsFor,
  type ScheduleChargeRow,
  planAutopay,
  type AutopayHistory,
  type AutopayAttempt,
  type AutopayNotice,
  type AutopayNoticeRecord,
  type BillableLink,
  type ChargeLike,
  type ChargeDraft,
  type LateFeeDraft,
} from "../core/shared/billing/engine";
import { attemptsFromIntents, autopayQuote, noticesFromCharges } from "../core/shared/billing/autopay";
import { feeSettingsOf } from "../core/shared/billing/fee-settings";
import { LATE_FEE_DEFAULTS, lateFeePolicyOf } from "../core/shared/billing/late-fee-defaults";
import { COLLECTION_RULE_FIELDS, interestAllocationsOf, interestRow, planFeesAndInterest } from "../core/shared/billing/collection-rules";
import type { InterestAllocation } from "../core/shared/billing/interest";
import type { CardFunding, Quote } from "../core/shared/billing/quote";
import { featureOn, orgsToBill } from "../core/shared/finance/levels";
import { modeOfOrg, secretKeyEnvFor, type StripeMode } from "../core/shared/billing/stripe-mode";
import { lateFeeFundFor } from "../core/shared/billing/schedule-fund";
import { billableLinksOf, scheduleDrafts, pausedWatermark, unitFactsOf } from "../core/shared/billing/dues-plan";
import { DESK_SCHEDULE_FIELDS, INSTALLMENT_SCHEDULE_FIELDS } from "../core/shared/billing/desk-fields";
import { duesDedupeKey } from "../core/shared/billing/pay-ahead";
import { chargesOnTheirWay, PENDING_TX_FIELDS } from "../core/shared/billing/pending-payments";
import { heldHomes, isHeldCharge } from "../core/shared/money/paid-ahead";
import {
  asApplyOrder,
  chargeUpdates,
  heldCreditByTransaction,
  planCreditApplications,
  creditChargeOf,
} from "../core/shared/funds/allocate";
import { creditApplicationRows, fundsDedupeKeysOn, isRecordNotUnique } from "../core/shared/funds/dedupe";
import { metadataOf, stampAfterDelta } from "../core/shared/funds/settle";
import { buildBillingRunEntry } from "../core/shared/ledger/entries";
import { bellAllowed, emailMasterOn } from "../core/shared/notifications/preferences";
import { TEST_MODE_NOTICE } from "../core/shared/billing/stripe-mode";
import { resolveEmailBranding } from "../core/server/utils/email-branding";
import { buildEmailHtml, buildEmailText } from "../core/server/utils/email-templates-mjml";
import { isOutboundAllowed, outboundAllowList, resolveSender } from "../core/server/utils/sendgrid";
import { essentialEmailAllowed } from "../core/shared/email/email-class";
import { resolveReminderSettings } from "../core/shared/reminders/settings";
import { runWithHeartbeat } from "./lib/job-heartbeat";
import { autopayNoticeAsksToPay, describePayLink, reminderButton, workerPayLinks, type WorkerPayLinks } from "./lib/pay-cta";
import { payLinkKeys } from "../core/shared/billing/pay-link-token";
import { methodLabel, noticeCopy, runAutopayPass, type AutopayMethod } from "./lib/autopay-pass";
import { runPlanPass, type PlanPassResult } from "./lib/plan-pass";
import { planRowOf, PLAN_FIELDS } from "../core/shared/billing/payment-plan-run";
import {
  blockedNoticeMessage,
  noticeWaitedTooLong,
  ownerChannels,
  runPostedNotices,
  yearEndNotice,
  yearEndRecipients,
  yearEndYear,
  type OwnerNotice,
} from "./lib/owner-notices";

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
const HOA_ADMIN_ROLE = process.env.NUXT_PUBLIC_DIRECTUS_ROLE_HOA_ADMIN || "38494e81-9b49-4c64-a197-fcb8097cd433";
const STRIPE_LIVE = (process.env.BILLING_STRIPE_MODE || "").toLowerCase() === "live";
const SENDGRID_API_KEY = process.env.SENDGRID_API_KEY;
const FROM_EMAIL = process.env.FROM_EMAIL || "noreply@hoaconnect.info";
const FROM_NAME = process.env.FROM_NAME || "HOA Connect";
const APP_URL = process.env.APP_URL || "";
// Unset means pay links are off and every button opens /payments (spec-pay-link §2.2).
const PAY_LINK_KEYS = payLinkKeys(process.env.PAY_LINK_SECRET, process.env.PAY_LINK_SECRET_PREVIOUS);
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

/**
 * PB.9a's `bill_monthly`, named in the schedule read only once it exists: a
 * REST read naming a missing field is refused whole. Asked once per run.
 */
let installmentFields: Promise<string[]> | null = null;
function installmentFieldsNow(): Promise<string[]> {
  installmentFields ??= directus
    .request(sdk.readField("payment_schedules", INSTALLMENT_SCHEDULE_FIELDS[0]))
    .then(() => [...INSTALLMENT_SCHEDULE_FIELDS], () => []);
  return installmentFields;
}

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
  late_fee_kind?: "flat" | "percent" | "greater_of" | null;
  late_fee_percent?: number | null;
  late_fee_repeat?: "once" | "monthly" | null;
  late_fee_cap?: number | null;
  payment_grace_period_days?: number | null;
  interest_enabled?: boolean | null;
  interest_rate?: number | null;
  interest_rate_history?: unknown;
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
  interest: number;
  interestAmount: number;
  autopayAttempted: number;
  autopaySucceeded: number;
  autopayAmount: number;
  reminders: number;
}

// ── 1. Generate ─────────────────────────────────────────────────────────────

function existingKeysFor(charges: ChargeRow[], schedulesById: Map<string, any>): Set<string> {
  return existingScheduleKeys(charges as ScheduleChargeRow[], (sid) => splitsByOwner(schedulesById.get(sid) ?? {}));
}

interface LeftOut {
  reason: "no_rate" | "no_weight" | "no_owner";
  unitIds: string[];
  periodKey: string;
  /** The whole period was refused, not only the named units. */
  refused: boolean;
}

/**
 * A unit a dues schedule could not bill: logged every run, and told to the
 * treasurer (admins when the seat is empty) once per schedule per period,
 * remembered in `payment_schedules.metadata.split_told`
 * (docs/spec-payments-desk.md §3.3).
 */
async function tellSplitProblems(org: OrgRow, schedule: any, units: UnitFacts[], left: LeftOut[]): Promise<void> {
  if (!left.length) return;
  const labels = new Map(units.map((u) => [u.unitId, u.label]));
  const told: Record<string, boolean> = { ...(metadataOf(schedule.metadata).split_told as Record<string, boolean> | undefined) };
  const periods = periodsFor({ ...schedule, amount: Number(schedule.amount) }, AS_OF);
  for (const l of left) {
    const period = periods.find((p) => p.key === l.periodKey);
    const what = period ? (period.installment ? installmentLabel(period.start, period.installment) : periodLabel(period.start, period.end)) : l.periodKey;
    const names = l.unitIds.map((u) => `Unit ${labels.get(u) || u}`).join(", ");
    const why = l.reason === "no_rate" ? "no dues rate" : "no percentage interest";
    const message = l.refused
      ? `${what} "${schedule.title}" was not billed: ${names} ${l.unitIds.length === 1 ? "has" : "have"} ${why}.`
      : `${what} "${schedule.title}" skipped ${names}: ${l.unitIds.length === 1 ? "it has" : "they have"} ${why}.`;
    console.log(`   ${message}`);
    if (told[l.periodKey]) continue;
    await tellTreasurer(org, "Dues left out", message);
    told[l.periodKey] = true;
    await patch("payment_schedules", schedule.id, { metadata: { ...metadataOf(schedule.metadata), split_told: told } });
  }
}

/** A bell, push and email to the treasurer, or to the admins when the seat is empty. */
async function tellTreasurer(org: OrgRow, subject: string, message: string): Promise<void> {
  let ids = await treasurerUserIds(org.id);
  if (!ids.length) ids = await adminUserIds(org.id);
  if (!ids.length) return console.log("   no treasurer or admin to tell");
  await tellStaff(org, ids, subject, message);
}

async function adminUserIds(orgId: string): Promise<string[]> {
  const admins = await items("hoa_members", { filter: { organization: { _eq: orgId }, status: { _eq: "active" }, role: { _eq: HOA_ADMIN_ROLE } }, fields: ["user"] });
  return [...new Set(admins.map((m) => id(m.user)).filter((x): x is string => !!x))];
}

/** The HOA Admins and current board seats. */
async function tellBoard(org: OrgRow, subject: string, message: string): Promise<void> {
  const seats = await items("hoa_board_members", {
    filter: {
      _and: [
        { hoa_member: { organization: { _eq: org.id }, status: { _eq: "active" } } },
        { status: { _eq: "published" } },
        { _or: [{ term_start: { _lte: AS_OF } }, { term_start: { _null: true } }] },
        { _or: [{ term_end: { _gte: AS_OF } }, { term_end: { _null: true } }] },
      ],
    },
    fields: [{ hoa_member: ["user"] }],
  });
  const ids = [...new Set([...seats.map((s) => id(s.hoa_member?.user)), ...(await adminUserIds(org.id))].filter((x): x is string => !!x))];
  if (!ids.length) return console.log("   no board or admin to tell");
  await tellStaff(org, ids, subject, message);
}

/** A bell, push and email to these staff. */
async function tellStaff(org: OrgRow, ids: string[], subject: string, message: string): Promise<void> {
  if (DRY_RUN) return console.log(`   would tell ${ids.length} staff: ${message}`);
  const users = (await directus.request(readUsers({ filter: { id: { _in: ids } }, fields: ["id", "email", "notification_preferences", "email_notifications"] as never }))) as any[];
  for (const u of users) {
    try {
      if (bellAllowed(u.notification_preferences, "payment")) {
        // Directus emails every new notification row to a user still set to it; the app's switch is `_email`.
        if (u.email_notifications) await directus.request(updateUser(u.id, { email_notifications: false } as never));
        await directus.request(createNotification({ recipient: u.id, subject, message }));
        await pushToUser(u.id, { title: subject, body: message });
      }
      if (u.email && SENDGRID_API_KEY && emailMasterOn(u.notification_preferences)) {
        const branding = resolveEmailBranding(org as any, null, { appUrl: APP_URL });
        const sender = resolveSender(org as any, "transactional");
        const base = { organization: org as any, subject, content: `<p style="margin:0">${esc(message)}</p>`, emailType: "notice", directusUrl: DIRECTUS_URL } as any;
        await sendViaSendgrid({
          to: u.email,
          from: { email: sender.fromAddress || FROM_EMAIL, name: sender.fromName || FROM_NAME },
          replyTo: sender.replyTo ? { email: sender.replyTo.email } : undefined,
          subject,
          html: buildEmailHtml({ ...base, appUrl: APP_URL, headerText: branding.headerText, footerImage: branding.footerImage, homepageUrl: branding.homepageUrl }),
          text: buildEmailText(base),
          orgId: org.id,
          sandbox: org.payments_test_mode === true,
        });
      }
    } catch (e) {
      console.warn(`   could not tell ${u.id}: ${(e as Error).message}`);
    }
  }
}

async function generate(org: OrgRow, schedules: any[], funds: any[], units: UnitFacts[], links: BillableLink[], charges: ChargeRow[], counts: RunCounts): Promise<ChargeRow[]> {
  const schedulesById = new Map(schedules.map((s) => [s.id, s]));
  const existingKeys = existingKeysFor(charges, schedulesById);
  const inserted: ChargeRow[] = [];
  const fundsOn = featureOn(org.modules, "funds");

  for (const s of schedules) {
    if (s.status !== "active") continue;
    const left: LeftOut[] = [];
    // The dues wizard's preview makes its charges with this same call (core/shared/billing/dues-plan.ts).
    const target = scheduleDrafts({
      orgId: org.id,
      schedule: s,
      schedules,
      funds,
      units,
      links,
      asOf: AS_OF,
      existingKeys,
      fundsOn,
      onSkip: (refusal, periodKey, refused) => {
        if (refusal.reason !== "no_owner") left.push({ ...refusal, periodKey, refused });
      },
    });
    if (target.ok === false) {
      console.log(`   schedule "${s.title}" skipped: ${target.reason}`);
      // Months that fall due while it is paused are never billed later (Decided 13).
      const upTo = target.paused ? pausedWatermark(s, AS_OF) : null;
      if (upTo) await patch("payment_schedules", s.id, { last_generated_period: upTo });
      continue;
    }
    const drafts: ChargeDraft[] = target.drafts;
    await tellSplitProblems(org, s, units, left);
    if (!drafts.length) continue;

    let newest = s.last_generated_period ?? "";
    let made = 0;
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
        // A monthly installment of a quarter or a year (PB.9a): which one, of what.
        ...(d.installment ? { metadata: { installment: d.installment } } : {}),
        // The worker's key, as pay ahead writes it (spec-payments-owner §2.9.1):
        // a pay-ahead booking and this run racing on one month make one charge.
        ...(fundsDedupeKeysOn() ? { dedupe_key: duesDedupeKey(d.key) } : {}),
      };
      let created: { id: string } | null;
      try {
        created = await insert("payment_requests", row);
      } catch (e) {
        if (!isRecordNotUnique(e)) throw e;
        existingKeys.add(d.key);
        console.log(`   ${d.title} · unit ${d.unit} was made a moment ago (a pay-ahead payment) — skipped`);
        continue;
      }
      inserted.push({ ...(row as any), id: created?.id ?? `dry:${d.key}` });
      existingKeys.add(d.key);
      made++;
      counts.charges++;
      counts.chargesAmount += d.amount;
      if (d.period > newest) newest = d.period;
      console.log(`   ${DRY_RUN ? "would insert" : "inserted"} ${d.title} · unit ${d.unit} · member ${d.member} · ${money(d.amount)} due ${d.due_date}${d.prorated ? " (prorated)" : ""}`);
    }

    await patch("payment_schedules", s.id, {
      last_generated_period: newest,
      total_payments_generated: Number(s.total_payments_generated ?? 0) + made,
      last_payment_gnerated_at: new Date().toISOString(),
    });
    console.log(`   schedule "${s.title}" → last_generated_period ${newest}`);
  }
  return inserted;
}

// ── 1b. Credit ──────────────────────────────────────────────────────────────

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
async function applyHeldCredit(org: OrgRow, funds: any[], charges: ChargeRow[]): Promise<Map<string, number>> {
  const credited = new Map<string, number>();
  const operating = lateFeeFundFor(funds);
  if (!operating) return credited;
  const rows = await items("payment_allocations", {
    filter: { organization: { _eq: org.id }, payment_request: { _null: true } },
    fields: ["transaction", "member", "payment_request", "amount", "date"],
  });
  const credits = heldCreditByTransaction(rows);
  if (!credits.length) return credited;

  // A dry run plans onto the charges it would have made too, so its report shows what the credit leaves.
  const open = charges.filter((c) => OPEN.has(String(c.status)) && c.member && (DRY_RUN || !String(c.id).startsWith("dry:")));
  const byId = new Map(open.map((c) => [String(c.id), c as any]));
  const order = asApplyOrder(org.allocation_order);
  const plans = planCreditApplications(
    credits,
    open.map((c: any) => creditChargeOf(c)),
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
          createItems("payment_allocations" as any, creditApplicationRows(plan, { orgId: org.id, date: today, heldCentsBefore: held, dedupe }) as any),
        );
      } catch (e) {
        if (!isRecordNotUnique(e)) throw e;
        // An overlapping run applied this credit (payment_allocations.application_key, 4.12)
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
    for (const l of plan.lines) if (l.chargeId) credited.set(l.chargeId, (credited.get(l.chargeId) ?? 0) + l.amountCents);
    const left = touched.map((c: any) => `${c.title ?? "charge"} ${money(Number(c.amount_remaining ?? 0))} left`).join(", ");
    console.log(`   ${DRY_RUN ? "would apply" : "applied"} ${money(used / 100)} credit · member ${plan.memberId} · from transaction ${plan.transactionId}${left ? ` · ${left}` : ""}`);
  }
  return credited;
}

/**
 * Homes whose new-bill notices are held (PB.A): a paid-ahead batch whose hold
 * is on, its line not posted yet. Before 4.11's schema the read answers 403,
 * which means nothing is held.
 */
async function heldPaidAhead(orgId: string): Promise<Set<string>> {
  try {
    return heldHomes(
      await items("opening_adjustments", {
        filter: { organization: { _eq: orgId }, kind: { _eq: "owner" }, status: { _eq: "proposed" } },
        fields: ["id", "kind", "status", "amount", "member", "unit", "approval.lines"],
        limit: -1,
      }),
    );
  } catch (e: any) {
    if (e?.errors?.[0]?.extensions?.code === "FORBIDDEN" || e?.response?.status === 403) return new Set();
    throw e;
  }
}

// ── 2. Late fees ────────────────────────────────────────────────────────────

async function applyLateFees(org: OrgRow, funds: any[], charges: ChargeRow[], counts: RunCounts, onTheirWay: Set<string>, allocations: InterestAllocation[], waivedInterest: ChargeRow[] = [], closedPlanLines: ChargeRow[] = []): Promise<ChargeRow[]> {
  const policy = lateFeePolicyOf(org);
  // A charge with a bank payment on its way is not late while it clears (spec-payments-exact §3).
  // Late fees and interest are one plan, the one GET /api/org/money/will-post lists the day before.
  const plan = planFeesAndInterest({ org, charges, allocations, asOf: AS_OF, onTheirWay, waivedInterest: waivedInterest as any, closedPlanLines });
  const drafts: LateFeeDraft[] = plan.lateFees;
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

  // 2b. Interest (§19.3): one line per whole month not yet posted, Operating, due today.
  const dedupe = fundsDedupeKeysOn();
  for (const d of plan.interest) {
    const row = interestRow(org.id, d, operating, AS_OF, dedupe);
    let created: { id: string } | null;
    try {
      created = await insert("payment_requests", row);
    } catch (e) {
      if (!isRecordNotUnique(e)) throw e;
      console.log(`   interest ${d.key} was posted a moment ago (a quote brought it up to the day) — skipped`);
      continue;
    }
    inserted.push({ ...(row as any), id: created?.id ?? `dry:${d.key}` });
    counts.interest++;
    counts.interestAmount += d.cents / 100;
    console.log(`   ${DRY_RUN ? "would post" : "posted"} ${money(d.cents / 100)} interest on charge ${d.parent} for ${d.from}…${d.to} (member ${d.member})`);
  }

  // Open charges past the grace period read as overdue from here on.
  const grace = Math.max(0, Math.floor(policy.grace_days ?? LATE_FEE_DEFAULTS.graceDays));
  for (const c of charges) {
    if (c.request_type === "late_fee" || c.request_type === "interest" || !c.due_date || onTheirWay.has(c.id)) continue;
    const open = (c.status === "active" || c.status === "partially_paid") && Number(c.amount_remaining ?? 0) > 0;
    if (open && addDays(c.due_date, grace) < AS_OF) {
      await patch("payment_requests", c.id, { status: "overdue" });
      c.status = "overdue";
    }
  }
  return inserted;
}

// ── 3. Autopay ──────────────────────────────────────────────────────────────

type AutopayMethodRow = AutopayMethod;

interface AutopayState {
  methods: AutopayMethodRow[];
  funding: Map<string, CardFunding>;
  history: AutopayHistory;
}


/** Every autopay PaymentIntent of the community, succeeded or not: the record of what ran. Stripe is the source; its idempotency keys cover the search lag. */
async function autopayAttempts(org: OrgRow): Promise<AutopayAttempt[]> {
  const { stripe } = stripeFor(org);
  if (!stripe || !org.stripe_connect_account_id) return [];
  const found = await stripe.paymentIntents
    .search({ query: `metadata['autopay']:'true' AND metadata['organization_id']:'${org.id}'`, limit: 100 }, { stripeAccount: org.stripe_connect_account_id })
    .autoPagingToArray({ limit: 1000 });
  return attemptsFromIntents(found as any);
}

/** A saved card's funding, which decides its fee; "unknown" prices like a credit card. */
async function fundingOf(org: OrgRow, m: AutopayMethodRow): Promise<CardFunding> {
  const { stripe } = stripeFor(org);
  if (m.type === "us_bank_account" || !stripe || !org.stripe_connect_account_id || !m.stripe_payment_method_id) return "unknown";
  try {
    const pm = await stripe.paymentMethods.retrieve(m.stripe_payment_method_id, { stripeAccount: org.stripe_connect_account_id });
    return (pm.card?.funding as CardFunding | undefined) ?? "unknown";
  } catch {
    return "unknown";
  }
}

async function loadAutopay(org: OrgRow, charges: ChargeRow[]): Promise<AutopayState | null> {
  const methods = ((await items("payment_methods", {
    filter: { organization: { _eq: org.id }, is_autopay: { _eq: true }, status: { _eq: "active" } },
    fields: ["id", "member", "is_autopay", "autopay_day", "status", "type", "last4", "brand", "stripe_customer_id", "stripe_payment_method_id", "autopay_scope", "autopay_ceiling", "autopay_authorized_at"],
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
  const funding = new Map<string, CardFunding>();
  for (const m of methods) funding.set(m.id, await fundingOf(org, m));
  return { methods, funding, history: { attempts, notices: noticesFromCharges(charges) } };
}

/** The community's price for these charges with the saved method's type (spec-payments-exact §1.1, §4). Null when it cannot be priced. */
function priceCharges(org: OrgRow, m: { id: string; type?: "card" | "us_bank_account" | null }, rows: ChargeRow[], operatingFundId: string | null, funding: Map<string, CardFunding>): Quote | null {
  return autopayQuote(rows, m.type, {
    cardFunding: funding.get(m.id),
    communityState: org.state ?? null,
    fee: feeSettingsOf(org),
    order: asApplyOrder(org.allocation_order),
    operatingFundId,
  });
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

const appUrlOf = (org: OrgRow, path: string) => (APP_URL ? `${APP_URL}/${org.slug}${path}` : "");
const isTestOrg = (org: OrgRow) => modeOfOrg(org, STRIPE_LIVE) === "test";

/** One branded email of an owner notice, with its button. Throws when SendGrid refuses it. */
async function emailNotice(
  org: OrgRow,
  msg: { to: string; toName?: string; subject: string; lines: string[]; button?: { label: string; href: string } },
): Promise<void> {
  const settings = org.settings && typeof org.settings === "object" ? org.settings : null;
  const orgForEmail = { ...org, settings };
  const branding = resolveEmailBranding(orgForEmail as any, null, { appUrl: APP_URL });
  const sender = resolveSender(orgForEmail, "transactional");
  const lines = [...(isTestOrg(org) ? [TEST_MODE_NOTICE] : []), ...msg.lines];
  const button = msg.button?.href
    ? `<p style="margin:24px 0 4px"><a href="${esc(msg.button.href)}" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:12px 24px;border-radius:9999px;font-weight:600;font-size:15px">${esc(msg.button.label)}</a></p>`
    : "";
  const content = `${lines.map((l) => `<p style="margin:0 0 12px">${esc(l)}</p>`).join("")}${button}`;
  const base = { organization: orgForEmail as any, subject: msg.subject, content, emailType: "notice", recipientFirstName: msg.toName, directusUrl: DIRECTUS_URL } as any;
  await sendViaSendgrid({
    to: msg.to,
    toName: msg.toName,
    from: { email: sender.fromAddress || FROM_EMAIL, name: sender.fromName || FROM_NAME },
    replyTo: sender.replyTo ? { email: sender.replyTo.email } : undefined,
    subject: msg.subject,
    html: buildEmailHtml({ ...base, appUrl: APP_URL, headerText: branding.headerText, footerImage: branding.footerImage, homepageUrl: branding.homepageUrl }),
    text: buildEmailText(base),
    orgId: org.id,
    sandbox: org.payments_test_mode === true,
  });
}

async function userOf(userId: string | null | undefined): Promise<any | null> {
  if (!userId) return null;
  const [u] = (await directus.request(
    readUsers({ filter: { id: { _eq: userId } } as any, fields: ["id", "email", "notification_preferences", "email_notifications"] as any, limit: 1 }),
  )) as any[];
  return u ?? null;
}

/** The bell row and push of an owner notice. True when either reached them. */
async function bellAndPush(org: OrgRow, user: any, channels: { bell: boolean; push: boolean }, notice: OwnerNotice): Promise<boolean> {
  if (!user?.id || !channels.bell) return false;
  try {
    // Directus emails every new notification row to a user still set to it; the app's switch is `_email`.
    if (user.email_notifications) await directus.request(updateUser(user.id, { email_notifications: false } as never));
    await directus.request(createNotification({ recipient: user.id, subject: notice.subject, message: notice.message }));
    if (channels.push) {
      await pushToUser(user.id, {
        title: notice.subject.slice(0, 80),
        body: notice.message.slice(0, 160),
        url: appUrlOf(org, notice.cta.path) || `/${org.slug}${notice.cta.path}`,
        tag: `billing:${org.id}:${notice.notice}`,
        org: { id: org.id, slug: org.slug, name: org.name },
      });
    }
    return true;
  } catch (e) {
    console.warn(`   bell FAILED → ${user.id}: ${(e as Error).message}`);
    return false;
  }
}

/** One owner notice (new bill, year-end): bell, push and email, each by the member's switches. */
async function sendOwnerNotice(org: OrgRow, member: MemberRow | undefined, notice: OwnerNotice): Promise<boolean> {
  if (!member) return false;
  if (org.is_demo && !DEMO_ALLOW_EMAIL) {
    console.log(`   [demo] suppressed ${notice.notice} → member ${member.id}`);
    return false;
  }
  const user = await userOf(member.user);
  const channels = ownerChannels(user?.notification_preferences, notice.notice, { bounced: !essentialEmailAllowed(member) });
  let told = await bellAndPush(org, user, channels, notice);
  const email = user?.email || member.email || null;
  if (email && SENDGRID_API_KEY && channels.email) {
    try {
      const href = notice.cta.href || appUrlOf(org, notice.cta.path);
      await emailNotice(org, { to: email, toName: member.first_name || undefined, subject: notice.subject, lines: [notice.message], button: { label: notice.cta.label, href } });
      told = true;
      console.log(`   emailed ${notice.notice} → ${email} · ${notice.subject}`);
    } catch (e) {
      console.warn(`   ${notice.notice} email FAILED → ${email}: ${(e as Error).message}`);
    }
  }
  return told;
}

/** Email one autopay notice to the owner (and the treasurer for the staff kinds). True when the owner's copy went out. */
async function sendAutopayNotice(org: OrgRow, n: AutopayNotice, member: MemberRow | undefined, m: AutopayMethodRow, q: Quote | null, history: AutopayHistory, payLinks: WorkerPayLinks): Promise<boolean> {
  const orgName = org.name || org.slug;
  const who = `${member?.first_name ?? ""} ${member?.last_name ?? ""}`.trim() || n.member;
  const last = (history.attempts ?? [])
    .filter((a) => a.member === n.member && a.status !== "failed")
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  const copy = noticeCopy(n, who, methodLabel(m), q, orgName, 3, { today: AS_OF, ceiling: m.autopay_ceiling, lastCents: last?.amountCents ?? null });
  const subject = isTestOrg(org) ? `${copy.subject} (test mode)` : copy.subject;
  const lead = copy.lead;
  if (DRY_RUN) {
    const opens = autopayNoticeAsksToPay(n.kind) ? ` · button opens ${describePayLink((await payLinks.for([n.member])).get(n.member))}` : "";
    console.log(`   would send autopay ${n.kind} → ${who} · ${subject}${opens}`);
    return false;
  }
  if (org.is_demo && !DEMO_ALLOW_EMAIL) {
    console.log(`   [demo] suppressed autopay ${n.kind} → ${who}`);
    return false;
  }

  const recipients: { email: string; name?: string; owner: boolean }[] = [];
  const owner = await userOf(member?.user);
  const ownerEmail = owner?.email || member?.email || null;
  // Always sent: the law or the signed authorization requires it. Only a dead address stops it.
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

  const ownerWords = lead.replace(who + "'s", "your").replace(who + " has", "you have");
  // A failed or over-the-limit charge is paid from the link (§8.1); the advance notices have nothing to pay yet.
  const payLink = autopayNoticeAsksToPay(n.kind) && recipients.some((r) => r.owner) ? (await payLinks.for([n.member])).get(n.member) : undefined;
  let ownerDelivered = false;
  for (const r of recipients) {
    try {
      await emailNotice(org, {
        to: r.email,
        toName: r.name,
        subject,
        lines: [r.owner ? ownerWords : lead],
        ...(r.owner ? { button: { label: copy.button, href: payLink?.url || appUrlOf(org, "/payments") } } : {}),
      });
      if (r.owner) ownerDelivered = true;
      console.log(`   emailed autopay ${n.kind} → ${r.email}`);
    } catch (e) {
      console.warn(`   autopay notice email FAILED → ${r.email}: ${(e as Error).message}`);
    }
  }
  // The bell and push go with the copy that counts, once (the notice is stamped then).
  if (ownerDelivered) {
    const kind = n.kind === "ten_day" ? "autopay_ten_day" : n.kind === "three_day" ? "autopay_three_day" : n.kind === "over_ceiling" ? "autopay_over_ceiling" : "autopay_failed";
    await bellAndPush(org, owner, ownerChannels(owner?.notification_preferences, kind), { notice: kind, subject, message: ownerWords, cta: { label: copy.button, path: "/payments" } });
  }
  return ownerDelivered;
}

/** An autopay notice that could not be emailed: three days past due, the treasurer hears once (§6.5). */
async function tellNoticeBlocked(org: OrgRow, n: AutopayNotice, charges: ChargeRow[]): Promise<void> {
  if (DRY_RUN || (org.is_demo && !DEMO_ALLOW_EMAIL)) return;
  const rows = charges.filter((c) => n.charges.includes(c.id));
  if (!noticeWaitedTooLong(rows.map((c) => c.due_date), AS_OF)) return;
  const fresh = await items("payment_requests", { filter: { id: { _in: n.charges } }, fields: ["id", "metadata"] });
  if (fresh.some((c) => (metadataOf(c.metadata) as Record<string, unknown>).notice_blocked_told)) return;
  const unitId = rows.find((c) => c.unit)?.unit;
  const [unit] = unitId ? await items("hoa_units", { filter: { id: { _eq: unitId } }, fields: ["unit_number"] }) : [];
  await tellTreasurer(org, "Autopay is waiting", blockedNoticeMessage(unit?.unit_number ? `Unit ${unit.unit_number}` : "an owner"));
  await stampCharges(n.charges, { notice_blocked_told: AS_OF });
}

/** Merge keys into each charge's metadata, on a fresh read. */
async function stampCharges(chargeIds: string[], patchWith: Record<string, unknown>): Promise<void> {
  for (const cid of chargeIds) {
    const fresh = (await items("payment_requests", { filter: { id: { _eq: cid } }, fields: ["id", "metadata"] }))[0];
    await patch("payment_requests", cid, { metadata: { ...(metadataOf(fresh?.metadata) as Record<string, unknown>), ...patchWith } });
  }
}

/** January 2 on: the year-end statement, once per household with lines last year. */
async function sendYearEnd(org: OrgRow, charges: ChargeRow[], members: Map<string, MemberRow>): Promise<void> {
  const year = yearEndYear(AS_OF);
  if (!year) return;
  for (const r of yearEndRecipients(charges, year)) {
    if (DRY_RUN) {
      console.log(`   would tell member ${r.member}: ${year} year-end statement`);
      continue;
    }
    // Through /money-docs, which sends a signed-out reader to sign-in first (2.6).
    const href = APP_URL ? `${APP_URL}/money-docs/year-end/${year}?org=${org.id}` : "";
    if (!(await sendOwnerNotice(org, members.get(r.member), yearEndNotice(year, href, isTestOrg(org))))) continue;
    const fresh = (await items("payment_requests", { filter: { id: { _eq: r.chargeId } }, fields: ["id", "metadata"] }))[0];
    const prior = (metadataOf(fresh?.metadata) as Record<string, unknown>).year_end_notices;
    await stampCharges([r.chargeId], { year_end_notices: [...(Array.isArray(prior) ? prior : []), String(year)] });
  }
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

/** Charges waiting on an autopay notice or charged today: due, but not late (core/shared/billing/autopay.ts). Computed before late fees. */
function autopayHeld(org: OrgRow, state: AutopayState | null, charges: ChargeRow[], onTheirWay: Set<string>, operatingFundId: string | null, plansOnAutopay: string[]): Set<string> {
  if (!AUTOPAY || !state) return new Set();
  const price = (m: { id: string; type?: "card" | "us_bank_account" | null }, rows: unknown[]) => priceCharges(org, m, rows as ChargeRow[], operatingFundId, state.funding);
  return new Set(planAutopay(AS_OF, state.methods, charges, state.history, { onTheirWay, price, plansOnAutopay }).held);
}

async function runAutopay(
  org: OrgRow,
  charges: ChargeRow[],
  members: Map<string, MemberRow>,
  counts: RunCounts,
  onTheirWay: Set<string>,
  state: AutopayState | null,
  operatingFundId: string | null,
  payLinks: WorkerPayLinks,
  plansOnAutopay: string[],
): Promise<void> {
  if (!state) return;
  const { stripe, mode } = stripeFor(org);
  await runAutopayPass(
    {
      asOf: AS_OF,
      org,
      methods: state.methods,
      history: state.history,
      charges,
      members,
      onTheirWay,
      plansOnAutopay,
      enabled: AUTOPAY,
      dryRun: DRY_RUN,
      onlyMember: AUTOPAY_MEMBER,
      mode,
    },
    {
      price: async (m, run) => priceCharges(org, m, charges.filter((c) => run.charges.includes(c.id)), operatingFundId, state.funding),
      totals: (m, rows) => priceCharges(org, m, rows as ChargeRow[], operatingFundId, state.funding),
      send: (n, member, m, q) => sendAutopayNotice(org, n, member as MemberRow | undefined, m, q, state.history, payLinks),
      blocked: (n) => tellNoticeBlocked(org, n, charges),
      stamp: stampNotice,
      stripe: () => (stripe ? { createIntent: (params, opts) => stripe.paymentIntents.create(params, opts) } : null),
      log: (l) => console.log(l),
      warn: (l) => console.warn(l),
    },
    counts,
  );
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
  // The app's dev allow-list (OUTBOUND_EMAIL_ONLY_TO) holds here too.
  if (!isOutboundAllowed(msg.to, outboundAllowList())) return console.log(`   📭 not sent (OUTBOUND_EMAIL_ONLY_TO): ${msg.subject}`);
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
  payLinks: WorkerPayLinks,
  opts: { withoutAccountOnly?: boolean; onTheirWay?: Set<string> } = {}
): Promise<void> {
  const grace = Math.max(0, Math.floor(org.payment_grace_period_days ?? LATE_FEE_DEFAULTS.graceDays));
  // A charge with a bank payment on its way is not reminded (spec-payments-exact §3).
  const isOpen = (c: ChargeRow) =>
    ["active", "partially_paid", "overdue"].includes(c.status ?? "") && Number(c.amount_remaining ?? 0) > 0 && !opts.onTheirWay?.has(c.id);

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
  // One read and one write for every household of this run's reminders (§8.1).
  const links = org.is_demo && !DEMO_ALLOW_EMAIL ? new Map() : await payLinks.for([...byMember.keys()]);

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
      console.log(`   would remind ${who} (${email ?? "no email"}) · ${stage} · ${list.length} charge(s) · ${money(total)} · button opens ${describePayLink(links.get(memberId))}`);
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
    const content = `<p style="margin:0 0 12px">${lead}</p><table style="width:100%;border-collapse:collapse;margin:0 0 12px">${rowsHtml}<tr><td colspan="2" style="padding:10px 0 0;border-top:1px solid #e5e7eb;font-weight:600">Total due</td><td style="padding:10px 0 0;border-top:1px solid #e5e7eb;text-align:right;font-weight:700">${money(total)}</td></tr></table>${reminderButton(links.get(memberId), payUrl, esc)}`;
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
          sandbox: org.payments_test_mode === true,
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
  // With QuickBooks writing on (docs/spec-quickbooks-push.md §6), a link still
  // `confirming` does not bill, and a community in setup D (another system
  // keeps its bills; read only while PAYMENT_OPTIONS=1) bills nothing here
  // either: the app does not own its charges. Off: exactly as before.
  const pushOn = process.env.QUICKBOOKS_PUSH === "1";
  if (pushOn && process.env.PAYMENT_OPTIONS === "1") {
    try {
      const [org] = await items("hoa_organizations", { filter: { id: { _eq: orgId } }, fields: ["id", "payment_setup"], limit: 1 });
      if (org?.payment_setup === "other_system") return true;
    } catch (e: any) {
      if (!(e?.errors?.[0]?.extensions?.code === "FORBIDDEN" || e?.response?.status === 403)) throw e;
    }
  }
  try {
    const rows = await items("quickbooks_links", {
      filter: { organization: { _eq: orgId }, mode: { _eq: "quickbooks_leads" }, status: pushOn ? { _nin: ["frozen", "confirming"] } : { _neq: "frozen" } },
      fields: ["id"],
      limit: 1,
    });
    return rows.length > 0;
  } catch (e: any) {
    if (e?.errors?.[0]?.extensions?.code === "FORBIDDEN" || e?.response?.status === 403) return false;
    throw e;
  }
}

/**
 * Payment plans for the day (spec-payment-plans §4, §5.5): what asked plans
 * hold, sold homes, paid off and late. `charges` are the run's own, so a due
 * date moved here is what fees and reminders see.
 */
async function runPlans(
  org: OrgRow,
  charges: ChargeRow[],
  chargeRows: any[],
  linkRows: any[],
  unitRows: any[],
  members: Map<string, MemberRow>,
  onTheirWay: Set<string>,
): Promise<PlanPassResult> {
  const plans = (await items("payment_plans", { filter: { organization: { _eq: org.id }, status: { _in: ["asked", "active", "paid_off"] } }, fields: [...PLAN_FIELDS] })).map(planRowOf);
  if (!plans.length) return { held: new Set(), plansOnAutopay: [] };
  const households = await items("hoa_members", {
    filter: { organization: { _eq: org.id }, id: { _in: [...new Set(plans.map((p) => p.member).filter(Boolean))] } },
    fields: ["id", "first_name", "last_name", "email", "user", "email_bounced", "status", "member_type"],
  });
  const open = await items("money_approvals", { filter: { organization: { _eq: org.id }, kind: { _eq: "plan" }, state: { _in: ["pending", "cannot_approve"] } }, fields: ["id", "payment_plan"] });
  // Fully waived plan charges are canceled, so they are read from every row, not the run's.
  const byId = new Map(charges.map((c) => [c.id, c]));
  const mine = chargeRows
    .filter((c) => c.source === "plan")
    .map((c) => byId.get(c.id) ?? ({ ...c, member: id(c.member)!, unit: id(c.unit), amount: Number(c.amount), amount_remaining: Number(c.amount_remaining) } as ChargeRow));
  const known = new Set(mine.map((c) => c.id));
  for (const c of charges) if (c.source === "plan" && !known.has(c.id)) mine.push(c);
  const byMember = new Map<string, MemberRow>(households.map((m) => [m.id, { ...m, user: id(m.user) }]));
  return runPlanPass(
    {
      plans,
      charges: mine,
      links: linkRows.map((l) => ({ ...l, member_id: id(l.member_id), unit_id: id(l.unit_id) })),
      members: byMember as never,
      units: new Map(unitRows.map((u) => [u.id, u.unit_number])),
      deciding: new Set(open.map((a) => id(a.payment_plan)).filter((x): x is string => !!x)),
      today: AS_OF,
      now: new Date().toISOString(),
      graceDays: lateFeePolicyOf(org).grace_days,
      onTheirWay,
      dryRun: DRY_RUN,
    },
    {
      patchPlan: (planId, data) => patch("payment_plans", planId, data),
      patchCharge: (chargeId, data) => patch("payment_requests", chargeId, data),
      supersede: async (planId) => {
        for (const a of open.filter((x) => id(x.payment_plan) === planId)) {
          await patch("money_approvals", a.id, { state: "superseded", decided_at: new Date().toISOString() });
        }
      },
      tellOwner: (memberId, notice) => sendOwnerNotice(org, byMember.get(memberId) ?? members.get(memberId), notice),
      tellTreasurer: (subject, message) => tellTreasurer(org, subject, message),
      tellBoard: (subject, message) => tellBoard(org, subject, message),
      log: (l) => console.log(l),
    },
  );
}

async function runOrg(org: OrgRow): Promise<RunCounts> {
  const counts: RunCounts = { charges: 0, chargesAmount: 0, lateFees: 0, lateFeesAmount: 0, interest: 0, interestAmount: 0, autopayAttempted: 0, autopaySucceeded: 0, autopayAmount: 0, reminders: 0 };
  console.log(`\n🏘  ${org.name ?? org.slug} (${org.slug})${org.is_demo ? " [demo]" : ""}`);

  const installments = await installmentFieldsNow();
  const [schedules, funds, unitRows, memberRows, linkRows, chargeRows, qbLeads] = await Promise.all([
    items("payment_schedules", {
      filter: { organization: { _eq: org.id } },
      fields: ["id", "title", "amount", "frequency", "cadence", "amount_source", "audience", "generate_days_ahead", "start_date", "end_date", "last_generated_period", "status", "member", "total_payments_generated", "fund", ...DESK_SCHEDULE_FIELDS, ...installments, "metadata"],
    }),
    items("finance_funds", { filter: { organization: { _eq: org.id } }, fields: ["id", "organization", "name", "kind", "status", "date_created"] }),
    items("hoa_units", { filter: { organization: { _eq: org.id } }, fields: ["id", "unit_number", "voting_weight", "dues_rate"] }),
    items("hoa_members", { filter: { organization: { _eq: org.id }, status: { _eq: "active" } }, fields: ["id", "first_name", "last_name", "email", "user", "email_bounced"] }),
    items("hoa_member_units", {
      // Status is filtered here, not in the query: `_neq` never matches a NULL.
      filter: { unit_id: { organization: { _eq: org.id } } },
      fields: ["member_id", "unit_id", "start_date", "end_date", "ownership_percentage", "is_primary_unit", "member_type", "status"],
    }),
    items("payment_requests", {
      filter: { organization: { _eq: org.id } },
      fields: ["id", "member", "unit", "request_type", "status", "amount", "amount_paid", "amount_remaining", "due_date", "source", "source_id", "period_start", "period_end", "title", "metadata", "reminder_sent", "fund", "date_created", "paid_at"],
    }),
    quickbooksLeads(org.id),
  ]);
  // Interest reads what was paid on each charge, by day (§19.3); read only where it is on.
  const allocations: InterestAllocation[] =
    org.interest_enabled === true
      ? interestAllocationsOf(await items("payment_allocations", { filter: { organization: { _eq: org.id }, payment_request: { _nnull: true } }, fields: ["payment_request", "amount", "date"], limit: -1 }))
      : [];

  const members = new Map<string, MemberRow>(memberRows.map((m) => [m.id, { ...m, user: id(m.user) }]));
  const links: BillableLink[] = billableLinksOf(linkRows, members);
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
  const units: UnitFacts[] = unitFactsOf(unitRows);
  const generated = await generate(org, schedules, funds, units, links, charges, counts);
  charges.push(...generated);
  const credited = await applyHeldCredit(org, funds, charges);
  // What step 1b applied, dated today, for interest (the allocations were read before it ran).
  for (const [charge, c] of credited) allocations.push({ charge, date: AS_OF, cents: c });
  const held = await heldPaidAhead(org.id);
  if (held.size) console.log(`   holding new-bill notices for ${held.size} home(s) until their paid-ahead credits post`);
  // Bank payments still clearing (`pending`, spec-payments-exact §3): their charges get no late fee and no autopay.
  // A month a pay-ahead bank payment is paying (§2.9.6) is on its way too, once posted.
  const onTheirWay = chargesOnTheirWay(
    await items("payment_transactions", { filter: { organization: { _eq: org.id }, status: { _eq: "pending" } }, fields: [...PENDING_TX_FIELDS], limit: -1 }),
    charges,
  );
  // A held home's money is in the bank already (its paid-ahead credit waits for the board): no late fee, autopay or reminder meanwhile.
  for (const c of charges) if (isHeldCharge(c, held)) onTheirWay.add(c.id);
  // Payment plans: what an asked one covers joins the held set, before any fee, autopay or reminder.
  const plans = await runPlans(org, charges, chargeRows, linkRows, unitRows, members, onTheirWay);
  for (const c of plans.held) onTheirWay.add(c);
  // A charge waiting on an autopay notice is due but not late (spec §4): it joins the clearing set for late fees and the overdue flip.
  const autopayState = await loadAutopay(org, charges.filter((c) => c.source !== "quickbooks"));
  const heldByNotice = autopayHeld(org, autopayState, charges.filter((c) => c.source !== "quickbooks"), onTheirWay, lateFeeFundFor(funds), plans.plansOnAutopay);
  // A waived interest line's days are forgiven: they are not posted again (4.6).
  const waivedInterest = chargeRows.filter((c) => c.status === "canceled" && c.request_type === "interest").map((c) => ({ ...c, source_id: id(c.source_id) })) as ChargeRow[];
  // A plan line waived in full keeps its installment's late fees counted (7.3).
  const closedPlanLines = chargeRows.filter((c) => c.status === "canceled" && c.source === "plan").map((c) => ({ ...c, member: id(c.member)!, unit: id(c.unit), source_id: id(c.source_id) })) as ChargeRow[];
  const fees = await applyLateFees(org, funds, charges, counts, new Set([...onTheirWay, ...heldByNotice]), allocations, waivedInterest, closedPlanLines);
  charges.push(...fees);
  // One "new bill" notice per bill this run posted (spec-payments-owner §6.3). Interest alone sends none (D-65).
  const withCredit = (c: ChargeRow) => (credited.has(c.id) ? { ...c, credit_cents: credited.get(c.id)! } : c);
  const payLinks = workerPayLinks(
    { orgId: org.id, org, quickbooksLeads: qbLeads, eligible: new Set(members.keys()), keys: PAY_LINK_KEYS, origin: APP_URL, dryRun: DRY_RUN },
    {
      readLinks: ({ collection, ...query }) => items(collection, query),
      createLinks: (rows) => directus.request(createItems("pay_links" as any, rows as any)),
      bumpLinks: (rows) => directus.request((sdk as any).updateItemsBatch("pay_links", rows)),
      warn: (l) => console.warn(l),
    },
  );
  await runPostedNotices(
    {
      charges: [...generated, ...fees.filter((c) => c.request_type !== "interest")].map(withCredit),
      earlier: charges.map(withCredit),
      held,
      methods: autopayState?.methods ?? [],
      memberIds: [...members.keys()],
      fundNames: Object.fromEntries(funds.map((f) => [f.id, f.name ?? ""])),
      today: AS_OF,
      testMode: isTestOrg(org),
      dryRun: DRY_RUN,
    },
    {
      send: (memberId, notice) => sendOwnerNotice(org, members.get(memberId), notice),
      stamp: (ids) => stampCharges(ids, { posted_notice_at: new Date().toISOString() }),
      hold: (ids) => stampCharges(ids, { posted_notice_held: AS_OF }),
      log: (l) => console.log(l),
      payUrls: async (ids) => new Map([...(await payLinks.for(ids))].map(([m, l]) => [m, l.url])),
    },
  );
  await sendYearEnd(org, charges, members);
  await runAutopay(org, charges.filter((c) => c.source !== "quickbooks"), members, counts, onTheirWay, autopayState, lateFeeFundFor(funds), payLinks, plans.plansOnAutopay);
  // Once a board turns on the reminder engine's dues rule (Phase 5a,
  // core/shared/reminders/), it sends this community's dues reminders to
  // everyone with an app account — hourly, on the community's clock — and
  // stamps `metadata.reminders` the same way, so neither repeats a stage the
  // other sent. Members without an account stay here: the engine can't reach them.
  const engineOwnsDues = resolveReminderSettings(org.settings?.reminders).rules.dues.enabled;
  if (engineOwnsDues) console.log("   reminders: members with an account → the reminder engine; without → here");
  await sendReminders(org, charges, members, counts, payLinks, { withoutAccountOnly: engineOwnsDues, onTheirWay });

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
  console.log(`   charges=${counts.charges} lateFees=${counts.lateFees} interest=${counts.interest} autopay=${counts.autopaySucceeded}/${counts.autopayAttempted} reminders=${counts.reminders}`);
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
      ...COLLECTION_RULE_FIELDS,
      "stripe_connect_account_id", "connect_charges_enabled", "modules",
      "state",
      "payments_test_mode", "convenience_fee_payer", "convenience_fee_bank_cents", "convenience_fee_card_bps",
      ...(paymentOptionsOn() ? ["payment_setup"] : []),
    ],
  });
  if (!orgs.length) {
    console.error(`❌ No organization matched${ONLY_ORG ? ` "${ONLY_ORG}"` : ""}`);
    process.exit(1);
  }

  // A Records org keeps no dues, late fees or autopay (docs/spec-finance-levels.md §4).
  // Another system bills (spec-payment-options §6.5): no charges, late fees, interest, reminders or autopay here.
  const billable = orgsToBill(orgs).filter((o) => (o as { payment_setup?: string | null }).payment_setup !== "other_system");
  if (billable.length < orgs.length) console.log(`   skipping ${orgs.length - billable.length} org(s) with payments off (Records level or toggle)`);

  const totals: RunCounts = { charges: 0, chargesAmount: 0, lateFees: 0, lateFeesAmount: 0, interest: 0, interestAmount: 0, autopayAttempted: 0, autopaySucceeded: 0, autopayAmount: 0, reminders: 0 };
  for (const org of billable) {
    try {
      const c = await runOrg(org);
      // Charges fall due on a day nothing else writes: post them (docs/spec-fund-ledger.md §8). No-op unless FUND_LEDGER=1.
      if (!DRY_RUN) await postLedger(directus as never, org.id);
      for (const k of Object.keys(totals) as (keyof RunCounts)[]) totals[k] += c[k];
    } catch (e) {
      console.error(`   ❌ ${org.slug}: ${(e as Error).message}`);
    }
  }
  console.log(`\n✅ Done${DRY_RUN ? " (dry run — nothing written)" : ""}. orgs=${billable.length} charges=${totals.charges} (${money(totals.chargesAmount)}) lateFees=${totals.lateFees} interest=${totals.interest} (${money(totals.interestAmount)}) autopay=${totals.autopaySucceeded}/${totals.autopayAttempted} reminders=${totals.reminders}`);
}

// Records the run in ops_job_heartbeats (the console's health page); dry runs aren't.
runWithHeartbeat("billing-worker", DRY_RUN, main).catch((err) => {
  console.error("❌ Billing worker failed:", err);
  process.exit(1);
});
