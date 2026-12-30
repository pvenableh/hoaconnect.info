import { readItems, readUsers } from "@directus/sdk";
import type { HoaOrganization, BlockSetting } from "#core/types/directus";
import { resolveEmailBranding } from "./email-branding";
import { loadEmailBoard } from "./email-board";
import { emailQuickLinks } from "#core/shared/email/quick-links";
import { emailSocialLinks } from "#core/shared/email/social-links";
import { emailCallout } from "#core/shared/email/callout";
import {
  buildEmailHtml,
  buildEmailText,
  resolveEmailFonts,
  type EmailType,
  type EmailEnclosure,
} from "./email-templates-mjml";
import { resolveSender, sendOrganizationEmail, type EmailAttachment } from "./sendgrid";
import { emailComplianceSchema } from "./email-compliance";
import { scopeRecipientsToOrg } from "./org-members";
import {
  emailAllowed,
  emailMasterOn,
  allMuted,
  paymentNoticeAllowed,
  paymentNoticeMandatory,
  type NotificationCategory,
  type PaymentNoticeKind,
} from "#core/shared/notifications/preferences";
import { orgMailingAddress, recipientCompliance } from "#core/shared/email/unsubscribe";
import type { PartialVars } from "./email-partials";

/**
 * sendBrandedTransactionalEmail — one branded, per-org email to a set of
 * Directus users, reusing the SAME render path as the bulk composer
 * (resolveEmailBranding → buildEmailHtml/buildEmailText → sendOrganizationEmail).
 *
 * This is the email twin of the in-app `project-notify.ts` notifications: when a
 * milestone needs approval or a task is assigned we ping the bell AND (here)
 * send a real, on-brand email (header line, footer building photo, legal
 * copyright) so it doesn't read like a system alert. Per-org defaults
 * (`block_settings`) flow through automatically.
 *
 * Best-effort: a send failure for one recipient never throws — callers fire
 * this with `.catch(() => {})` like the rest of the notify layer.
 */

interface BrandedCta {
  /** Button label, e.g. "Review milestone". */
  label: string;
  /** Org-relative portal path, e.g. "/admin/projects" — absolutised per send. */
  path: string;
  /** An absolute address outside the portal (a receipt PDF, Stripe's page), used instead of `path`. */
  href?: string;
}

export interface BrandedTransactionalOptions {
  /** Open and click tracking on, for community mail (meeting papers, reminders, statements). Default off. */
  track?: boolean;
  organizationId: string;
  /** Directus user ids to email. */
  recipientUserIds: string[];
  subject: string;
  /** Lead line rendered bold above the body (optional). */
  heading?: string;
  /** Body paragraph(s) as HTML or plain text. */
  bodyHtml: string;
  cta?: BrandedCta;
  /** Visual treatment (header colour/icon). Defaults to "notice". */
  emailType?: EmailType;
  /** The header badge's text, in place of the type's own ("Notice"). */
  badgeLabel?: string;
  /** People with no account, by address (a member who only has an email). */
  recipientAddresses?: Array<{
    email: string;
    first_name?: string | null;
    /** Their member record: a letter names their unit from it. */
    memberId?: string | null;
    /** Given: the footer carries their own unsubscribe link, since they have no notification settings to open. */
    unsubscribeToken?: string | null;
  }>;
  /** A letter's buttons, under the board's names (the agenda, its PDF). */
  enclosures?: EmailEnclosure[];
  /** Files sent with every copy. */
  attachments?: EmailAttachment[];
  /** A user id to skip (e.g. the actor who triggered the event). */
  excludeUserId?: string | null;
  /**
   * Notification category for preference gating. When set, a recipient who has
   * opted out of this category's email (or muted everything, or turned off the
   * master email switch) is skipped. When omitted, only the master email switch
   * + global mute are honored.
   */
  category?: NotificationCategory;
  /**
   * Essential mail (Phase 5a: dues and violation reminders). Only the master
   * email switch can stop it — not the category opt-out, not the mute — and
   * its footer says it can't be unsubscribed. Bounced addresses still get
   * nothing.
   */
  essential?: boolean;
  /** A payment notice: its own switch applies, or none when it is always sent (preferences.ts). */
  notice?: PaymentNoticeKind | null;
  /**
   * A content partial in place of the notification body (the reminder-*.mjml
   * templates). Its vars gain `ctaHref` and `ctaLabel` from `cta`. `bodyHtml`
   * still makes the plain-text part.
   */
  contentPartial?: { name: string; source: string; vars: PartialVars } | null;
  /** A Reply-To per recipient, in place of the community's (support's signed reply address). */
  replyToFor?: ((userId: string) => { email: string; name?: string } | null) | null;
  /**
   * Dress the email in the community's own layout (`email_layout`: themed or classic) and its footer
   * text, as its newsletters are. Off by default, so the notices and reminders already out look as
   * they did; the meeting papers' email turns it on (docs/plan-meeting-papers.md §7).
   */
  orgLayout?: boolean;
  /**
   * Send it as a letter from the board, whatever the community's layout: the white classic page with its
   * logo, "to the attention of" the person and their unit, "Sincerely" from the board and its members by
   * name, icon links to the member pages it has on, its phone and its social pages when set. Implies `orgLayout`. The agenda and minutes email uses it.
   */
  letter?: boolean;
  /** The inbox preview line, in place of the start of the body. */
  preheader?: string;
}

