/**
 * The launch kit's reads, guards and writes (package 5.3a,
 * spec-payments-onboarding §4, §7). One batched read per request; the plan is
 * pure (`core/shared/money/launch-kit.ts`). Nothing here sends anything: 5.3b
 * sends.
 *
 * Guards: seeing the kit is admin or money:read; making, editing and
 * downloading it is admin or the Treasurer (money:bill). Then payments or funds, not while QuickBooks
 * leads, and the demo writes nothing.
 */
import { paymentOptionsOn } from "./payment-options";
import { waysFor } from "./ways-to-pay";
import { emailWaysLines } from "#core/shared/payments/ways-email";
import type { H3Event } from "h3";
import { createItem, readItems, updateItem, updateItems } from "@directus/sdk";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { unappliedCredit } from "#core/shared/funds/balances";
import { asApplyOrder } from "#core/shared/funds/allocate";
import { feeSettingsOf } from "#core/shared/billing/fee-settings";
import { PENDING_TX_FIELDS } from "#core/shared/billing/pending-payments";
import { DESK_SCHEDULE_FIELDS, INSTALLMENT_SCHEDULE_FIELDS } from "#core/shared/billing/desk-fields";
import { payBlockFor } from "#core/shared/reporting/pay-block";
import {
  addressLines, defaultIntro, defaultSubject, feeWords, joinNames, launchBill, launchChecks, longDate, noCodeReason, planLaunch,
  DEFAULT_SIGN_OFF, INTRO_MAX, LINK_MIN_DAYS, SIGN_OFF_MAX, SUBJECT_MAX,
  type CodeFacts, type LaunchHousehold, type LaunchPlan,
} from "#core/shared/money/launch-kit";
import { boardFromRows, boardSpec } from "./email-board";
import type { EmailBoardMember } from "#core/shared/email/board";
import { orgMailingAddress, recipientCompliance } from "#core/shared/email/unsubscribe";
import { FOOTER_SENTINEL } from "./email-send-render";
import { renderLaunchEmail } from "./launch-email";
import { liveFieldsOf } from "./directus-graphql";
import { readBatchWithOwners, refuseNotOurs } from "./quickbooks";
import type { Owner } from "#core/shared/quickbooks/owners";
import { requireMoneyBillFrom, requireMoneyReadFrom } from "./money-access";
import { orgMembersSpec, seatsOfMembers } from "./money-approvals";
import { appOrigin, issuePayLinks, payLinksEnabled, type IssuedPayLink } from "./pay-links";
import { FEE_FIELDS } from "./pay-quote";
import { outboundAllowList } from "./sendgrid";
import { renderLaunchLetters, type LetterContext, type LetterPage } from "./launch-letter";
import { storeRecordUpload } from "./private-uploads";
import { DOCUMENT_BRAND_FIELDS, documentBrand } from "./document-brand";

export const KIT_FIELDS = [
  "id", "organization", "status", "as_of", "subject", "intro", "sign_off", "households", "letters_only", "no_code", "total_cents", "letters_file", "previewed_at", "email", "date_created",
] as const;
/** Households in one letters file; the rest are in the next part. */
export const LETTERS_PER_PART = 500;

const ORG_FIELDS = [
  ...DOCUMENT_BRAND_FIELDS, "slug", "payment_instructions", "books_start_date", "timezone", "is_demo", "modules",
  "payments_test_mode", "stripe_connect_account_id", "connect_charges_enabled", "allocation_order",
  // What the launch email wears, as a letter from the board.
  "external_url", "hero.background_image", "settings.logo.id", "settings.logo.width", "settings.logo.height", "settings.header_text", "settings.homepage_url",
  "settings.email_footer_text", "settings.footer_image", "settings.theme", "settings.social_links", "settings.email_callout", "settings.email_callout_image",
];

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

