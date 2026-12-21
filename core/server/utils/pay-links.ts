/**
 * Pay links on the server (docs/spec-pay-link.md §2, §3, §4). Package 3.1.
 *
 * Every pay-link request goes: headers, the bad-token budget, the route's IP
 * limit, `verifyPayToken` (no read), the link's own limit, then one read of
 * the link row with the org's gate (`openPayLink`), then the quote's one
 * batch for the row's household (`readLinkContext`). The household, the
 * community and the charges come from the row only: never from the body, the
 * query or a session (§1 rule 2).
 *
 * D-107 asked for the link row and the quote in one batch. The quote's reads
 * filter on the row's member, which only the row knows, so they are two
 * reads; the first one alone decides rows 1 to 6 of §3.4, so a revoked or
 * switched-off link costs one read, not the whole batch.
 *
 * Logs name the link by its row id. Never the token or the code (§1 rule 10).
 */
import { paymentOptionsOn } from "#core/server/utils/payment-options";
import { waysSpecs } from "#core/server/utils/ways-to-pay";
import type { H3Event } from "h3";
import * as sdk from "@directus/sdk";
import { createItems, updateItem } from "@directus/sdk";
import {
  isTokenError,
  payLinkKeys,
  verifyPayToken,
} from "#core/shared/billing/pay-link-token";
import {
  livePayLinksSpec,
  orgSendsPayLinks,
  payLinkShortUrlAt,
  payLinkUrlAt,
  planPayLinks,
  type IssuedPayLink,
  type PayLinkSource,
} from "#core/shared/billing/pay-link-issue";
import { canResend, payLinkGate, type PayLinkRowFacts } from "#core/shared/billing/pay-link";
import { modeOfOrg, type StripeMode } from "#core/shared/billing/stripe-mode";
import { readBatchWithOwners, schemaMissing } from "#core/server/utils/quickbooks";
import { readPayContext, type PayContext } from "#core/server/utils/pay-quote";
import { linkUnits, memberUnitsSpec, unitLabel } from "#core/shared/billing/pay-link-units";

// ── Keys and URLs ────────────────────────────────────────────────────────────

/** Current then previous; empty means pay links are off everywhere (§2.2). */
export function payLinkKeysFromConfig(): Buffer[] {
  const config = useRuntimeConfig() as { payLinkSecret?: string; payLinkSecretPrevious?: string };
  return payLinkKeys(config.payLinkSecret, config.payLinkSecretPrevious);
}

export const payLinksEnabled = (): boolean => payLinkKeysFromConfig().length > 0;

/** The app's own origin, never a community's custom domain (D-112). */
export function appOrigin(): string {
  const url = String((useRuntimeConfig().public as { appUrl?: string }).appUrl || "http://localhost:3000");
  return url.replace(/\/+$/, "");
}

export const payLinkUrl = (token: string): string => payLinkUrlAt(appOrigin(), token);
export const payLinkShortUrl = (code: string): string => payLinkShortUrlAt(appOrigin(), code);
export { REUSE_MIN_LEFT_MS, type IssuedPayLink, type PayLinkSource } from "#core/shared/billing/pay-link-issue";

// ── Limits (§4, D-115) ───────────────────────────────────────────────────────

export const PAY_LINK_LIMITS = {
  bad: { max: 20, windowMs: 10 * 60_000 },
  getIp: { max: 30, windowMs: 60_000 },
  getLink: { max: 60, windowMs: 60 * 60_000 },
  quoteLink: { max: 30, windowMs: 60_000 },
  intentLink: { max: 10, windowMs: 10 * 60_000 },
  intentIp: { max: 20, windowMs: 60 * 60_000 },
  resendIp: { max: 10, windowMs: 60 * 60_000 },
  resendLink: { max: 1, windowMs: 60 * 60_000 },
  resendHousehold: { max: 3, windowMs: 24 * 60 * 60_000 },
  account: { max: 1, windowMs: 24 * 60 * 60_000 },
} as const;

/** The routes that open a link by its token (`openPayLink`). Resend has its own handle. */
export type PayLinkRoute = "get" | "quote" | "intent" | "account";