type OrgRow = HoaOrganization & { settings?: BlockSetting | string | null };

/** A per-recipient Reply-To overrides the sender's; none leaves it as it was. */
const withReplyTo = (replyTo: { email: string; name?: string } | null | undefined) => (replyTo?.email ? { replyTo } : {});

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * The body of a branded notification email: optional bold heading, the body,
 * then a pill CTA. Shared with GET /api/email/preview-mjml (Phase 4), so the
 * preview is the email.
 */
export function transactionalContent(
  opts: Pick<BrandedTransactionalOptions, "heading" | "bodyHtml" | "cta">,
  ctx: { appUrl: string; slug: string; settings: BlockSetting | null }
): string {
  const ctaHtml =
    opts.cta && (opts.cta.href || (ctx.appUrl && ctx.slug))
      ? `<p style="margin:24px 0 4px"><a href="${escapeHtml(opts.cta.href || `${ctx.appUrl}/${ctx.slug}${opts.cta.path}`)}" style="display:inline-block;background:#111827;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:9999px;font-weight:600;font-size:15px">${escapeHtml(opts.cta.label)}</a></p>`
      : "";
  // The lead line is this email's heading in every sense but the tag, so it
  // takes the theme's heading face. Without this the classic and luxury display
  // fonts would go unseen in transactional mail, which never carries an <h*>.
  const fonts = resolveEmailFonts(ctx.settings);
  const headingHtml = opts.heading
    ? `<p style="font-weight:600;font-size:17px;margin:0 0 12px;font-family:${fonts.heading}">${escapeHtml(opts.heading)}</p>`
    : "";
  return `${headingHtml}${opts.bodyHtml}${ctaHtml}`;
}

/** A content partial's vars plus the CTA button's absolute, escaped href and label. */
export function partialWithCta(
  partial: BrandedTransactionalOptions["contentPartial"],
  cta: BrandedCta | undefined,
  ctx: { appUrl: string; slug: string }
): BrandedTransactionalOptions["contentPartial"] {
  if (!partial) return null;
  return {
    ...partial,
    vars: {
      ctaHref: cta && (cta.href || (ctx.appUrl && ctx.slug)) ? escapeHtml(cta.href || `${ctx.appUrl}/${ctx.slug}${cta.path}`) : "",
      ctaLabel: escapeHtml(cta?.label ?? ""),
      ...partial.vars,
    },
  };
}