function launchSpecs(orgId: string, now: Date) {
  const org = { organization: { _eq: orgId } };
  const members = orgMembersSpec(orgId);
  return {
    members: { ...members, fields: [...members.fields.filter((f) => f !== "user"), "user.id", "user.email", "mailing_address"] },
    org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: [...ORG_FIELDS, ...FEE_FIELDS], limit: 1 },
    board: boardSpec(orgId),
    units: { collection: "hoa_units", filter: org, fields: ["id", "unit_number", "status", "voting_weight", "dues_rate", "address"], limit: -1 },
    links: {
      collection: "hoa_member_units",
      filter: { unit_id: { organization: { _eq: orgId } } },
      fields: ["member_id", "unit_id", "member_type", "start_date", "end_date", "ownership_percentage", "is_primary_unit", "status", "can_manage_billing"],
      limit: -1,
    },
    charges: {
      collection: "payment_requests",
      filter: { _and: [org, { status: { _in: ["active", "overdue", "partially_paid"] } }] },
      fields: ["id", "member", "unit", "title", "status", "source", "source_id", "amount", "amount_paid", "due_date", "request_type", "date_created", "fund", "period_start", "metadata"],
      limit: -1,
    },
    scheduleCharges: {
      collection: "payment_requests",
      filter: { ...org, source: { _eq: "schedule" }, status: { _neq: "canceled" } },
      fields: ["member", "unit", "source", "source_id", "period_start", "status"],
      limit: -1,
    },
    allocations: { collection: "payment_allocations", filter: { ...org, payment_request: { _null: true } }, fields: ["member", "payment_request", "amount"], limit: -1 },
    pending: { collection: "payment_transactions", filter: { ...org, status: { _eq: "pending" } }, fields: [...PENDING_TX_FIELDS, "member"], limit: -1 },
    funds: { collection: "finance_funds", filter: org, fields: ["id", "organization", "name", "kind", "status", "date_created"], limit: -1 },
    schedules: {
      collection: "payment_schedules",
      filter: { ...org, status: { _eq: "active" } },
      fields: ["id", "title", "amount", "frequency", "cadence", "amount_source", "audience", "generate_days_ahead", "start_date", "end_date", "last_generated_period", "status", "member", "fund", ...DESK_SCHEDULE_FIELDS, ...liveFieldsOf("payment_schedules", INSTALLMENT_SCHEDULE_FIELDS)],
      limit: -1,
    },
    kits: { collection: "launch_kits", filter: { ...org, status: { _eq: "current" } }, fields: [...KIT_FIELDS], sort: ["-date_created"], limit: 5 },
    payLinks: {
      collection: "pay_links",
      filter: { _and: [org, { revoked_at: { _null: true } }, { expires_at: { _gt: now.toISOString() } }] },
      fields: ["member", "expires_at"],
      sort: ["-expires_at"],
      limit: -1,
    },
  };
}

export interface LaunchContext {
  orgId: string;
  now: Date;
  /** The community's own day and zone. */
  today: string;
  timeZone: string;
  org: Record<string, any>;
  members: any[];
  /** The board in office, who sign the email. */
  board: EmailBoardMember[];
  kit: Record<string, any> | null;
  currentKitIds: string[];
  payLinks: any[];
  lead: boolean;
  /** Who owns charges (spec-quickbooks-push.md §6). */
  chargeOwner: Owner;
  plan: LaunchPlan;
}

export async function readLaunch(orgId: string, now: Date = new Date()): Promise<LaunchContext> {
  const { read, lead, owners } = await readBatchWithOwners(readItemsBatch, launchSpecs(orgId, now), orgId);
  const org = ((read.org ?? [])[0] ?? {}) as Record<string, any>;
  if (!org.id) throw createError({ statusCode: 404, message: "Community not found." });
  const timeZone = orgTimeZone(org);
  const today = localIsoDate(timeZone, now);
  const plan = planLaunch({
    orgId,
    today,
    community: { line1: org.street_address, city: org.city, state: org.state, zip: org.zip },
    members: read.members as any[],
    units: read.units as any[],
    links: read.links as any[],
    charges: read.charges as any[],
    credit: unappliedCredit(read.allocations as any[]),
    pending: read.pending as any[],
    order: asApplyOrder(org.allocation_order),
    schedules: read.schedules as any[],
    scheduleCharges: read.scheduleCharges as any[],
    funds: read.funds as any[],
    modules: org.modules,
  });
  const kits = (read.kits ?? []) as any[];
  return { orgId, now, today, timeZone, org, members: read.members as any[], board: boardFromRows(read.board as any[], now), kit: kits[0] ?? null, currentKitIds: kits.map((k) => String(k.id)), payLinks: read.payLinks as any[], lead, chargeOwner: owners.charge, plan };
}

export async function requireLaunchRead(event: H3Event, ctx: LaunchContext) {
  const who = await requireMoneyReadFrom(event, ctx.members, seatsOfMembers(ctx.members, ctx.orgId));
  await requireAnyModule(event, ctx.orgId, ["payments", "funds"]);
  return who;
}

