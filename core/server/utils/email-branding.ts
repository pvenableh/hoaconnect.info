import type { HoaOrganization, BlockSetting, DirectusFile, HoaEmail } from "#core/types/directus";
import { FOOTER_TEXT_MAX } from "#core/shared/email/footer-text";

export interface ResolvedEmailBranding {
  headerText: string | null;
  footerImage: DirectusFile | string | null;
  homepageUrl: string | null;
  /** The org's own footer copy (plain text), or null. Render with `renderFooterTextHtml`. */
  footerText: string | null;
}

type OrgWithSettings = HoaOrganization & { settings?: BlockSetting | string | null };

/**
 * Resolve the email branding (custom header line, footer building photo, homepage
 * link) for a send/preview/web-view.
 *
 * Precedence: per-send override (on the email) → per-org default (block_settings).
 * Homepage falls back to the org's external site, then its resident portal URL.
 *
 * `email` is optional (preview has no saved record yet); pass per-send overrides
 * directly via `overrides` in that case.
 */
export function resolveEmailBranding(
  organization: OrgWithSettings,
  email?: Pick<HoaEmail, "header_text" | "footer_image"> | null,
  options: { appUrl?: string; overrides?: { headerText?: string | null; footerImage?: DirectusFile | string | null } } = {}
): ResolvedEmailBranding {
  const settings = (organization.settings && typeof organization.settings === "object"
    ? organization.settings
    : null) as BlockSetting | null;

  const headerText =
    options.overrides?.headerText ??
    (email?.header_text || null) ??
    (settings?.header_text || null) ??
    null;

  const footerImage =
    options.overrides?.footerImage ??
    ((email?.footer_image as DirectusFile | string | null) || null) ??
    ((settings?.footer_image as DirectusFile | string | null) || null) ??
    null;

  const portalUrl =
    organization.slug && options.appUrl ? `${options.appUrl}/${organization.slug}` : null;
  const homepageUrl = settings?.homepage_url || organization.external_url || portalUrl || null;

  const footerText = settings?.email_footer_text?.trim() || null;

  return { headerText, footerImage, homepageUrl, footerText };
}

/** Substitute {{org_name}}/{{org_legal_name}} and the older {name}/{legal_name} tokens in a header line template. */
export function applyHeaderTextTokens(
  template: string | null | undefined,
  orgName: string,
  legalName?: string | null
): string {
  if (!template) return "";
  const legal = legalName || orgName;
  return template
    .replace(/\{\{\s*org_name\s*\}\}/gi, () => orgName)
    .replace(/\{\{\s*org_legal_name\s*\}\}/gi, () => legal)
    .replace(/\{name\}/gi, () => orgName)
    .replace(/\{legal_name\}/gi, () => legal);
}

/** Slugify an email subject into a URL-friendly base (no uniqueness applied). */
export function slugifyEmailSubject(subject: string): string {
  return (subject || "email")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "email";
}

/**
 * Build a web_slug unique within an org, appending -2/-3/… on collision.
 * `taken` is the set of web_slugs already used by other emails in the org.
 */
export function buildUniqueWebSlug(subject: string, taken: Set<string>): string {
  const base = slugifyEmailSubject(subject);
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

export { FOOTER_TEXT_MAX };

const escapeHtml = (t: string) =>
  t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/**
 * The org's footer copy as email-safe HTML. Everything is escaped; the only
 * markup produced is `<br />` for line breaks and `<a>` for http(s)/mailto URLs.
 * Returns "" when empty, so callers can hide the block.
 */
export function renderFooterTextHtml(text: string | null | undefined): string {
  const trimmed = (text ?? "").replace(/\r\n?/g, "\n").trim().slice(0, FOOTER_TEXT_MAX);
  if (!trimmed) return "";
  return trimmed
    .split("\n")
    .map((line) => {
      let out = "";
      let last = 0;
      for (const m of line.matchAll(/(?:https?:\/\/|mailto:)[^\s<>"']+/gi)) {
        const url = m[0].replace(/[.,;:!?)\]]+$/, "");
        const start = m.index ?? 0;
        out += escapeHtml(line.slice(last, start));
        // The URL is escaped for the attribute and the label; its characters were already restricted above.
        out += `<a href="${escapeHtml(url)}" style="color: inherit; text-decoration: underline;">${escapeHtml(url)}</a>`;
        last = start + url.length;
      }
      return out + escapeHtml(line.slice(last));
    })
    .join("<br />");
}