/** The greeting's values: the name, and the unit for the "to the attention of" line. */
function letterValues(userId: string, firstName: string | undefined, units: Map<string, string>): Record<string, string> {
  return { ...(firstName ? { first_name: firstName } : {}), ...(units.get(userId) ? { unit: units.get(userId)! } : {}) };
}

/** The sign-off of a letter from the board: "Sincerely", the board, and its members by name. */
export function letterSign<T>(orgName: string, boardMembers: T) {
  return { salutation: "Sincerely", signature: `${orgName} Board of Directors`.trim(), boardMembers };
}

/**
 * What a letter from the board wears under its words: the member page links, the community's social
 * pages and its "we are here for you" block, on the white classic page whatever its own layout.
 */
export function letterDressing(org: object, settings: BlockSetting | null, urls: { appUrl: string; directusUrl: string }) {
  const classic = { ...(settings ?? {}), email_layout: "classic" } as BlockSetting;
  return {
    settings: classic,
    quickLinks: emailQuickLinks(org as { slug?: string | null; modules?: unknown }, urls.appUrl),
    socialLinks: emailSocialLinks((classic as { social_links?: unknown }).social_links, urls.appUrl),
    callout: emailCallout({ settings: classic, heroImage: (org as { hero?: { background_image?: unknown } | null }).hero?.background_image, directusUrl: urls.directusUrl }),
  };
}

/** A letter's sign-off (the board in office today) and each recipient's unit: two reads, however many people. Either failing leaves its line out. */
async function letterParts(admin: ReturnType<typeof getTypedDirectus>, orgId: string, orgName: string, userIds: string[], addressOf: Map<string, string> = new Map()) {
  const boardMembers = await loadEmailBoard(admin as never, orgId).catch((e) => {
    console.warn("[transactional-email] board read failed; signing without the names", e);
    return [];
  });
  const units = new Map<string, string>();
  try {
    const rows = (await admin.request(
      readItems("hoa_members", {
        filter: { organization: { _eq: orgId }, ...(addressOf.size ? { _or: [{ user: { _in: userIds } }, { id: { _in: [...addressOf.keys()] } }] } : { user: { _in: userIds } }) } as any,
        fields: ["id", "user", { units: ["is_primary_unit", "end_date", { unit_id: ["unit_number"] }] }] as any,
        limit: -1,
      })
    )) as unknown as Array<{ id: string; user?: string | { id: string } | null; units?: Array<{ is_primary_unit?: boolean | null; end_date?: string | null; unit_id?: { unit_number?: string | null } | null }> }>;
    const today = new Date().toISOString().slice(0, 10);
    for (const r of rows || []) {
      // Someone with no account is known by their address, as the send loop knows them.
      const user = addressOf.get(r.id) ?? (typeof r.user === "string" ? r.user : r.user?.id);
      const current = (r.units ?? []).filter((x) => x?.unit_id?.unit_number && !(x.end_date && x.end_date.slice(0, 10) < today));
      const unit = (current.find((x) => x.is_primary_unit) ?? current[0])?.unit_id?.unit_number;
      if (user && unit) units.set(user, String(unit));
    }
  } catch (e) {
    console.warn("[transactional-email] unit read failed; addressing without it", e);
  }
  return { units, sign: letterSign(orgName, boardMembers) };
}