/** Admin or the Treasurer → payments or funds → QuickBooks → demo. */
export async function requireLaunchWrite(event: H3Event, ctx: LaunchContext) {
  const who = await requireMoneyBillFrom(event, ctx.members, seatsOfMembers(ctx.members, ctx.orgId));
  await requireAnyModule(event, ctx.orgId, ["payments", "funds"]);
  refuseNotOurs(ctx.chargeOwner, "charge");
  if (ctx.org.is_demo) throw createError({ statusCode: 403, message: "The demo community sends no letters." });
  return who;
}

/** The kit named in the address, with its community read and the caller checked. */
export async function launchForKit(event: H3Event, kitId: string, mode: "read" | "write"): Promise<{ ctx: LaunchContext; userId: string }> {
  await requireUserSession(event);
  const rows = (await getTypedDirectus().request(
    readItems("launch_kits" as never, { filter: { id: { _eq: kitId } } as never, fields: ["id", "organization"] as never, limit: 1 }),
  )) as any[];
  const orgId = idOf(rows?.[0]?.organization);
  const missing = () => createError({ statusCode: 404, message: "That kit isn't here." });
  if (!orgId) throw missing();
  const ctx = await readLaunch(orgId);
  const who = mode === "write" ? await requireLaunchWrite(event, ctx) : await requireLaunchRead(event, ctx);
  if (ctx.kit?.id !== kitId) throw createError({ statusCode: 409, message: "This kit was replaced. Open the newest one.", data: { reason: "kit_replaced" } });
  return { ctx, userId: who.userId };
}

// ── Words from the community ────────────────────────────────────────────────

export function kitWords(ctx: LaunchContext): { subject: string; intro: string; signOff: string } {
  const name = String(ctx.org.name ?? "your association");
  return {
    subject: String(ctx.kit?.subject || defaultSubject(name, ctx.plan.firstDue)).slice(0, SUBJECT_MAX),
    intro: String(ctx.kit?.intro || defaultIntro(ctx.plan.firstDue)).slice(0, INTRO_MAX),
    signOff: String(ctx.kit?.sign_off || DEFAULT_SIGN_OFF).slice(0, SIGN_OFF_MAX),
  };
}

const communityAddress = (org: Record<string, any>) => addressLines({ line1: org.street_address, city: org.city, state: org.state, zip: org.zip });

/** "Mail a check to …, with your unit number on it." */
export function checkWords(ctx: LaunchContext): string {
  const own = String(ctx.org.payment_instructions ?? "").trim();
  if (own) return `By check: ${own.replace(/\s*\n\s*/g, ", ").replace(/[.,]+$/, "")}. Put your unit number on it.`;
  const to = [ctx.org.name, ...communityAddress(ctx.org)].filter(Boolean).join(", ");
  return `Mail a check to ${to}, with your unit number on it.`;
}

/** The treasurer by name, else the community's email; then its phone. */
export function questionsLine(ctx: LaunchContext): string | null {
  const seat = seatsOfMembers(ctx.members, ctx.orgId).find((s) => s.office === "treasurer");
  const person = seat ? ctx.members.find((m) => idOf(m.user) === seat.userId) : null;
  const name = person ? [person.first_name, person.last_name].filter(Boolean).join(" ") : "";
  const who = name ? `${name}, Treasurer` : String(ctx.org.email ?? "").trim();
  return [who, String(ctx.org.phone ?? "").trim()].filter(Boolean).join(" · ") || null;
}

const paymentsUrl = (ctx: LaunchContext) => `${appOrigin()}/${ctx.org.slug}/payments`;
const fees = (ctx: LaunchContext) => feeWords(feeSettingsOf(ctx.org), ctx.org.state ?? null);

// ── Links ───────────────────────────────────────────────────────────────────

/** The households' links. Drawing a preview counts no send. */
const linksFor = (ctx: LaunchContext, households: LaunchHousehold[], opts: { countSends?: boolean; minLeftMs?: number } = {}) =>
  issuePayLinks(ctx.orgId, households.map((h) => h.memberId), "letter", ctx.now, opts);

/** The link's last day on the community's clock, as the block and the email print it. */
const worksUntil = (ctx: LaunchContext, link: IssuedPayLink) => localIsoDate(ctx.timeZone, new Date(link.expiresAt));

function blockFor(ctx: LaunchContext, link: IssuedPayLink | null | undefined) {
  return link ? payBlockFor({ ...link, expiresAt: worksUntil(ctx, link) }, { testMode: ctx.org.payments_test_mode === true }) : null;
}

// ── Letters and email ───────────────────────────────────────────────────────

export async function letterContext(ctx: LaunchContext): Promise<LetterContext> {
  const words = kitWords(ctx);
  return {
    brand: await documentBrand(ctx.org),
    date: longDate(ctx.today),
    intro: words.intro,
    signOff: words.signOff,
    feeWords: fees(ctx),
    checkWords: checkWords(ctx),
    paymentsUrl: paymentsUrl(ctx),
    questions: questionsLine(ctx),
  };
}