/**
 * The bad-token budget: refused tokens per IP. Checked first, before any
 * other work: once spent, every pay-link request from that IP is 429 for the
 * rest of the window. Its own map, because checking it must not spend it.
 */
const badTries = new Map<string, { count: number; resetAt: number }>();

function badBudgetSpent(ip: string, now = Date.now()): boolean {
  const b = badTries.get(ip);
  return !!b && now <= b.resetAt && b.count >= PAY_LINK_LIMITS.bad.max;
}

function spendBadBudget(ip: string, now = Date.now()): void {
  const b = badTries.get(ip);
  if (!b || now > b.resetAt) {
    badTries.set(ip, { count: 1, resetAt: now + PAY_LINK_LIMITS.bad.windowMs });
    if (badTries.size > 5000) for (const [k, v] of badTries) if (now > v.resetAt) badTries.delete(k);
    return;
  }
  b.count++;
}

/** For `/p/[code]`: the budget is spent, so the lookup is refused before any read. */
export const codeLookupRefused = (ip: string): boolean => badBudgetSpent(ip);
/** For resend: the same check, before any other work. */
export const payLinkBudgetSpent = (ip: string): boolean => badBudgetSpent(ip);
/** For `/p/[code]`: a refused code spends the same budget as a refused token. */
export const spendPayLinkBudget = (ip: string): void => spendBadBudget(ip);

/** Forget the bad-token budget (tests). */
export function resetPayLinkBudget(): void {
  badTries.clear();
}

const ipLimit = (route: PayLinkRoute, ip: string): boolean =>
  route === "get"
    ? rateLimit(`paylink-get:${ip}`, PAY_LINK_LIMITS.getIp.max, PAY_LINK_LIMITS.getIp.windowMs)
    : route === "intent"
      ? rateLimit(`paylink-intent-ip:${ip}`, PAY_LINK_LIMITS.intentIp.max, PAY_LINK_LIMITS.intentIp.windowMs)
      : true;

const linkLimit = (route: PayLinkRoute, linkId: string): boolean =>
  route === "get"
    ? rateLimit(`paylink-get-link:${linkId}`, PAY_LINK_LIMITS.getLink.max, PAY_LINK_LIMITS.getLink.windowMs)
    : route === "quote"
      ? rateLimit(`paylink-quote:${linkId}`, PAY_LINK_LIMITS.quoteLink.max, PAY_LINK_LIMITS.quoteLink.windowMs)
      : route === "intent"
        ? rateLimit(`paylink-intent:${linkId}`, PAY_LINK_LIMITS.intentLink.max, PAY_LINK_LIMITS.intentLink.windowMs)
        : true; // account: limited per household in its route (§4)

// ── Answers ──────────────────────────────────────────────────────────────────

/** Every pay-link answer (§3, S5). */
export function setPayLinkHeaders(event: H3Event): void {
  setResponseHeaders(event, {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex",
  });
}

const MESSAGES: Record<string, string> = {
  invalid: "This link isn't valid.",
  expired: "This link has expired.",
  links_off: "Paying from a link is turned off.",
  module_off: "This community doesn't take payments online.",
  demo: "Payments are turned off in the demo.",
  not_collecting: "This community isn't set up to take payments online yet.",
  rate_limited: "Too many tries. Wait a few minutes and try again.",
  card_paused: "Card payments from this link are paused for a day. Pay by bank, or sign in.",
  forbidden: "This request isn't allowed.",
  preview: "Preview: payments are turned off on this link.",
};

/** Reasons that spend the bad-token budget: a token or link nobody was given. */
const BAD_REASONS = new Set(["malformed", "bad_signature", "unknown", "revoked", "malformed_expiry"]);

export interface PayLinkLog {
  route: PayLinkRoute | string;
  ip: string;
  linkId?: string | null;
}

/**
 * `?preview=1` on a real link (spec-payments-onboarding §4.6, D-159): the pay
 * page shows the bill read only, and no route that acts for the household
 * (quote, intent, account) accepts the request.
 */
export const isPreviewRequest = (event: H3Event): boolean => getRequestURL(event).searchParams.has("preview");