/** Returns how many emails SendGrid accepted. */
export async function sendBrandedTransactionalEmail(opts: BrandedTransactionalOptions): Promise<number> {
  const asked = [...new Set((opts.recipientUserIds || []).filter(Boolean))].filter(
    (id) => id !== opts.excludeUserId
  );
  const addresses = (opts.recipientAddresses || []).filter((a) => a.email);
  if (!asked.length && !addresses.length) return 0;

  // Tenancy gate, same as `notifyUsers` and for a sharper reason: this channel
  // leaves the building. Everything below renders THIS org's branding — its
  // name, its logo, its footer photo, its legal line — so an id belonging to
  // another community produces a real, on-brand email from a community the
  // recipient has nothing to do with. A stray bell row is noise in an app; this
  // is a message in someone's inbox that cannot be taken back.
  const recipients = asked.length ? await scopeRecipientsToOrg(opts.organizationId, asked, "transactional-email") : [];
  if (!recipients.length && !addresses.length) return 0;

  const config = useRuntimeConfig();
  const appUrl = (config.public.appUrl as string) || "";
  const directusUrl = config.directus.url;
  const admin = getTypedDirectus();
  const dressed = !!(opts.orgLayout || opts.letter);

  // Org (with the settings JSON that holds the branding defaults).
  let org: OrgRow | null = null;
  try {
    const rows = (await admin.request(
      readItems("hoa_organizations", {
        filter: { id: { _eq: opts.organizationId } },
        fields: [
          "id", "name", "legal_name", "slug", "external_url", "email", "street_address", "city", "state", "zip", ...(opts.letter ? ["phone", "modules", { hero: ["background_image"] }] : []),
          { settings: ["id", { logo: ["id", "width", "height", "type"] }, "title", "header_text", "homepage_url", "footer_image", "colors", "theme", "from_name", "from_email", "email_domain_verified", ...(dressed ? ["email_layout", "email_footer_text", ...(opts.letter ? ["social_links", "email_callout", "email_callout_image"] : [])] : [])] },
        ] as any,
        limit: 1,
      })
    )) as unknown as OrgRow[];
    org = rows?.[0] || null;
  } catch (e) {
    console.warn("[transactional-email] failed to load org", e);
  }
  if (!org) return 0;

  // Recipient emails + first names + notification prefs (for opt-out gating).
  let users: Array<{
    id: string;
    email?: string | null;
    first_name?: string | null;
    notification_preferences?: Record<string, unknown> | null;
  }> = [];
  try {
    if (recipients.length) users = (await admin.request(
      readUsers({
        filter: { id: { _in: recipients } },
        fields: ["id", "email", "first_name", "notification_preferences"],
        limit: -1,
      })
    )) as typeof users;
  } catch (e) {
    console.warn("[transactional-email] failed to load recipients", e);
    return 0;
  }

  users = [...users, ...addresses.map((a) => ({ id: a.email, email: a.email, first_name: a.first_name ?? null }))];

  // Bounced addresses (Phase 3a's flag) get nothing — not even an essential
  // notice: SendGrid would drop it and count it against the sender. The opt-out
  // does not apply here; these are switched off in notification preferences.
  const bounced = new Set<string>();
  try {
    if ((await emailComplianceSchema(admin)).members) {
      const rows = (await admin.request(
        readItems("hoa_members", {
          filter: { organization: { _eq: opts.organizationId }, email_bounced: { _eq: true } } as any,
          fields: ["email"],
          limit: -1,
        })
      )) as Array<{ email?: string | null }>;
      for (const r of rows || []) if (r.email) bounced.add(r.email.trim().toLowerCase());
    }
  } catch (e) {
    console.warn("[transactional-email] bounced read failed; sending without it", e);
  }

  const sender = resolveSender(org, "transactional");
  const branding = resolveEmailBranding(org, null, { appUrl });
  const emailType: EmailType = opts.emailType || "notice";
  const slug = org.slug || "";
  // buildEmailHtml/Text want settings as an object (or null), never a string id.
  const orgForEmail = {
    ...org,
    settings: (org.settings && typeof org.settings === "object" ? org.settings : null) as BlockSetting | null,
  };
  const dressing = opts.letter ? letterDressing(org, orgForEmail.settings, { appUrl, directusUrl }) : null;
  if (dressing) orgForEmail.settings = dressing.settings;
  const letter = opts.letter ? await letterParts(admin, opts.organizationId, org.name || "", recipients, new Map(addresses.flatMap((a) => (a.memberId ? [[a.memberId, a.email] as const] : [])))) : null;
  const quickLinks = dressing?.quickLinks ?? [];
  const socialLinks = dressing?.socialLinks ?? [];
  const callout = dressing?.callout ?? null;

  const content = transactionalContent(opts, { appUrl, slug, settings: orgForEmail.settings });
  const contentPartial = partialWithCta(opts.contentPartial, opts.cta, { appUrl, slug });

  // Essential class, notification wording: these are about the recipient's own
  // work (a task, an approval) and are switched off in their notification
  // preferences, not by an unsubscribe — so the footer says that and links there.
  // An essential reminder (dues, a violation's date) says it can't be.
  const { footer: complianceFooter } = recipientCompliance({
    emailClass: "essential",
    org,
    mailingAddress: orgMailingAddress(org),
    appUrl,
    reason: opts.essential ? "reminders" : "notifications",
  });

  // A member with no account has no notification settings to open: theirs is the newsletter's footer, with their own unsubscribe link.
  const unsubscribe = new Map(
    addresses.flatMap((a) =>
      a.unsubscribeToken ? [[a.email, recipientCompliance({ emailClass: "community", org, mailingAddress: orgMailingAddress(org), appUrl, token: a.unsubscribeToken })] as const] : []
    )
  );

  let sent = 0;
  for (const u of users) {
    if (!u.email) continue;
    if (bounced.has(u.email.trim().toLowerCase())) {
      console.info(`[transactional-email] skipped ${u.id}: address bounced`);
      continue;
    }
    // Respect the member's notification preferences: the app's master email
    // switch (`_email`, not Directus's `email_notifications`) + per-category opt-out.
    const prefs = (u.notification_preferences as any) || null;
    const allowed = paymentNoticeMandatory(opts.notice)
      ? true
      : (!opts.notice || paymentNoticeAllowed(prefs, opts.notice, "email")) &&
        (opts.essential
          ? emailMasterOn(prefs)
          : opts.category
            ? emailAllowed(prefs, opts.category)
            : emailMasterOn(prefs) && !allMuted(prefs));
    if (!allowed) continue;
    const own = unsubscribe.get(u.id);
    const footer = own?.footer ?? complianceFooter;
    try {
      const recipientFirstName = u.first_name || undefined;
      const html = buildEmailHtml({
        organization: orgForEmail,
        subject: opts.subject,
        content,
        emailType,
        recipientFirstName,
        directusUrl,
        appUrl,
        headerText: branding.headerText,
        footerImage: branding.footerImage,
        homepageUrl: branding.homepageUrl,
        ...(dressed ? { footerText: branding.footerText } : {}),
        ...(opts.preheader ? { preheader: opts.preheader } : {}),
        ...(letter ? { ...letter.sign, enclosures: opts.enclosures, quickLinks, socialLinks, callout, lightOnly: true, mergeValues: letterValues(u.id, recipientFirstName, letter.units) } : {}),
        complianceFooter: footer,
        contentPartial,
        badgeLabel: opts.badgeLabel,
      });
      const text = buildEmailText({
        organization: orgForEmail,
        subject: opts.subject,
        content,
        emailType,
        recipientFirstName,
        directusUrl,
        complianceFooter: footer,
        ...(letter ? { ...letter.sign, enclosures: opts.enclosures, quickLinks, socialLinks, callout } : {}),
      });
      await sendOrganizationEmail({
        to: u.email,
        toName: u.first_name || undefined,
        subject: opts.subject,
        html,
        text,
        ...sender,
        ...(own ? { headers: own.headers } : {}),
        ...withReplyTo(opts.replyToFor?.(u.id)),
        ...(opts.attachments?.length ? { attachments: opts.attachments } : {}),
        organizationId: opts.organizationId,
        ...(opts.track ? { track: true } : {}),
      });
      sent++;
    } catch (e) {
      console.warn("[transactional-email] send failed for", u.id, e);
    }
  }
  return sent;
}