/**
 * Each household's ways to pay as lines. A home whose first bill is not posted
 * yet has no charge to group by fund, so its amount goes to the default account.
 */
export async function launchWays(ctx: LaunchContext, households: LaunchHousehold[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!paymentOptionsOn()) return out;
  const ways = await waysFor(ctx.orgId, households.map((h) => ({ memberId: h.memberId, chargeIds: h.payNowChargeIds })), { appUrl: appOrigin() });
  for (const h of households) {
    const w = ways.get(h.memberId);
    if (w && !w.empty) out.set(h.memberId, emailWaysLines(w));
  }
  return out;
}

export async function drawLetters(ctx: LaunchContext, households: LaunchHousehold[], opts: { countSends?: boolean } = {}): Promise<Buffer> {
  const links = await linksFor(ctx, households, opts);
  const ways = await launchWays(ctx, households);
  const pages: LetterPage[] = households.map((household) => ({ household, block: blockFor(ctx, links.get(household.memberId)), waysLines: ways.get(household.memberId) }));
  return renderLaunchLetters(await letterContext(ctx), pages);
}

export function householdOf(ctx: LaunchContext, memberId: string): LaunchHousehold {
  const h = ctx.plan.households.find((x) => x.memberId === memberId);
  if (!h) throw createError({ statusCode: 404, message: "That household has no letter." });
  return h;
}

/**
 * One household's email, a letter from the board. `preview` (the draft and Email
 * Me This Preview): the link opens the pay page read only (`?preview=1`) and the
 * compliance footer is the one that goes out. Otherwise the send's: the real
 * link, and the sentinel the send queue swaps for that footer.
 */
export function renderHouseholdEmail(ctx: LaunchContext, household: LaunchHousehold, link: IssuedPayLink | null, opts: { preview: boolean; waysLines?: string[] }) {
  const words = kitWords(ctx);
  const appUrl = appOrigin();
  return renderLaunchEmail({
    organization: ctx.org,
    board: ctx.board,
    appUrl,
    directusUrl: useRuntimeConfig().directus.url,
    subject: words.subject,
    intro: words.intro,
    signOff: words.signOff,
    greeting: household.greeting,
    unit: household.units.length === 1 ? household.units[0]!.label.replace(/^Unit\s+/i, "") : null,
    bill: launchBill(household),
    link: link ? { url: opts.preview ? `${link.url}?preview=1` : link.url, shortUrl: link.shortUrl, worksUntil: longDate(worksUntil(ctx, link)) } : null,
    feeWords: fees(ctx),
    checkWords: checkWords(ctx),
    waysLines: opts.waysLines,
    complianceFooter: opts.preview
      ? recipientCompliance({ emailClass: "essential", org: ctx.org as any, mailingAddress: orgMailingAddress(ctx.org as any), appUrl }).footer
      : { html: FOOTER_SENTINEL, text: FOOTER_SENTINEL },
  });
}

/** The email draft for one household; its link opens the pay page read only. */
export async function draftEmail(ctx: LaunchContext, household: LaunchHousehold) {
  const link = (await linksFor(ctx, [household], { countSends: false })).get(household.memberId) ?? null;
  const ways = await launchWays(ctx, [household]);
  const out = renderHouseholdEmail(ctx, household, link, { preview: true, waysLines: ways.get(household.memberId) });
  return { ...out, to: household.recipients.map((r) => ({ name: r.name, email: r.email })), names: household.names };
}

/** The households' real links for the send; this is when a send is counted. */
export const sendLinksFor = (ctx: LaunchContext, households: LaunchHousehold[]) => linksFor(ctx, households, { countSends: true });

/** Did a payment, an import or a balance change the figures since the kit was made? */
export const kitChanged = (ctx: LaunchContext): boolean =>
  !!ctx.kit && (Number(ctx.kit.households ?? 0) !== ctx.plan.households.length || Number(ctx.kit.total_cents ?? 0) !== ctx.plan.totalCents);

// ── Stamps and writes ───────────────────────────────────────────────────────

export async function stampPreviewed(kitId: string, userId: string, now: Date): Promise<void> {
  await getTypedDirectus().request(updateItem("launch_kits" as never, kitId, { previewed_at: now.toISOString(), previewed_by: userId } as never));
}

const codeFacts = (ctx: LaunchContext): CodeFacts => ({ linksOn: payLinksEnabled(), org: ctx.org, quickbooksLeads: ctx.lead });