export function refusePreview(event: H3Event, ctx: PayLinkLog, body?: unknown): void {
  const flagged = !!body && typeof body === "object" && "preview" in body;
  if (flagged || isPreviewRequest(event)) refusePayLink(ctx, { statusCode: 403, reason: "preview" });
}

/** One log line per outcome: the link id, the IP and the outcome. Never the token. */
export function logPayLink(ctx: PayLinkLog, outcome: string, reason?: string): void {
  console.info("[pay-link]", { route: ctx.route, outcome, ...(reason ? { reason } : {}), linkId: ctx.linkId ?? null, ip: ctx.ip });
}

/** Log, spend the budget when the token was bad, and throw the allowlisted refusal. */
export function refusePayLink(
  ctx: PayLinkLog,
  refusal: { statusCode: number; reason: string; log?: string; data?: Record<string, unknown> },
): never {
  const log = refusal.log ?? refusal.reason;
  logPayLink(ctx, "refused", log);
  if (BAD_REASONS.has(log)) spendBadBudget(ctx.ip);
  const message = MESSAGES[refusal.reason] ?? MESSAGES.invalid!;
  throw createError({ statusCode: refusal.statusCode, statusMessage: message, message, data: { reason: refusal.reason, ...(refusal.data ?? {}) } });
}

/**
 * POSTs need `Content-Type: application/json` and, when an `Origin` is sent,
 * the app's own origin (§4, S15). 403 otherwise.
 */
export function requireJsonSameOrigin(event: H3Event, ctx: PayLinkLog): void {
  const type = String(getRequestHeader(event, "content-type") ?? "").toLowerCase();
  const origin = getRequestHeader(event, "origin");
  let sameOrigin = true;
  if (origin) {
    try {
      const own = new URL(appOrigin()).origin;
      const req = getRequestURL(event).origin;
      sameOrigin = origin === own || origin === req;
    } catch {
      sameOrigin = false;
    }
  }
  if (!type.startsWith("application/json") || !sameOrigin) refusePayLink(ctx, { statusCode: 403, reason: "forbidden", log: !sameOrigin ? "foreign_origin" : "not_json" });
}

// ── Opening a link: rows 1 to 6 of §3.4 ──────────────────────────────────────

const LINK_FIELDS = [
  "id",
  "expires_at",
  "revoked_at",
  "card_failures",
  "opened_count",
  "organization.id",
  "organization.name",
  "organization.slug",
  "organization.is_demo",
  "organization.modules",
  "organization.payments_test_mode",
  "organization.payment_instructions",
  "organization.settings.logo",
  "organization.settings.colors",
  "member.id",
  "member.status",
  "member.email",
  "member.user.id",
  "member.user.email",
] as const;

export interface PayLinkOrg {
  id: string;
  name: string;
  slug: string;
  isDemo: boolean;
  modules: unknown;
  testMode: boolean;
  logoId: string | null;
  accent: string | null;
  /** The community's own words for paying another way (a check): not about anyone. */
  otherWays: string | null;
}

/**
 * What a refusal after the row read may say (§3.4 rows 5, 6, 7 and 9): the
 * community's name and slug, and its "other ways to pay". Only a well-signed,
 * unrevoked, unexpired link gets this far. Never anything about the household.
 */
export function refusalCommunity(org: PayLinkOrg): { community: { name: string; slug: string }; otherWays: string | null } {
  return { community: { name: org.name, slug: org.slug }, otherWays: org.otherWays };
}

export interface OpenPayLink {
  linkId: string;
  exp: number;
  ip: string;
  log: PayLinkLog;
  row: PayLinkRowFacts & { card_failures?: unknown; opened_count?: number | null };
  org: PayLinkOrg;
  member: { id: string; active: boolean; hasUser: boolean; emailOnFile: boolean };
}

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

function orgOf(raw: any): PayLinkOrg | null {
  if (!raw || typeof raw !== "object" || !raw.id) return null;
  const settings = raw.settings && typeof raw.settings === "object" ? raw.settings : null;
  const colors = Array.isArray(settings?.colors) ? settings.colors : [];
  const accent = typeof colors[0]?.primary === "string" && colors[0].primary.trim() ? colors[0].primary.trim() : null;
  return {
    id: String(raw.id),
    name: String(raw.name ?? ""),
    slug: String(raw.slug ?? ""),
    isDemo: raw.is_demo === true,
    modules: raw.modules ?? null,
    testMode: raw.payments_test_mode === true,
    logoId: idOf(settings?.logo),
    accent,
    otherWays: typeof raw.payment_instructions === "string" && raw.payment_instructions.trim() ? raw.payment_instructions.trim() : null,
  };
}

