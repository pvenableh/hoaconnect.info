/**
 * POST /api/pay/resend — "Email Me a New Link" (docs/spec-pay-link.md §2.6,
 * D-105). No session. Body `{ handle }`: the expired pay-link token itself
 * (version 0x01, checked by signature), or the 15-minute handle `/p/[code]`
 * put in the expired page's URL (version 0x02, unexpired).
 *
 * A forged handle is 404 `invalid` and spends the bad-token budget. Every
 * other outcome answers the same sentence, sent or not, so the answer says
 * nothing about the household:
 *
 *   - limits (§4): `paylink-resend-ip:<ip>` 10/hour, `paylink-resend:<linkId>`
 *     1/hour, `paylink-resend-hh:<memberId>` 3/day;
 *   - the row: revoked, or expired more than 365 days ago (`canResend`);
 *   - the community: demo, links switched off, payments off, Records level,
 *     QuickBooks leads, not collecting (`issuePayLinks` answers null);
 *   - no address on file.
 *
 * The new link (minted or reused, source `email`) goes to the **address on
 * file only**: the member's account email, else `hoa_members.email`. Never to
 * one the visitor types (S16).
 */
import { z } from "zod";
import { canResend } from "#core/shared/billing/pay-link";
import { isTokenError, PAY_TOKEN_VERSION, RESEND_HANDLE_VERSION, verifyPayToken } from "#core/shared/billing/pay-link-token";
import { TEST_MODE_NOTICE } from "#core/shared/billing/stripe-mode";
import { schemaMissing } from "#core/server/utils/quickbooks";
import { sendBrandedTransactionalEmail } from "#core/server/utils/transactional-email";
import {
  issuePayLinks,
  logPayLink,
  PAY_LINK_LIMITS,
  payLinkBudgetSpent,
  payLinkKeysFromConfig,
  refusePayLink,
  requireJsonSameOrigin,
  setPayLinkHeaders,
  type PayLinkLog,
} from "#core/server/utils/pay-links";

export const RESEND_ANSWER = "If the association has an email for this home, a new link is on its way.";

const bodySchema = z.object({ handle: z.string().max(100) }).strict();

const RESEND_FIELDS = [
  "id",
  "expires_at",
  "revoked_at",
  "organization.id",
  "organization.name",
  "organization.is_demo",
  "organization.payments_test_mode",
  "member.id",
  "member.status",
  "member.email",
  "member.first_name",
  "member.user.id",
  "member.user.email",
] as const;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;

/** The link a handle names, or why not. Only a forged handle is `forged`. */
function linkOfHandle(handle: string, keys: Buffer[], now: Date): { linkId: string } | { skip: string } | { forged: string } {
  const v1 = verifyPayToken(handle, keys, now, PAY_TOKEN_VERSION);
  if (isTokenError(v1)) {
    if (v1.error === "expired" && v1.linkId) return { linkId: v1.linkId };
    if (v1.error !== "malformed") return { forged: v1.error };
  } else {
    // A link that still works needs no new one; its page shows the bill.
    return { skip: "not_expired" };
  }
  const v2 = verifyPayToken(handle, keys, now, RESEND_HANDLE_VERSION);
  if (!isTokenError(v2)) return { linkId: v2.linkId };
  if (v2.error === "expired") return { skip: "handle_expired" };
  return { forged: v2.error };
}

export default defineEventHandler(async (event) => {
  setPayLinkHeaders(event);
  const ip = clientIp(event);
  const log: PayLinkLog = { route: "resend", ip };
  const done = (outcome: string) => {
    logPayLink(log, outcome === "sent" ? "sent" : "skipped", outcome === "sent" ? undefined : outcome);
    return { message: RESEND_ANSWER };
  };

  if (payLinkBudgetSpent(ip)) refusePayLink(log, { statusCode: 429, reason: "rate_limited", log: "rate_limited_bad" });
  requireJsonSameOrigin(event, log);
  const parsed = bodySchema.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: "Validation failed", data: { reason: "invalid_body" } });

  const keys = payLinkKeysFromConfig();
  if (!keys.length) return done("links_off_platform");
  const now = new Date();
  const named = linkOfHandle(parsed.data.handle, keys, now);
  if ("forged" in named) refusePayLink(log, { statusCode: 404, reason: "invalid", log: named.forged });
  // After the signature check: a forged handle is always 404 and spends the bad budget.
  if (!rateLimit(`paylink-resend-ip:${ip}`, PAY_LINK_LIMITS.resendIp.max, PAY_LINK_LIMITS.resendIp.windowMs)) return done("rate_limited");
  if ("skip" in named) return done(named.skip);
  log.linkId = named.linkId;
  if (!rateLimit(`paylink-resend:${named.linkId}`, PAY_LINK_LIMITS.resendLink.max, PAY_LINK_LIMITS.resendLink.windowMs)) return done("rate_limited");

  let row: Record<string, any> | null;
  try {
    const read = await readItemsBatch({
      link: { collection: "pay_links", filter: { id: { _eq: named.linkId } }, fields: [...RESEND_FIELDS], limit: 1 },
    });
    row = ((read.link ?? [])[0] as Record<string, any> | undefined) ?? null;
  } catch (e) {
    if (schemaMissing(e)) return done("schema_missing");
    throw e;
  }
  if (!row) return done("unknown");
  if (!canResend(row as never, now)) return done(row.revoked_at ? "revoked" : "too_old");
  const org = row.organization && typeof row.organization === "object" ? row.organization : null;
  const member = row.member && typeof row.member === "object" ? row.member : null;
  const orgId = idOf(org);
  const memberId = idOf(member);
  if (!org || !orgId || !memberId) return done("unknown");
  if (org.is_demo === true) return done("demo");
  if (!rateLimit(`paylink-resend-hh:${memberId}`, PAY_LINK_LIMITS.resendHousehold.max, PAY_LINK_LIMITS.resendHousehold.windowMs)) return done("rate_limited");

  const user = member!.user && typeof member!.user === "object" ? member!.user : null;
  const userId = idOf(member!.user);
  const userEmail = String(user?.email ?? "").trim();
  const memberEmail = String(member!.email ?? "").trim();
  if (!(userId && userEmail) && !memberEmail) return done("no_address");

  const link = (await issuePayLinks(orgId, [memberId], "email", now)).get(memberId) ?? null;
  if (!link) return done("links_unavailable");

  const testMode = org.payments_test_mode === true;
  const orgName = String(org.name ?? "").trim() || "your association";
  const expires = new Date(link.expiresAt).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  try {
    await sendBrandedTransactionalEmail({
      organizationId: orgId,
      // The account's own address when there is one, else the roster's: never a typed one.
      recipientUserIds: userId && userEmail ? [userId] : [],
      recipientAddresses: userId && userEmail ? [] : [{ email: memberEmail, first_name: member!.first_name ?? null }],
      subject: testMode ? `Your new link to pay ${orgName} (test mode)` : `Your new link to pay ${orgName}`,
      heading: "Here is your new payment link.",
      bodyHtml: [
        testMode ? `<p>${TEST_MODE_NOTICE}</p>` : "",
        `<p>Someone asked for a new link to pay what this home owes ${esc(orgName)}. It works until ${expires}. You don't need to sign in.</p>`,
        `<p>Or go to ${esc(link.shortUrl)}</p>`,
        "<p>If you didn't ask for this, you can ignore it.</p>",
      ].join(""),
      cta: { label: "View and Pay", path: "", href: link.url },
      essential: true,
    });
  } catch (e) {
    console.error("[pay-link] resend email failed:", e);
    return done("send_failed");
  }
  return done("sent");
});