export async function makeKit(ctx: LaunchContext, userId: string, words: { intro?: string | null; subject?: string | null; signOff?: string | null }) {
  const households = ctx.plan.households;
  if (!households.length) throw createError({ statusCode: 422, message: "No home has an owner yet. Add owners first.", data: { reason: "no_households" } });
  // Links with 45 days or more left are kept; the rest are made fresh.
  const links = await linksFor(ctx, households, { minLeftMs: LINK_MIN_DAYS * 86_400_000, countSends: false });
  const status = new Map(ctx.members.map((m) => [String(m.id), m.status as string | null]));
  const noCode = households.filter((h) => !links.get(h.memberId)).map((h) => ({ memberId: h.memberId, why: noCodeReason(codeFacts(ctx), status.get(h.memberId)) }));
  const directus = getTypedDirectus();
  if (ctx.currentKitIds.length) await directus.request(updateItems("launch_kits" as never, ctx.currentKitIds, { status: "replaced" } as never));
  return (await directus.request(
    createItem("launch_kits" as never, {
      organization: ctx.orgId,
      status: "current",
      as_of: ctx.now.toISOString(),
      // The board's own words carry over to the new kit; defaults are not stored, so they follow the figures.
      subject: words.subject?.trim() || ctx.kit?.subject || null,
      intro: words.intro?.trim() || ctx.kit?.intro || null,
      sign_off: words.signOff?.trim() || ctx.kit?.sign_off || null,
      households: households.length,
      letters_only: ctx.plan.lettersOnly,
      no_code: noCode,
      total_cents: ctx.plan.totalCents,
      created_by: userId,
    } as never),
  )) as unknown as { id: string };
}

/** Keep the downloaded letters in Records › Launch. A full library does not stop the download. */
export async function storeLetters(ctx: LaunchContext, userId: string, pdf: Buffer, filename: string): Promise<void> {
  try {
    const stored = await storeRecordUpload(ctx.orgId, userId, { name: "file", filename, type: "application/pdf", data: pdf } as any, {
      record: "launch",
      accept: ["pdf"],
      maxBytes: 25 * 1024 * 1024,
      missing: "There are no letters to keep.",
      wrongKind: "The letters must be a PDF.",
      tooBig: "The letters file is too large to keep.",
      fallbackName: "launch-letters",
    });
    await addOrgStorageUsage(ctx.orgId, pdf.length);
    await getTypedDirectus().request(updateItem("launch_kits" as never, ctx.kit!.id, { letters_file: stored.id } as never));
  } catch (e: any) {
    console.warn("[launch] letters not kept", { orgId: ctx.orgId, message: e?.message ?? String(e) });
  }
}

// ── What the screen reads ───────────────────────────────────────────────────

export function launchAnswer(ctx: LaunchContext, canWrite: boolean) {
  const { plan, kit } = ctx;
  const expiry = new Map<string, string>();
  for (const l of ctx.payLinks) {
    const member = idOf(l.member);
    if (member && !expiry.has(member)) expiry.set(member, localIsoDate(ctx.timeZone, new Date(l.expires_at)));
  }
  const noCode: Array<{ memberId: string; why: string }> = Array.isArray(kit?.no_code) ? kit.no_code : [];
  const without = new Set(noCode.map((n) => n.memberId));
  return {
    community: String(ctx.org.name ?? ""),
    canWrite,
    /** The addresses mail goes to while HOA Connect is private; null when it is not. */
    privateTo: outboundAllowList(),
    words: kitWords(ctx),
    kit: kit
      ? {
          id: String(kit.id),
          asOf: kit.as_of ?? null,
          households: Number(kit.households ?? 0),
          lettersOnly: Number(kit.letters_only ?? 0),
          totalCents: Number(kit.total_cents ?? 0),
          previewedAt: kit.previewed_at ?? null,
          changed: kitChanged(ctx),
          emailId: idOf(kit.email),
        }
      : null,
    checks: kit ? launchChecks(plan, { asOf: localIsoDate(ctx.timeZone, new Date(kit.as_of ?? ctx.now)), noCode, linkExpiry: expiry }) : [],
    households: plan.households.map((h) => ({
      memberId: h.memberId,
      names: h.names,
      units: joinNames(h.units.map((u) => u.label)),
      toPayNowCents: h.toPayNowCents,
      letterOnly: h.letterOnly,
      hasCode: !without.has(h.memberId),
    })),
    parts: Math.max(1, Math.ceil(plan.households.length / LETTERS_PER_PART)),
  };
}