/** The link row with its org's gate and the household's facts: one read. Null when the row is not there. */
async function readLinkRow(linkId: string): Promise<Record<string, any> | null> {
  const read = await readItemsBatch({
    link: { collection: "pay_links", filter: { id: { _eq: linkId } }, fields: [...LINK_FIELDS], limit: 1 },
  });
  return ((read.link ?? [])[0] as Record<string, any> | undefined) ?? null;
}

/**
 * Rate limit, verify, read the row, and refuse rows 1 to 6 of §3.4 in order.
 * A bad token makes no Directus request (S13). An expired one reads the row
 * once, to say whether "Email Me a New Link" is offered.
 */
export async function openPayLink(event: H3Event, token: string | undefined, route: PayLinkRoute, now: Date = new Date()): Promise<OpenPayLink> {
  setPayLinkHeaders(event);
  const ip = clientIp(event);
  const log: PayLinkLog = { route, ip };
  if (badBudgetSpent(ip)) refusePayLink(log, { statusCode: 429, reason: "rate_limited", log: "rate_limited_bad" });
  if (!ipLimit(route, ip)) refusePayLink(log, { statusCode: 429, reason: "rate_limited" });

  // 1. Links off for the platform: no secret, or too short.
  const keys = payLinkKeysFromConfig();
  if (!keys.length) refusePayLink(log, { statusCode: 404, reason: "invalid", log: "links_off_platform" });

  // 2. The signature and the expiry, with no read.
  const verified = verifyPayToken(token, keys, now);
  if (isTokenError(verified)) {
    if (verified.error !== "expired" || !verified.linkId) refusePayLink(log, { statusCode: 404, reason: "invalid", log: verified.error });
    log.linkId = verified.linkId;
    const row = await readLinkRow(verified.linkId!).catch(() => null);
    refusePayLink(log, { statusCode: 410, reason: "expired", data: { canResend: canResend(row, now) } });
  }
  const { linkId, exp } = verified;
  log.linkId = linkId;
  if (!linkLimit(route, linkId)) refusePayLink(log, { statusCode: 429, reason: "rate_limited" });

  let raw: Record<string, any> | null;
  try {
    raw = await readLinkRow(linkId);
  } catch (e) {
    // Before the schema apply the collection is missing: links are off.
    if (schemaMissing(e)) refusePayLink(log, { statusCode: 404, reason: "invalid", log: "schema_missing" });
    throw e;
  }
  const org = orgOf(raw?.organization);
  // 3 to 6: no row or revoked, an expiry that disagrees, expired, switched off, module off.
  const gate = payLinkGate({ row: raw && org ? raw : null, tokenExp: exp, modules: org?.modules, now });
  if (gate) {
    const data =
      gate.reason === "expired"
        ? { canResend: canResend(raw, now) }
        : gate.reason === "links_off" || gate.reason === "module_off"
          ? refusalCommunity(org!)
          : undefined;
    refusePayLink(log, { statusCode: gate.statusCode, reason: gate.reason, log: gate.log, ...(data ? { data } : {}) });
  }

  const m = raw!.member && typeof raw!.member === "object" ? raw!.member : {};
  const user = m.user && typeof m.user === "object" ? m.user : null;
  return {
    linkId,
    exp,
    ip,
    log,
    row: raw as OpenPayLink["row"],
    org: org!,
    member: {
      id: String(m.id ?? idOf(raw!.member) ?? ""),
      active: m.status == null || m.status === "active",
      hasUser: !!(user?.id ?? (typeof m.user === "string" ? m.user : null)),
      emailOnFile: !!(String(user?.email ?? "").trim() || String(m.email ?? "").trim()),
    },
  };
}

/** The org's Stripe mode, from the row already read (no second read). */
export const payLinkMode = (link: OpenPayLink): StripeMode => modeOfOrg({ payments_test_mode: link.org.testMode }, isStripeLiveMode());

// ── The household's bill: rows 7 to 10 of §3.4 ───────────────────────────────

export interface LinkContext {
  ctx: PayContext;
  /** The household's current units, home first ("Unit 201"). */
  units: Array<{ id: string; label: string; home: boolean }>;
  /** Every unit the household was ever linked to, for a charge on a sold unit. */
  unitLabels: Map<string, string>;
  /** Fund id → its name. */
  fundNames: Map<string, string>;
}

/**
 * The quote's one batch for the row's household, with its units and the
 * fund names riding in it (D-107). Then QuickBooks (inside the batch, 409),
 * demo (403), not collecting (409), and a former member with nothing open
 * (404 `invalid`).
 */
export async function readLinkContext(link: OpenPayLink, opts: { now?: Date } = {}): Promise<LinkContext> {
  const orgId = link.org.id;
  const memberId = link.member.id;
  let ctx: PayContext;
  try {
    ctx = await readPayContext(orgId, memberId, {
      extra: {
        memberUnits: memberUnitsSpec(memberId),
        fundNames: {
          collection: "finance_funds",
          filter: { organization: { _eq: orgId } },
          fields: ["id", "name"],
          limit: 200,
        },
        ...(paymentOptionsOn() ? waysSpecs(orgId, { _eq: memberId }) : {}),
      },
    });
  } catch (e: any) {
    if (e?.data?.reason === "quickbooks_leads") refusePayLink(link.log, { statusCode: 409, reason: "quickbooks_leads", data: refusalCommunity(link.org) });
    // Online payment switched off: the same page as a community that isn't collecting, with its other ways.
    if (e?.data?.reason === "online_off") refusePayLink(link.log, { statusCode: 409, reason: "not_collecting", data: refusalCommunity(link.org) });
    throw e;
  }
  if (link.org.isDemo) refusePayLink(link.log, { statusCode: 403, reason: "demo" });
  if (!ctx.connectAccountId || !ctx.connectChargesEnabled) refusePayLink(link.log, { statusCode: 409, reason: "not_collecting", data: refusalCommunity(link.org) });
  if (!link.member.active && !ctx.charges.some((c) => c.remainingCents > 0)) refusePayLink(link.log, { statusCode: 404, reason: "invalid", log: "member_gone" });

  const now = opts.now ?? new Date();
  const links = ((ctx.extra?.memberUnits ?? []) as any[]).filter((l) => l.unit_id && l.status !== "archived");
  const unitLabels = new Map<string, string>(links.map((l) => [String(idOf(l.unit_id)), unitLabel(l.unit_id?.unit_number)]));
  const units = linkUnits(links, now);
  const fundNames = new Map<string, string>(((ctx.extra?.fundNames ?? []) as any[]).map((f) => [String(f.id), String(f.name ?? "")]));
  return { ctx, units, unitLabels, fundNames };
}

/** Count an open, after the answer is built (§2.7). Best-effort: a failure is logged, never thrown. */
export async function countPayLinkOpen(link: OpenPayLink, now: Date = new Date()): Promise<void> {
  try {
    await getTypedDirectus().request(
      updateItem("pay_links" as never, link.linkId, { opened_count: (Number(link.row.opened_count) || 0) + 1, last_opened_at: now.toISOString() } as never),
    );
  } catch (e: any) {
    console.warn("[pay-link] open not counted", { linkId: link.linkId, message: e?.message ?? String(e) });
  }
}

// ── Minting and reuse (§2.4, D-103) ──────────────────────────────────────────

/**
 * One link per household: the newest live link with 30 days left, or a new
 * one. One batched read and one batched create for the whole list. Null for
 * a household when links are off (no secret, `modules.pay_links` off), the
 * community is demo, at the Records level, has payments off, is QuickBooks-led
 * or has no live connected account, and for inactive or archived members.
 * Callers then use the `/payments` CTA.
 */
export async function issuePayLinks(
  orgId: string,
  memberIds: string[],
  source: PayLinkSource,
  now: Date = new Date(),
  /** The launch kit (5.3a): a longer minimum life when made, and no send counted when only drawn. */
  opts: { minLeftMs?: number; countSends?: boolean } = {},
): Promise<Map<string, IssuedPayLink | null>> {
  const ids = [...new Set(memberIds.map(String))];
  const none = new Map<string, IssuedPayLink | null>(ids.map((id) => [id, null]));
  const keys = payLinkKeysFromConfig();
  if (!keys.length || !ids.length) return none;

  let read: Record<"org" | "members" | "links", any[]>;
  // Follows who owns online payments (spec-quickbooks-push.md §6): flag off, the lead as before;
  // on, setup C issues links for its copied charges.
  let lead: boolean;
  try {
    let owners: Awaited<ReturnType<typeof readBatchWithOwners>>["owners"];
    ({ read, owners } = await readBatchWithOwners(
      readItemsBatch,
      {
        org: {
          collection: "hoa_organizations",
          filter: { id: { _eq: orgId } },
          fields: ["id", "is_demo", "modules", "stripe_connect_account_id", "connect_charges_enabled"],
          limit: 1,
        },
        members: {
          collection: "hoa_members",
          filter: { _and: [{ organization: { _eq: orgId } }, { id: { _in: ids } }] },
          fields: ["id", "status"],
          limit: ids.length,
        },
        links: livePayLinksSpec(orgId, ids, now, opts.minLeftMs),
      },
      orgId,
    ));
    lead = owners.online_payment !== "app";
  } catch (e) {
    if (schemaMissing(e)) return none;
    throw e;
  }
  if (!orgSendsPayLinks((read.org ?? [])[0], lead)) return none;

  const eligible = new Set(((read.members ?? []) as any[]).filter((m) => m.status == null || m.status === "active").map((m) => String(m.id)));
  const { links, rows, bumps } = planPayLinks({ orgId, memberIds: ids, eligible, live: (read.links ?? []) as any[], key: keys[0]!, origin: appOrigin(), source, now });
  if (rows.length) await getTypedDirectus().request(createItems("pay_links" as never, rows as never));
  // A counter: a failed bump must not stop the send.
  if (bumps.length && opts.countSends !== false) {
    await getTypedDirectus()
      .request((sdk as any).updateItemsBatch("pay_links", bumps))
      .catch((e: any) => console.warn("[pay-link] sent_count not counted", { orgId, message: e?.message ?? String(e) }));
  }
  return links;
}

// ── The button in an email (§8.1) ────────────────────────────────────────────

export interface PayCta {
  label: string;
  url: string;
  /** False: this home gets no link, and `url` is the sign-in `/payments` page. */
  linked: boolean;
}

/**
 * The pay button for each household of one send: its pay link, else today's
 * `/<slug>/payments`. One read and one write for the whole list. Never throws:
 * a link that cannot be made must not stop the email.
 */
export async function payCtasFor(org: { id: string; slug?: string | null }, memberIds: string[], source: PayLinkSource = "email"): Promise<Map<string, PayCta>> {
  const ids = [...new Set(memberIds.filter(Boolean).map(String))];
  let links = new Map<string, IssuedPayLink | null>();
  if (ids.length) {
    try {
      links = await issuePayLinks(org.id, ids, source);
    } catch (e: any) {
      console.warn("[pay-link] no links for this send", { orgId: org.id, message: e?.message ?? String(e) });
    }
  }
  const fallback = org.slug ? `${appOrigin()}/${org.slug}/payments` : "";
  return new Map(
    ids.map((id) => {
      const link = links.get(id);
      return [id, { label: "Pay Now", url: link?.url ?? fallback, linked: !!link }];
    }),
  );
}

export async function payCtaFor(org: { id: string; slug?: string | null }, memberId: string, source: PayLinkSource = "email"): Promise<PayCta> {
  return (await payCtasFor(org, [memberId], source)).get(String(memberId))!;
}

/** Only the households that got a link: what a path-based CTA adds as its `href`. */
export async function payLinkHrefs(orgId: string, memberIds: string[], source: PayLinkSource = "email"): Promise<Map<string, string>> {
  const ctas = await payCtasFor({ id: orgId }, memberIds, source);
  return new Map([...ctas].filter(([, c]) => c.linked).map(([id, c]) => [id, c.url]));
}
