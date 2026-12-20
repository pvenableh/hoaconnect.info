import mjml2html from "mjml";
import type {
  HoaOrganization,
  BlockSetting,
  DirectusFile,
} from "#core/types/directus";
import { contrastRatio, MIN_LINK_CONTRAST, onColor, pickLinkColor, prefersLightText } from "#core/shared/color-contrast";
import { defaultSalutations, MERGE_FIELD_BY_KEY } from "#core/shared/email/merge-fields";
import { formatBoardTitle, boardIconGlyph, boardRows } from "#core/shared/email/board";
import type { EmailQuickLink } from "#core/shared/email/quick-links";
import type { EmailSocialLink } from "#core/shared/email/social-links";
import type { EmailCallout } from "#core/shared/email/callout";
import { applyMergeFields } from "./email-merge";
import { applyHeaderTextTokens, renderFooterTextHtml } from "./email-branding";
import { CLASSIC_PARTIALS, composeEmail, fillPartial, PARTIALS, type PartialVars } from "./email-partials";
import orgEmailMjml from "../emails/org-email.mjml";

export type EmailType =
  | "basic"
  | "alert"
  | "newsletter"
  | "announcement"
  | "reminder"
  | "notice";

interface BoardMemberInfo {
  name: string;
  title: string;
  icon?: string;
}

/** A button under the board's names in a letter. */
export interface EmailEnclosure {
  label: string;
  href: string;
}

interface EmailTemplateOptions {
  organization: HoaOrganization & {
    settings?: BlockSetting | null;
  };
  subject: string;
  /** The email's subtitle, shown under the title in the body. */
  subtitle?: string | null;
  content: string;
  emailType: EmailType;
  greeting?: string;
  salutation?: string;
  boardMembers?: BoardMemberInfo[];
  recipientName?: string;
  recipientFirstName?: string;
  /** Merge values for this recipient (or sample values); the greeting merges with the same ones as the body. */
  mergeValues?: Record<string, string>;
  directusUrl: string;
  emailId?: string;
  appUrl?: string;
  /** Custom line under the logo, e.g. "Official Communication of {name}". Supports {name}/{legal_name}. */
  headerText?: string | null;
  /** Building-photo file (id or object) shown full-width in the footer. */
  footerImage?: DirectusFile | string | null;
  /** Homepage link shown in the footer. */
  homepageUrl?: string | null;
  /** The org's own footer copy (plain text; escaped and auto-linked when rendered). */
  footerText?: string | null;
  /** Friendly public web-view URL for the "open in browser" banner (overrides the /api/email/view fallback). */
  webViewUrl?: string | null;
  /**
   * The class footer (core/shared/email/unsubscribe.ts `recipientCompliance`):
   * Unsubscribe · Preferences · the org's address on community mail, the
   * can't-be-unsubscribed line on essential. Rendered last in the bottom footer.
   */
  complianceFooter?: { html: string; text: string } | null;
  /**
   * A content partial in place of org-email (Phase 5a: the reminder-*.mjml
   * templates). It gets org-email's slot vars (bodyPadding, greeting,
   * greetingPadding) plus headingFont, accentColor, buttonBg and buttonColor,
   * then its own `vars` (escaped by the caller). `content` stays the source of
   * the plain-text part and the preheader.
   */
  contentPartial?: { name: string; source: string; vars: PartialVars } | null;
  /** The header badge's text, in place of the email type's own ("Notice", "Reminder"). */
  badgeLabel?: string | null;
  /** The name under the closing, in place of the org's ("Lenox Plaza Association Board of Directors"). Classic layout and the text part. */
  signature?: string | null;
  /** Icon links into the app, above the contact line. Classic layout and the text part. */
  quickLinks?: EmailQuickLink[];
  /** A letter's buttons under the board's names: the papers it carries. The first is the main one. */
  enclosures?: EmailEnclosure[];
  /** The community's social pages as icons, under the contact line. Classic layout and the text part. */
  socialLinks?: EmailSocialLink[];
  /** "We are here for you", over a photo or a colour, below the board's names and the icon links. Classic layout and the text part. */
  callout?: EmailCallout | null;
  /** The inbox preview line (plain text), in place of the start of `content`. */
  preheader?: string | null;
  /** Classic layout: ask the mail app not to recolour the page in dark mode. */
  lightOnly?: boolean; // set for a letter from the board
  /** Classic layout: with no logo, the community's icon beside its name in the header (the launch email). */
  headerIcon?: boolean;
}

// Email type configurations with colors and styling.
// These are the platform-default palettes, used when an org has not set brand
// colours (`block_settings.colors`). Orgs with a palette get their own chrome
// via resolveEmailTypeStyle() below.
const emailTypeStyles: Record<
  EmailType,
  { headerBg: string; accentColor: string; icon: string; label: string }
> = {
  basic: {
    headerBg: "#ffffff",
    accentColor: "#3b82f6",
    icon: "✉️",
    label: "",
  },
  alert: {
    headerBg: "#7f1d1d",
    accentColor: "#ef4444",
    icon: "🚨",
    label: "Alert",
  },
  newsletter: {
    headerBg: "#1e3a5f",
    accentColor: "#0ea5e9",
    icon: "📰",
    label: "Newsletter",
  },
  announcement: {
    headerBg: "#7c2d12",
    accentColor: "#f97316",
    icon: "📢",
    label: "Announcement",
  },
  reminder: {
    headerBg: "#713f12",
    accentColor: "#eab308",
    icon: "⏰",
    label: "Reminder",
  },
  notice: {
    headerBg: "#14532d",
    accentColor: "#22c55e",
    icon: "📋",
    label: "Notice",
  },
};

/**
 * The style buildEmailHtml renders with — the type palette plus the text
 * colours that sit on top of it. The text colours exist so an org-supplied
 * light palette can flip its overlay text dark; the platform defaults keep the
 * exact literals the template has always used.
 */
export interface ResolvedEmailTypeStyle {
  headerBg: string;
  accentColor: string;
  icon: string;
  label: string;
  /** Org name in the header band when there is no logo. */
  headerTextColor: string;
  /** The custom header line under the logo. */
  headerSubTextColor: string;
  /** Address / email / homepage link in the bottom band. */
  footerTextColor: string;
  /** Text inside the type badge pill. */
  badgeTextColor: string;
}

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/** Accept only literal hex colours — these land unescaped in inline styles. */
function normalizeHexColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  return HEX_COLOR_RE.test(v) ? v : null;
}

/** Expand `#abc` to `#aabbcc` so colours can be compared literally. */
function expandHexColor(hex: string): string {
  const h = hex.slice(1);
  return h.length === 3
    ? `#${h.split("").map((c) => c + c).join("")}`.toLowerCase()
    : `#${h}`.toLowerCase();
}

/** Is this colour pure white? (i.e. a band a white logo plate would vanish into) */
function isWhiteColor(hex: string): boolean {
  return expandHexColor(hex) === "#ffffff";
}

/**
 * Is white text the legible choice on this colour? WCAG contrast against white
 * and against the ink (core/shared/color-contrast.ts) — Phase 4 replaced the
 * YIQ guess, which put white on mid-tone yellows and oranges.
 */
/** `preferred` when it reads on `bg` at 4.5:1, else white or ink, whichever reads better. */
function readableOn(bg: string, preferred: string): string {
  const ratio = contrastRatio(bg, preferred);
  return ratio != null && ratio >= MIN_LINK_CONTRAST ? preferred : onColor(bg);
}

/**
 * One board member the way 1033's SendGrid template drew it: the name in
 * 10px bold capitals with wide tracking, the icon right after it, the title
 * under it at 7px. Shared by the email and the web view.
 */
function boardMemberInner(glyph: string, name: string, title: string): string {
  return `<p style="margin:0;letter-spacing:0.25em;font-weight:700;text-transform:uppercase;">${escapeText(name)}${glyph ? `<span style="padding-left:4px;font-size:13px;">${glyph}</span>` : ""}<span style="display:block;font-size:7px;line-height:12px;">${escapeText(title)}</span></p>`;
}

function isDarkColor(hex: string): boolean {
  return prefersLightText(hex);
}

/**
 * Resolve the visual style for an email type, honouring the org's brand
 * palette (`block_settings.colors[0]`) when one is set.
 *
 * The deliberate division of labour once colour becomes org-driven:
 * - The header/footer bands are BRAND — they take the org's primary colour,
 *   the same way the logo and header line are the org's, not the platform's.
 * - The badge pill's icon + label are SEMANTIC and never change: 🚨 ALERT
 *   still says alert whatever the palette.
 * - The pill colour is brand (org accent) for every type EXCEPT alert, which
 *   keeps its red — urgency must survive a soft brand palette.
 * - `basic` stays brand-neutral white by design; it never had type chrome.
 *
 * An org with no palette gets the platform defaults byte-for-byte.
 */
export function resolveEmailTypeStyle(
  emailType: EmailType,
  settings?: BlockSetting | null
): ResolvedEmailTypeStyle {
  const base = emailTypeStyles[emailType];
  const fallback: ResolvedEmailTypeStyle = {
    ...base,
    headerTextColor: "#ffffff",
    headerSubTextColor: "#e5e7eb",
    footerTextColor: "#9ca3af",
    badgeTextColor: "#ffffff",
  };
  if (emailType === "basic") return fallback;

  const palette = Array.isArray(settings?.colors) ? settings?.colors[0] : null;
  const primary = normalizeHexColor(palette?.primary);
  const accent = normalizeHexColor(palette?.accent);
  if (!primary && !accent) return fallback;

  const headerBg = primary ?? base.headerBg;
  const accentColor =
    emailType === "alert" ? base.accentColor : accent ?? primary ?? base.accentColor;
  const headerIsDark = isDarkColor(headerBg);
  return {
    ...base,
    headerBg,
    accentColor,
    headerTextColor: headerIsDark ? "#ffffff" : "#1f2937",
    headerSubTextColor: headerIsDark ? "#e5e7eb" : "#4b5563",
    footerTextColor: headerIsDark ? "#9ca3af" : "#4b5563",
    // Alert's red is semantic, not brand: its label stays the platform's white.
    badgeTextColor: emailType === "alert" || isDarkColor(accentColor) ? "#ffffff" : "#1f2937",
  };
}

/**
 * The stack every email used before typography became per-org. It is still what
 * an org with no theme gets, byte for byte.
 */
const DEFAULT_FONT_STACK =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

export interface ResolvedEmailFonts {
  /** CSS stack for the org name and any heading in the body. */
  heading: string;
  /** CSS stack for everything else. */
  body: string;
  /** Google Fonts to request via <mj-font>; empty for the default pairing. */
  webFonts: Array<{ name: string; href: string }>;
}

const googleFont = (family: string, spec: string) => ({
  name: family,
  href: `https://fonts.googleapis.com/css2?family=${spec}&display=swap`,
});

/**
 * Typography per org, keyed on the theme it already chose in branding settings.
 *
 * ⚠️ Email typography is not web typography. Apple Mail (Mac + iOS), Outlook for
 * Mac, Samsung Mail and Thunderbird load a linked web font; **Gmail on every
 * platform, Outlook on Windows, Outlook.com and Yahoo strip it** and resolve the
 * rest of the stack. So each pairing names a real, installed-everywhere face
 * behind the web font, and NOTHING may depend on the web font arriving —
 * these are the same faces the theme uses on the web, degrading to their
 * nearest system relative rather than to whatever the client picks.
 *
 * Deliberately NOT using a blanket `<!--[if mso]>* { font-family }` override:
 * it would flatten the heading/body distinction in Outlook. Word falls through
 * a properly quoted stack on its own, and every stack below ends in Georgia or
 * Arial, so Outlook lands on a real face without help.
 *
 * An org with no theme keeps `DEFAULT_FONT_STACK` and requests no web font.
 */
export function resolveEmailFonts(settings?: BlockSetting | null): ResolvedEmailFonts {
  // `BlockSetting["theme"]` is generated as `"classic" | "modern"`, but the
  // column really holds "luxury" too (605 Lincoln is on it, and the branding
  // form offers it). Widen at the boundary rather than switch on a type that
  // is narrower than the data.
  const theme = (settings?.theme as string | null | undefined) ?? null;
  switch (theme) {
    case "classic":
      // Bauer Bodoni + Proxima Nova on the web. Playfair keeps the editorial
      // voice but survives 20px on a low-DPI screen, where a true Didone's
      // hairlines break up; Mulish is the closest free relative to Proxima and
      // has genuine light weights.
      return {
        heading: "'Playfair Display', Georgia, 'Times New Roman', Times, serif",
        body: `Mulish, ${DEFAULT_FONT_STACK}`,
        webFonts: [
          googleFont("Playfair Display", "Playfair+Display:wght@500;600"),
          googleFont("Mulish", "Mulish:wght@300;400;600"),
        ],
      };
    case "modern":
      // Proxima Nova throughout on the web. Inter was drawn as a San Francisco
      // analogue, and the fallback here is already -apple-system — so the gap
      // between web font and fallback is nearly invisible.
      return {
        heading: `Inter, ${DEFAULT_FONT_STACK}`,
        body: `Inter, ${DEFAULT_FONT_STACK}`,
        webFonts: [googleFont("Inter", "Inter:wght@400;500;600")],
      };
    case "luxury":
      // The literal Didone, paired with a Futura relative for the body.
      return {
        heading: "'Bodoni Moda', Georgia, 'Times New Roman', Times, serif",
        body: `Jost, ${DEFAULT_FONT_STACK}`,
        webFonts: [
          googleFont("Bodoni Moda", "Bodoni+Moda:opsz,wght@6..96,500;6..96,600"),
          googleFont("Jost", "Jost:wght@300;400;500"),
        ],
      };
    default:
      return { heading: DEFAULT_FONT_STACK, body: DEFAULT_FONT_STACK, webFonts: [] };
  }
}

/**
 * Get the default greeting template for an organization
 */
export function getDefaultGreeting(_orgName: string): string {
  return `Hello {{first_name}},`;
}

/**
 * Merge a greeting with the same values as the body. A greeting that already
 * ends in `,` `:` `!` or `.` is complete: its tags are merged and no name is
 * appended ("Hello Lenox Residents," stays as written). A bare greeting
 * ("Hello") becomes "Hello {{first_name}}," so it still reads "Hello Jordan,";
 * one with tags and no closing punctuation is merged as written. An empty
 * first name uses the registry fallback ("neighbor").
 */
export function mergeGreeting(greeting: string, values: Record<string, string>): string {
  const text = (greeting ?? "").trim();
  if (!text) return "";
  const complete = /[,:!.]$/.test(text);
  const template = complete || /\{\{/.test(text) ? text : `${text} {{first_name}},`;
  return applyMergeFields(template, values);
}

/**
 * The sign-off block, one source for the email, its plain text and the web
 * view: the closing ("Sincerely,") and the signature line (the org's name).
 * A closing the author already punctuated gets no second comma.
 */
export function signatureLines(salutation: string, orgName: string): { closing: string; signature: string } {
  const text = (salutation ?? "").trim();
  return { closing: /[,:;!?.]$/.test(text) ? text : `${text},`, signature: orgName };
}

/** The © line's legal name, ended with exactly one period ("Inc." stays "Inc."). */
function legalNameSentence(legalName: string): string {
  const text = legalName.trim();
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

function escapeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function processGreeting(greetingTemplate: string, values: Record<string, string>): string {
  return mergeGreeting(greetingTemplate, values);
}

/** The values a greeting merges with: the caller's merge values, else just the first name. */
function greetingValues(options: Pick<EmailTemplateOptions, "mergeValues" | "recipientFirstName">): Record<string, string> {
  return options.mergeValues ?? (options.recipientFirstName ? { first_name: options.recipientFirstName } : {});
}

/**
 * Get the logo URL from organization settings
 */
function getLogoUrl(
  organization: EmailTemplateOptions["organization"],
  directusUrl: string,
  /**
   * Optional height cap. Without it the asset is only width-constrained, which
   * is right for a wordmark but renders an app-icon-shaped upload as a 200px
   * square. Constraining the BITMAP (rather than styling the `<img>`) is what
   * makes the cap hold in Outlook, which ignores `max-height`.
   */
  maxHeight?: number
): string | null {
  const settings = organization.settings as BlockSetting | undefined;
  if (!settings?.logo) return null;

  const logoId =
    typeof settings.logo === "string"
      ? settings.logo
      : (settings.logo as DirectusFile)?.id;
  if (!logoId) return null;

  const height = maxHeight ? `&height=${maxHeight}` : "";
  return `${directusUrl}/assets/${logoId}?width=200${height}&format=png&fit=inside&quality=80`;
}

// ── Brand variables for the partials (Phase 4) ─────────────────────────────

/** Logo sizing: 50 px tall, at most 240 px wide, never enlarged. */
export const LOGO_MAX_HEIGHT = 50;
export const LOGO_MAX_WIDTH = 240;

/** The logo's display box from its Directus file metadata; null when the dimensions aren't known. */
export function logoBox(file: unknown): { width: number; height: number } | null {
  const f = file && typeof file === "object" ? (file as { width?: unknown; height?: unknown }) : null;
  const w = Number(f?.width);
  const h = Number(f?.height);
  if (!(w > 0 && h > 0)) return null;
  const scale = Math.min(1, LOGO_MAX_HEIGHT / h, LOGO_MAX_WIDTH / w);
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

export interface BrandVars {
  [k: string]: string;
  /** The header band: the org's brand colour, white for `basic`. */
  headerBandBg: string;
  brandColor: string;
  /** The type pill's colour, and the legible label colour on it (core/shared/color-contrast.ts). */
  accentColor: string;
  brandOnColor: string;
  logoUrl: string;
  logoImg: string;
  plateTd: string;
}

/**
 * What the header partial needs to dress an email in the org's brand.
 *
 * The logo lockup: an org's logo is whatever they uploaded, and it lands on a
 * coloured band we choose (1033's is an opaque white square, 605's a grey
 * wordmark on a grey band). So the logo sits on a white plate whenever the band
 * is not already white — one requirement an org can meet: it must read on
 * white. Hand-rolled rather than `mj-image`, whose container colour would paint
 * the full column width; the nested centred table is what Outlook needs.
 *
 * Size: when the file's dimensions are known (the email paths read
 * `settings.logo` as { id, width, height }), the logo is 50 px tall and at most
 * 240 px wide, with explicit width/height (Outlook ignores max-height) and the
 * bitmap fetched at 2× for sharp screens. Without them, the pre-Phase-4
 * lockup: the bitmap capped to 200×120 by the asset URL, natural size.
 */
export function brandVars(
  organization: EmailTemplateOptions["organization"],
  emailType: EmailType,
  directusUrl: string
): BrandVars {
  const isBasic = emailType === "basic";
  const style = resolveEmailTypeStyle(emailType, organization.settings ?? null);
  const orgName = organization.name || "Organization";
  const settings = organization.settings as BlockSetting | undefined;
  const logoFile = settings?.logo;
  const logoId = typeof logoFile === "string" ? logoFile : (logoFile as DirectusFile | undefined)?.id;
  const box = logoId ? logoBox(logoFile) : null;

  let logoUrl = "";
  let logoImg = "";
  if (logoId && box) {
    logoUrl = `${directusUrl}/assets/${logoId}?width=${box.width * 2}&height=${box.height * 2}&format=png&fit=inside&quality=80`;
    logoImg = `<img src="${logoUrl}" alt="${orgName}" width="${box.width}" height="${box.height}" style="border:0;display:block;outline:none;text-decoration:none;width:${box.width}px;height:${box.height}px;" />`;
  } else if (logoId) {
    logoUrl = getLogoUrl(organization, directusUrl, 120) || "";
    logoImg = `<img src="${logoUrl}" alt="${orgName}" style="border:0;display:block;outline:none;text-decoration:none;height:auto;max-width:200px;" />`;
  }

  const headerBandBg = isBasic ? "#ffffff" : style.headerBg;
  const plateTd = !isWhiteColor(headerBandBg)
    ? `bgcolor="#ffffff" style="background-color:#ffffff;border-radius:8px;padding:14px 20px;text-align:center;"`
    : `style="text-align:center;"`;

  return {
    headerBandBg,
    brandColor: style.headerBg,
    accentColor: style.accentColor,
    brandOnColor: style.badgeTextColor,
    logoUrl,
    logoImg,
    plateTd,
  };
}

/**
 * Build a Directus asset URL for any file reference (id string or file object).
 */
function getFileUrl(
  file: DirectusFile | string | null | undefined,
  directusUrl: string,
  query = ""
): string | null {
  if (!file) return null;
  const id = typeof file === "string" ? file : file?.id;
  if (!id) return null;
  return `${directusUrl}/assets/${id}${query ? `?${query}` : ""}`;
}

/**
 * Resolve a header line template, substituting {name} / {legal_name}.
 * Returns null/empty when no template is provided.
 */
function processHeaderText(
  template: string | null | undefined,
  orgName: string,
  legalName?: string | null
): string {
  if (!template) return "";
  return applyHeaderTextTokens(template, orgName, legalName);
}

/**
 * Format board member title for display
 */
function formatTitle(title: string): string {
  return formatBoardTitle(title);
}

/**
 * Check if content appears to be HTML
 */
function isHtmlContent(content: string): boolean {
  const hasHtml = /<(p|div|span|strong|em|h[1-6]|ul|ol|li|br|a|blockquote|img|table|tr|td|th)[^>]*>/i.test(
    content
  );
  console.log(`[MJML] isHtmlContent check: ${hasHtml}, content preview: "${content.substring(0, 200)}..."`);
  return hasHtml;
}

/** Link colour for an org with no brand palette (the platform's default accent). */
const DEFAULT_LINK_COLOR = "#3b82f6";
/** A letter from the board with no readable brand colour: its own text colour, not the platform's blue. */
const LETTER_INK = "#333333";

/**
 * The org's email layout: `block_settings.email_layout`. 'classic' is a plain
 * white page after 1033 Lenox's legacy template; anything else is 'themed',
 * the branded bands.
 */
export function isClassicLayout(settings: BlockSetting | null | undefined): boolean {
  return (settings as { email_layout?: string | null } | null | undefined)?.email_layout === "classic";
}

/** The body sits on white in the email and on the web page. */
const BODY_BACKGROUND = "#ffffff";

/**
 * Link colour for a message body: the org accent if it has 4.5:1 contrast on
 * the body background, else the org primary if that does, else the default
 * blue (core/shared/color-contrast.ts `pickLinkColor`).
 */
export function resolveLinkColor(emailType: EmailType, settings?: BlockSetting | null, fallback = DEFAULT_LINK_COLOR): string {
  const palette = Array.isArray(settings?.colors) ? settings?.colors[0] : null;
  return pickLinkColor(
    {
      accent: resolveEmailTypeStyle(emailType, settings ?? null).accentColor,
      primary: normalizeHexColor(palette?.primary),
    },
    BODY_BACKGROUND,
    fallback
  );
}

const escapeHtml = (v: string) =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * "To the attention of {first_name} @ unit {unit}" for one recipient, or "" when
 * there is no real first name (none, or only the registry fallback) — and for
 * the shared web view, which passes no values. The unit part is left out
 * when there is no unit.
 */
export function attentionLineHtml(values: Record<string, string> | undefined): string {
  const first = (values?.first_name ?? "").trim();
  const fallback = MERGE_FIELD_BY_KEY.get("first_name")?.fallback ?? "";
  if (!first || first.toLowerCase() === fallback.toLowerCase()) return "";
  const unit = (values?.unit || values?.unit_number || "").trim();
  return `To the attention of <strong>${escapeHtml(first)}</strong>${unit ? ` @ unit <strong>${escapeHtml(unit)}</strong>` : ""}`;
}

/**
 * Process HTML content for email compatibility
 * Handles tables, blockquotes, links, and images for proper MJML rendering
 */
export function processHtmlForEmail(content: string, headingFont?: string, linkColor: string = DEFAULT_LINK_COLOR, classic = false): string {
  // Appended to every h1-h6 inline style. Empty when no font is passed, which
  // is what keeps an unthemed org's output byte-identical.
  const headingCss = headingFont ? ` font-family: ${headingFont};` : "";
  let processed = content;

  // Add email-safe inline styles to links
  processed = processed.replace(
    /<a\s+([^>]*?)href=["']([^"']+)["']([^>]*?)>/gi,
    (match, before, href, after) => {
      // A link that already says how it is decorated (the CTA button's
      // text-decoration:none) keeps it: appending the underline would win.
      if (/text-decoration/i.test(before + after)) return match;
      // Check if style already exists
      const hasStyle = /style=/i.test(before + after);
      const linkStyle = `color: ${linkColor}; text-decoration: underline; overflow-wrap: anywhere; word-break: break-word;`;
      if (hasStyle) {
        // Append to existing style
        return match.replace(/style=["']([^"']*)["']/i, `style="$1 ${linkStyle}"`);
      }
      return `<a ${before}href="${href}" style="${linkStyle}"${after}>`;
    }
  );

  // Style blockquotes for email
  processed = processed.replace(
    /<blockquote([^>]*)>/gi,
    '<blockquote$1 style="margin: 16px 0; padding: 12px 20px; border-left: 4px solid #3b82f6; background-color: #f3f4f6; color: #4b5563; font-style: italic;">'
  );

  // Style tables for email compatibility
  processed = processed.replace(
    /<table([^>]*)>/gi,
    '<table$1 style="width: 100%; border-collapse: collapse; margin: 16px 0;">'
  );
  processed = processed.replace(
    /<th([^>]*)>/gi,
    '<th$1 style="border: 1px solid #d1d5db; padding: 12px; background-color: #f9fafb; font-weight: 600; text-align: left;">'
  );
  processed = processed.replace(
    /<td([^>]*)>/gi,
    '<td$1 style="border: 1px solid #d1d5db; padding: 12px;">'
  );
  processed = processed.replace(
    /<tr([^>]*)>/gi,
    '<tr$1 style="border-bottom: 1px solid #e5e7eb;">'
  );

  // BODY RHYTHM (one for the email and the web view; both run this function):
  //   paragraph  one 16px gap (padding-bottom only, margin 0: never both)
  //   list       0 above (the paragraph above gives the gap), 12px below,
  //              32px indent so markers sit inside the column
  //   list item  4px apart (margin-bottom only)
  //   nested     4px above, 24px indent, items 4px apart
  //   a trailing <br> inside an <li> is dropped (it printed a blank line)
  processed = processed.replace(/(?:<br\s*\/?>\s*)+<\/li>/gi, "</li>");
  // CLASSIC rhythm (1033's legacy template): paragraphs and lists keep the
  // browser's 13px margins, lists indent 40px, items are flush.
  const listStyle = (nested: boolean) =>
    classic
      ? nested ? "margin: 0; padding-left: 40px;" : "margin: 13px 0; padding-left: 40px;"
      : nested ? "margin: 4px 0 0 0; padding-left: 24px;" : "margin: 0 0 12px 0; padding-left: 32px;";
  let listDepth = 0;
  processed = processed.replace(/<(\/?)(ul|ol)([^>]*)>/gi, (_m, close, tag, attrs) => {
    if (close) {
      listDepth = Math.max(0, listDepth - 1);
      return `</${tag}>`;
    }
    const nested = listDepth > 0;
    listDepth++;
    return `<${tag}${attrs} style="${listStyle(nested)}">`;
  });
  processed = processed.replace(
    /<li([^>]*)>/gi,
    classic ? '<li$1 style="margin: 0;">' : '<li$1 style="margin: 0 0 4px 0;">'
  );

  if (classic) {
    // Headings in the body: one quiet size, no extra padding.
    processed = processed.replace(
      /<h([1-6])([^>]*)>/gi,
      `<h$1$2 style="margin: 13px 0; font-size: 15px; font-weight: 700; color: #333333; line-height: 1.4;${headingCss}">`
    );
    return processed.replace(/<p(\s[^>]*|)>/gi, '<p$1 style="margin: 13px 0;">');
  }

  // Style headings for email - with bottom padding as requested
  processed = processed.replace(
    /<h1([^>]*)>/gi,
    `<h1$1 style="margin: 0; padding: 0 0 20px 0; font-size: 28px; font-weight: 700; color: #111827; line-height: 1.3;${headingCss}">`
  );
  processed = processed.replace(
    /<h2([^>]*)>/gi,
    `<h2$1 style="margin: 0; padding: 0 0 18px 0; font-size: 24px; font-weight: 600; color: #1f2937; line-height: 1.3;${headingCss}">`
  );
  processed = processed.replace(
    /<h3([^>]*)>/gi,
    `<h3$1 style="margin: 0; padding: 0 0 16px 0; font-size: 20px; font-weight: 600; color: #374151; line-height: 1.4;${headingCss}">`
  );
  processed = processed.replace(
    /<h4([^>]*)>/gi,
    `<h4$1 style="margin: 0; padding: 0 0 14px 0; font-size: 18px; font-weight: 600; color: #374151; line-height: 1.4;${headingCss}">`
  );
  processed = processed.replace(
    /<h5([^>]*)>/gi,
    `<h5$1 style="margin: 0; padding: 0 0 12px 0; font-size: 16px; font-weight: 600; color: #4b5563; line-height: 1.4;${headingCss}">`
  );
  processed = processed.replace(
    /<h6([^>]*)>/gi,
    `<h6$1 style="margin: 0; padding: 0 0 10px 0; font-size: 14px; font-weight: 600; color: #4b5563; line-height: 1.4;${headingCss}">`
  );

  // Style paragraphs for email - with bottom padding as requested
  processed = processed.replace(
    /<p([^>]*)>/gi,
    '<p$1 style="margin: 0; padding: 0 0 16px 0; line-height: 1.6;">'
  );

  return processed;
}

/**
 * Convert HTML content from Tiptap editor to MJML-safe content
 * This processes the content and wraps it properly for MJML
 */
function processContentForMjml(content: string, headingFont?: string, linkColor?: string, classic = false): string {
  console.log(`[MJML] processContentForMjml input (${content.length} chars): "${content.substring(0, 300)}..."`);

  if (!isHtmlContent(content)) {
    // Legacy markdown-style content processing
    console.log(`[MJML] Content is NOT HTML, processing as markdown`);
    const result = content
      .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>")
      .replace(/\*(.*?)\*/g, "<em>$1</em>")
      .replace(/\n\n/g, "</p><p>")
      .replace(/\n/g, "<br>");
    console.log(`[MJML] Markdown processed result: "${result.substring(0, 300)}..."`);
    return result;
  }

  console.log(`[MJML] Content IS HTML, applying email styles`);

  // First, apply email-safe styling to HTML elements
  let processed = processHtmlForEmail(content, headingFont, linkColor, classic);
  console.log(`[MJML] After processHtmlForEmail: "${processed.substring(0, 300)}..."`);

  // Convert <img> tags to MJML image markers
  // Use ||| as separator since : appears in cid: URLs
  processed = processed.replace(
    /<img([^>]*?)src=["']([^"']+)["']([^>]*?)\/?>/gi,
    (match, before, src, after) => {
      // Extract alt text if present
      const altMatch = (before + after).match(/alt=["']([^"']*)["']/i);
      const alt = altMatch ? altMatch[1] : "";
      // Mark images with a special wrapper for MJML processing
      // Use ||| as separator to avoid conflict with : in URLs
      console.log(`[MJML] Converting image to marker: src="${src}", alt="${alt}"`);
      return `<!--MJML_IMAGE|||${src}|||${alt}-->`;
    }
  );

  console.log(`[MJML] Final processed content: "${processed.substring(0, 300)}..."`);
  return processed;
}

/**
 * Convert processed content back to MJML components
 * Images are converted to mj-image tags for proper email rendering
 * All other HTML content is preserved within mj-text blocks
 */
function contentToMjml(content: string, emailType: EmailType = "basic", classic = false): string {
  console.log(`[MJML] contentToMjml input (${content.length} chars), emailType: ${emailType}`);

  // Split content by image markers (using ||| as separator)
  const parts = content.split(/<!--MJML_IMAGE\|\|\|([^|]*(?:\|(?!\|)[^|]*)*)\|\|\|([^>]*)-->/g);
  console.log(`[MJML] Split into ${parts.length} parts`);

  let mjmlContent = "";
  let textBuffer = "";

  // For basic emails, use minimal styling
  const isBasic = emailType === "basic";
  const sectionPadding = isBasic ? "0" : "0";
  const textPadding = classic ? "5px 10px 0 10px" : isBasic ? "8px 16px" : "16px 32px";
  const imagePadding = classic ? "0 10px" : isBasic ? "8px 16px" : "0 32px";
  // Classic: the type is the template's 13px, set by the layout's mj-attributes.
  const textAttrs = classic ? "" : ' color="#374151" font-size="16px" line-height="1.6"';

  // Helper to flush text buffer as mj-text section
  const flushTextBuffer = () => {
    if (textBuffer.trim()) {
      console.log(`[MJML] Flushing text buffer (${textBuffer.length} chars): "${textBuffer.substring(0, 100)}..."`);
      mjmlContent += `
          <mj-section padding="${sectionPadding}">
            <mj-column>
              <mj-text padding="${textPadding}"${textAttrs}>
                ${textBuffer.trim()}
              </mj-text>
            </mj-column>
          </mj-section>`;
      textBuffer = "";
    }
  };

  for (let i = 0; i < parts.length; i++) {
    if (i % 3 === 0) {
      // Text content - accumulate in buffer
      const text = parts[i];
      if (text) {
        textBuffer += text;
      }
    } else if (i % 3 === 1) {
      // Image src - flush text buffer first, then add image
      flushTextBuffer();

      const src = parts[i] ?? "";
      const alt = parts[i + 1] || "";
      console.log(`[MJML] Adding image section: src="${src.substring(0, 50)}...", alt="${alt}"`);
      mjmlContent += `
          <mj-section padding="${classic ? "10px 0" : "16px 0"}">
            <mj-column>
              <mj-image src="${src}" alt="${alt}" padding="${imagePadding}" fluid-on-mobile="true" align="center" />
            </mj-column>
          </mj-section>`;
      i++; // Skip the alt part
    }
  }

  // Flush any remaining text
  flushTextBuffer();

  console.log(`[MJML] contentToMjml output (${mjmlContent.length} chars): "${mjmlContent.substring(0, 200)}..."`);
  return mjmlContent;
}

/**
 * Build the complete MJML template and compile to HTML
 */
/**
 * An organization email as HTML: the MJML from buildEmailMjml, compiled. With
 * `forPreview`, just the body in a font wrapper (the composer's preview pane).
 */
export function buildEmailHtml(
  options: EmailTemplateOptions & { forPreview?: boolean }
): string {
  const mjmlTemplate = buildEmailMjml(options);
  const { forPreview } = options;

  console.log(`[MJML] MJML template generated (${mjmlTemplate.length} chars)`);
  console.log(`[MJML] Template preview: "${mjmlTemplate.substring(0, 500)}..."`);

  // Compile MJML to HTML
  const { html, errors } = mjml2html(mjmlTemplate, {
    validationLevel: "soft",
    minify: false,
  }) as unknown as Awaited<ReturnType<typeof mjml2html>>;

  console.log(`[MJML] Compilation complete. HTML length: ${html.length}`);

  if (errors && errors.length > 0) {
    console.warn("[MJML] Compilation warnings:", JSON.stringify(errors, null, 2));
  }

  // Log a sample of the compiled HTML to verify content
  console.log(`[MJML] Compiled HTML preview: "${html.substring(0, 500)}..."`);

  // For preview, extract just the body content
  if (forPreview) {
    // Extract content between <body> tags and wrap in a styled div
    const bodyMatch = html.match(/<body[^>]*>([\s\S]*)<\/body>/i);
    const bodyContent = bodyMatch?.[1];
    if (bodyContent !== undefined) {
      console.log(`[MJML] Preview mode: extracted body content (${bodyContent.length} chars)`);
      const fonts = resolveEmailFonts(options.organization.settings ?? null);
      return `<div style="font-family: ${fonts.body};">${bodyContent}</div>`;
    } else {
      console.warn(`[MJML] Preview mode: could not extract body content, returning full HTML`);
    }
  }

  return html;
}

/** The inbox preview line: the given one (escaped here), else the start of the content. */
function preheaderText(options: Pick<EmailTemplateOptions, "preheader" | "content">): string {
  if (options.preheader) return escapeHtml(options.preheader.trim());
  return options.content.replace(/<[^>]*>/g, "").substring(0, 100).trim();
}

/** What the branded footer needs; a subset of EmailTemplateOptions. */
type FooterOptions = Pick<
  EmailTemplateOptions,
  | "organization"
  | "emailType"
  | "salutation"
  | "boardMembers"
  | "directusUrl"
  | "footerImage"
  | "homepageUrl"
  | "footerText"
  | "complianceFooter"
  | "signature"
  | "quickLinks"
  | "enclosures"
  | "socialLinks"
  | "callout"
>;

// ── The classic layout (block_settings.email_layout = 'classic') ───────────

/** The legacy template's type: Avenir where it exists, a system sans elsewhere. No web font loads. */
const CLASSIC_FONT_STACK = "Avenir, 'Avenir Next', 'Helvetica Neue', Helvetica, Arial, sans-serif";
/** The classic logo's box: at most 175px wide and 80px tall (the legacy wordmark is 175x74). */
const CLASSIC_LOGO_MAX = { width: 175, height: 80 };

/** 10 digits as 786.395.3049, anything else as typed. */
function formatPhone(phone: string): string {
  const d = phone.replace(/\D/g, "");
  return d.length === 10 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}` : phone.trim();
}

const CLASSIC_CONTACT_LINK = "text-decoration: none; color: #333333; letter-spacing: 0.5em; font-weight: 700;";

/** The member page links as one centred table, so they sit together at any width; the icon over its label. */
function quickLinkCells(links: readonly EmailQuickLink[], onDark: boolean): string {
  return links
    .map(
      (l) =>
        `<td class="ql" align="center" valign="top" style="padding: 0 22px;"><a href="${escapeHtml(l.href)}" style="color: ${onDark ? "#ffffff" : "#333333"}; text-decoration: none;"><img src="${escapeHtml(onDark ? l.iconUrlOnDark : l.iconUrl)}" alt="" width="16" height="16" style="display: block; margin: 0 auto 6px auto; border: 0; width: 16px; height: 16px;" />${escapeText(l.label)}</a></td>`
    )
    .join("");
}

/** The callout: its heading, the page links, then the admin's own line if they wrote one. Plain text in, escaped here. */
function calloutInner(c: EmailCallout, links: readonly EmailQuickLink[]): string {
  return `
            <mj-text align="center" padding="0" font-size="22px" font-weight="500" line-height="1.3" letter-spacing="0.02em" color="#ffffff">${escapeText(c.heading)}</mj-text>${
              links.length
                ? `
            <mj-text align="center" padding="24px 0 0 0" font-size="8px" font-weight="700" line-height="1.5" letter-spacing="0.2em" text-transform="uppercase" color="#ffffff"><table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin: 0 auto;"><tr>${quickLinkCells(links, true)}</tr></table></mj-text>`
                : ""
            }${
              c.message
                ? `
            <mj-text align="center" padding="${links.length ? "22px" : "8px"} 0 0 0" font-size="13px" line-height="1.6" color="#ffffff">${escapeText(c.message)}</mj-text>`
                : ""
            }`;
}

/** A letter's enclosures: the first button filled, the rest outlined. Columns as wide as their labels, so they sit side by side. */
function enclosureButtons(enclosures: readonly EmailEnclosure[], color: string): string {
  return enclosures
    .map((e, i) => {
      const look = i === 0 ? `background-color="${color}" color="#ffffff" border="1px solid ${color}"` : `background-color="#ffffff" color="#333333" border="1px solid #8a8a8a"`;
      return `
        <mj-column width="${Math.round(e.label.length * 7.2) + 66}px">
          <mj-button href="${escapeHtml(e.href)}" align="left" ${look} border-radius="0" font-size="14px" font-weight="500" inner-padding="11px 22px" padding="5px 0 5px 10px">${escapeText(e.label)}</mj-button>
        </mj-column>`;
    })
    .join("");
}

/** Characters of a site address that fit beside the phone, and on one phone line at the widest spacing. */
const CONTACT_BESIDE_MAX = 16;
const CONTACT_WIDE_MAX = 22;

/** A site address or phone on one line at any width: a longer one is set tighter and smaller, never broken. */
function contactLink(href: string, label: string): string {
  const n = label.length;
  const fit = n <= CONTACT_WIDE_MAX ? "" : n <= 32 ? " letter-spacing: 0.15em;" : " letter-spacing: 0; font-size: 9px;";
  return `<a href="${escapeHtml(href)}" style="${CLASSIC_CONTACT_LINK}${fit}${n <= 44 ? " white-space: nowrap;" : ""}">${escapeText(label)}</a>`;
}

/** The classic footer (_footer-classic partial): see the partial. */
function buildClassicFooterMjml(
  options: FooterOptions,
  v: { orgName: string; legalName: string; closing: string; footerImageUrl: string }
): string {
  const { organization, boardMembers, homepageUrl, footerText, complianceFooter } = options;
  const boardRowsMjml =
    boardMembers && boardMembers.length > 0
      ? boardRows(boardMembers, 2)
          .map((row) => {
            const cols = row
              .map((member) => {
                const glyph = boardIconGlyph(member.icon);
                return `
          <mj-column width="50%" padding="0">
            <mj-text align="left" padding="${options.signature ? "8px 10px" : "0 10px"}" font-size="10px" line-height="1" color="#333333">${boardMemberInner(glyph, member.name, formatTitle(member.title))}</mj-text>
          </mj-column>`;
              })
              .join("");
            return `
      <mj-section padding="0" text-align="left">${cols}
      </mj-section>`;
          })
          .join("")
      : "";

  // Side by side when the address is short enough for it; a longer one has its own line above the phone.
  const site = homepageUrl ? homepageUrl.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/$/, "").toUpperCase() : "";
  const links: string[] = [];
  if (homepageUrl) links.push(contactLink(homepageUrl, site));
  const phone = (organization as { phone?: string | null }).phone?.trim();
  if (phone) links.push(contactLink(`tel:${phone.replace(/[^\d+]/g, "")}`, formatPhone(phone)));
  const beside = links.length > 1 && site.length <= CONTACT_BESIDE_MAX;
  const contactRow = links
    .map(
      (a) => `
        <mj-column width="${beside ? "40%" : "100%"}" padding="0">
          <mj-text align="center" padding="10px 8px" font-size="10px" line-height="1">${a}</mj-text>
        </mj-column>`
    )
    .join("");

  const quickLinks = options.quickLinks ?? [];

  // Icons alone, so each names its site for a screen reader and where images are off.
  const socialRow = (options.socialLinks ?? [])
    .map(
      (l) =>
        `<td align="center" style="padding: 0 9px;"><a href="${escapeHtml(l.href)}" style="color: #333333; text-decoration: none;"><img src="${escapeHtml(l.iconUrl)}" alt="${escapeHtml(l.label)}" width="16" height="16" style="display: block; border: 0; width: 16px; height: 16px;" /></a></td>`
    )
    .join("");

  return fillPartial(
    CLASSIC_PARTIALS.footer,
    {
      socialRow,
      enclosures: options.enclosures?.length ? enclosureButtons(options.enclosures, resolveLinkColor(options.emailType, organization.settings as BlockSetting | undefined, LETTER_INK)) : "",
      calloutInner: options.callout ? calloutInner(options.callout, quickLinks) : "",
      calloutPhoto: escapeHtml(options.callout?.photoUrl ?? ""),
      calloutColor: options.callout?.color ?? "",
      // The callout holds the links; without one they stand on their own.
      quickRow: options.callout ? "" : quickLinkCells(quickLinks, false),
      orgName: escapeHtml(v.orgName),
      // A letter runs from the board's names into the links; the rule is the newsletters'.
      rule: !options.signature,
      signature: escapeHtml(options.signature || v.orgName),
      salutation: v.closing,
      boardRows: boardRowsMjml,
      contactRow,
      year: new Date().getFullYear(),
      legalSentence: escapeHtml(legalNameSentence(v.legalName)),
      footerTextHtml: renderFooterTextHtml(footerText),
      footerImageUrl: v.footerImageUrl,
      homepageUrl: homepageUrl || "",
      complianceFooter: complianceFooter?.html || "",
    },
    "_footer-classic"
  );
}

/** The classic header's logo: 175px wide (never enlarged past its own width), fetched at 2x. */
function classicHeaderMjml(
  organization: EmailTemplateOptions["organization"],
  directusUrl: string,
  homepageUrl: string | null | undefined,
  headingFont: string,
  headerText: string,
  withIcon = false
): string {
  const settings = organization.settings as BlockSetting | undefined;
  const logoFile = settings?.logo;
  const logoId = typeof logoFile === "string" ? logoFile : (logoFile as DirectusFile | undefined)?.id;
  const iconFile = (settings as { icon?: unknown } | undefined)?.icon;
  const iconId = typeof iconFile === "string" ? iconFile : (iconFile as DirectusFile | null | undefined)?.id;
  const w = Number((logoFile as { width?: unknown } | undefined)?.width);
  const h = Number((logoFile as { height?: unknown } | undefined)?.height);
  // Known size: fit the box without enlarging. A square app icon comes out 80px, a wordmark 175px.
  const logoWidth =
    w > 0 && h > 0
      ? Math.max(1, Math.round(w * Math.min(1, CLASSIC_LOGO_MAX.width / w, CLASSIC_LOGO_MAX.height / h)))
      : CLASSIC_LOGO_MAX.width;
  return fillPartial(
    CLASSIC_PARTIALS.header,
    {
      orgName: escapeHtml(organization.name || "Organization"),
      logoUrl: logoId ? `${directusUrl}/assets/${logoId}?width=${logoWidth * 2}&format=png&fit=inside&quality=80` : "",
      // No logo: the square icon, 36px, beside the name, when the email asks for it.
      iconUrl: !logoId && withIcon && iconId ? `${directusUrl}/assets/${iconId}?width=72&height=72&format=png&fit=inside&quality=80` : "",
      logoHref: homepageUrl || "",
      logoWidth,
      headingFont,
      headerText: escapeHtml(headerText),
    },
    "_header-classic"
  );
}

/** The whole email in the classic layout (buildEmailMjml delegates here). */
function buildClassicEmailMjml(options: EmailTemplateOptions): string {
  const { organization, subject, content, emailType, greeting, directusUrl, emailId, appUrl, headerText, webViewUrl, contentPartial, homepageUrl } = options;
  const orgName = organization.name || "Organization";
  const settings = organization.settings ?? null;
  // The classic type is the legacy template's: one stack, no web fonts.
  const fonts = { body: CLASSIC_FONT_STACK, heading: CLASSIC_FONT_STACK, webFonts: [] as { name: string; href: string }[] };
  const urgent = emailType === "alert";
  const processedGreeting = processGreeting(greeting || getDefaultGreeting(orgName), greetingValues(options));
  const processedContent = processContentForMjml(
    content,
    fonts.heading,
    resolveLinkColor(emailType, settings),
    true
  );
  // The greeting is the body's first paragraph: one 13px rhythm throughout.
  const greetingP = processedGreeting ? `<p style="margin: 13px 0;">${processedGreeting}</p>` : "";
  const contentMjml = contentToMjml(`${greetingP}${processedContent}`, emailType, true);

  const title = escapeHtml(subject.replace(/^\[TEST\]\s*/, "").trim());
  const slotVars = {
    attention: attentionLineHtml(greetingValues(options)),
    title: urgent && title ? `🚨 ${title}` : title,
    subtitle: options.subtitle ? escapeHtml(options.subtitle.trim()) : "",
    titleFont: fonts.body,
    titleColor: urgent ? "red" : "#333333",
  };
  const brand = brandVars(organization, emailType, directusUrl);
  const contentSlot = contentPartial
    ? fillPartial(
        contentPartial.source,
        {
          ...slotVars,
          bodyPadding: "8px 0 0 0",
          greeting: processedGreeting,
          greetingPadding: "0 32px 16px 32px",
          headingFont: fonts.heading,
          accentColor: brand.accentColor,
          linkColor: resolveLinkColor(emailType, settings, options.lightOnly ? LETTER_INK : undefined),
          buttonBg: brand.accentColor,
          buttonColor: onColor(brand.accentColor),
          ...contentPartial.vars,
        },
        contentPartial.name
      )
    : fillPartial(CLASSIC_PARTIALS.content, { ...slotVars, body: contentMjml }, "org-email-classic");

  const bannerHref = webViewUrl || (emailId && appUrl ? `${appUrl}/api/email/view/${emailId}` : null);
  return composeEmail(
    {
      subject: escapeHtml(subject),
      preheader: preheaderText(options),
      webFonts: fonts.webFonts.map((f) => `<mj-font name="${f.name}" href="${f.href}" />`).join("\n    "),
      bodyFont: fonts.body,
      webViewHref: bannerHref || "",
      lightOnly: options.lightOnly ?? false,
    },
    {
      header: classicHeaderMjml(organization, directusUrl, homepageUrl, fonts.heading, processHeaderText(headerText, orgName, organization.legal_name), options.headerIcon ?? false),
      content: contentSlot,
      footer: buildFooterMjml(options),
    },
    CLASSIC_PARTIALS.layout
  );
}

/**
 * The branded footer as MJML sections (the _footer partial): sign-off and org
 * name, the optional board list, the address/email/homepage/© band, the class
 * footer, the optional building photo. The one place it is filled, so the
 * org-email template and raw/builder emails (`buildRawEmailHtml`) match.
 */
export function buildFooterMjml(options: FooterOptions): string {
  const { organization, emailType, salutation, boardMembers, directusUrl, footerImage, homepageUrl, footerText, complianceFooter } =
    options;
  const orgName = organization.name || "Organization";
  const legalName = organization.legal_name || orgName;
  const style = resolveEmailTypeStyle(emailType, organization.settings ?? null);
  const isBasic = emailType === "basic";
  const finalSalutation = salutation || defaultSalutations[emailType];
  const sign = signatureLines(finalSalutation, orgName);
  const footerImageUrl = getFileUrl(footerImage, directusUrl, "width=1200&format=png&fit=cover");

  if (isClassicLayout(organization.settings)) {
    return buildClassicFooterMjml(options, { orgName, legalName, closing: sign.closing, footerImageUrl: footerImageUrl ?? "" });
  }

  // Board members: rows of two columns (MJML stacks them to one on mobile).
  const boardRowsMjml =
    boardMembers && boardMembers.length > 0
      ? boardRows(boardMembers, 2)
          .map((row) => {
            const cols = row
              .map((member) => {
                const glyph = boardIconGlyph(member.icon);
                return `
          <mj-column width="50%" padding="0">
            <mj-text align="left" padding="0 10px" font-size="10px" line-height="1" color="#333333">${boardMemberInner(glyph, member.name, formatTitle(member.title))}</mj-text>
          </mj-column>`;
              })
              .join("");
            return `
      <mj-section padding="0 32px">${cols}
      </mj-section>`;
          })
          .join("")
      : "";

  const bottomBand = isBasic ? "#f9fafb" : style.headerBg;
  const addressLine = [organization.street_address, organization.city, organization.state, organization.zip]
    .filter(Boolean)
    .join(", ");

  return fillPartial(
    PARTIALS.footer,
    {
      orgName,
      legalName,
      legalSentence: legalNameSentence(legalName),
      footerBg: isBasic ? "#ffffff" : "#f9fafb",
      footerPadding: isBasic ? "16px" : "24px 32px",
      footerBorder: isBasic ? "" : ' border-top="1px solid #e5e7eb"',
      salutation: sign.closing,
      boardRows: boardRowsMjml,
      bottomBg: bottomBand,
      bottomPadding: isBasic ? "12px 16px" : "16px 32px",
      // Every line in the bottom band (address, ©, links, compliance) uses one
      // colour that reads on the band at 4.5:1; the brand-tinted grey only if it does.
      footerTextColor: readableOn(bottomBand, isBasic ? "#6b7280" : style.footerTextColor),
      addressLine,
      orgEmail: organization.email || "",
      homepageUrl: homepageUrl || "",
      homepageLabel: homepageUrl ? homepageUrl.replace(/^https?:\/\//, "").replace(/\/$/, "") : "",
      year: new Date().getFullYear(),
      footerTextHtml: renderFooterTextHtml(footerText),
      complianceFooter: complianceFooter?.html || "",
      footerImageUrl: footerImageUrl || "",
    },
    "_footer"
  );
}

/**
 * The MJML source of an organization email: the partials in
 * core/server/emails/ composed with this email's brand, content and footer
 * (Phase 4). GET /api/email/preview-mjml?format=mjml shows it.
 */
export function buildEmailMjml(options: EmailTemplateOptions): string {
  const {
    organization,
    subject,
    content,
    emailType,
    greeting,
    directusUrl,
    emailId,
    appUrl,
    headerText,
    webViewUrl,
    contentPartial,
    badgeLabel,
  } = options;

  if (isClassicLayout(organization.settings)) return buildClassicEmailMjml(options);

  const orgName = organization.name || "Organization";
  const style = resolveEmailTypeStyle(emailType, organization.settings ?? null);
  const fonts = resolveEmailFonts(organization.settings ?? null);
  const processedHeaderText = processHeaderText(headerText, orgName, organization.legal_name);

  // Process greeting
  const greetingTemplate = greeting || getDefaultGreeting(orgName);
  const processedGreeting = processGreeting(greetingTemplate, greetingValues(options));

  // Process content for MJML
  console.log(`[MJML] buildEmailHtml called with emailType: ${emailType}`);
  console.log(`[MJML] Content input (${content.length} chars): "${content.substring(0, 200)}..."`);

  const processedContent = processContentForMjml(content, fonts.heading, resolveLinkColor(emailType, organization.settings ?? null));
  const contentMjml = contentToMjml(processedContent, emailType);

  console.log(`[MJML] Generated contentMjml (${contentMjml.length} chars)`);

  // For basic emails, use minimal styling
  const isBasic = emailType === "basic";

  // The web view banner — prefer the friendly /{slug}/announcements/email/{web_slug}
  // URL, falling back to the /api/email/view/{id} endpoint.
  const bannerHref = webViewUrl || (emailId && appUrl ? `${appUrl}/api/email/view/${emailId}` : null);

  // For basic emails: white background, minimal padding, no grey wrapper.
  // For other types: styled headers with colors.
  const brand = brandVars(organization, emailType, directusUrl);

  // Compose the partials (core/server/emails/: _layout + _header + org-email +
  // _footer). The MJML is the same as the string builder's was, so the HTML is
  // byte-identical (tests/server/email-partials.test.ts) except the logo when
  // its dimensions are known (brandVars).
  const header = fillPartial(
    PARTIALS.header,
    {
      ...brand,
      orgName,
      headerPadding: isBasic ? "16px" : "24px 32px",
      orgNameSize: isBasic ? "20px" : "24px",
      orgNameColor: isBasic ? "#1f2937" : style.headerTextColor,
      headingFont: fonts.heading,
      headerText: processedHeaderText,
      headerSubTextColor: isBasic ? "#6b7280" : style.headerSubTextColor,
      label: badgeLabel || style.label,
      icon: style.icon,
    },
    "_header"
  );
  const slotVars = {
    bodyPadding: isBasic ? "8px 0 0 0" : "32px 0 0 0",
    greeting: processedGreeting,
    greetingPadding: isBasic ? "8px 16px" : "0 32px 16px 32px",
    // Attention line, title and subtitle above the greeting (all orgs).
    attention: attentionLineHtml(greetingValues(options)),
    title: escapeHtml(subject.replace(/^\[TEST\]\s*/, "").trim()),
    subtitle: options.subtitle ? escapeHtml(options.subtitle.trim()) : "",
    titleFont: fonts.heading,
    titleColor: isBasic ? "#1f2937" : brand.brandColor,
    titleRule: isBasic ? "#e5e7eb" : `${brand.brandColor}33`,
  };
  const contentSlot = contentPartial
    ? fillPartial(
        contentPartial.source,
        {
          ...slotVars,
          headingFont: fonts.heading,
          accentColor: brand.accentColor,
          buttonBg: brand.accentColor,
          buttonColor: onColor(brand.accentColor),
          ...contentPartial.vars,
        },
        contentPartial.name
      )
    : fillPartial(orgEmailMjml, { ...slotVars, body: contentMjml }, "org-email");
  const footer = buildFooterMjml(options);
  const mjmlTemplate = composeEmail(
    {
      // Tags only: an `&` stays as written, as this layout's pinned output has it.
      subject: subject.replace(/</g, "&lt;").replace(/>/g, "&gt;"),
      preheader: preheaderText(options),
      webFonts: fonts.webFonts.map((f) => `<mj-font name="${f.name}" href="${f.href}" />`).join("\n    "),
      bodyFont: fonts.body,
      bodyBg: isBasic ? "#ffffff" : "#f3f4f6",
      webViewHref: bannerHref || "",
      // The bar wears the org's brand colour, with text that reads on it.
      barBg: brand.brandColor,
      barColor: onColor(brand.brandColor),
      wrapperPadding: isBasic ? "8px" : "24px 16px",
    },
    { header, content: contentSlot, footer }
  );

  return mjmlTemplate;
}

/** Where an author places the branded footer in raw MJML/HTML. Without it, the footer goes last. */
export const RAW_FOOTER_MARKER = "<!-- @FOOTER -->";

/**
 * Raw/builder mode: the author supplies the body (MJML, or finished HTML); the
 * branded footer (`buildFooterMjml`, the same as visual mode: sign-off, board
 * list, address and © band, class footer, photo) is added after it.
 *
 * Placement rule: at an `<!-- @FOOTER -->` comment in the content if there is
 * one (the author controls where, and it is never added twice), otherwise
 * last: before `</mj-body>`, or before `</body>`/at the end of plain HTML.
 * Without `footer` options the author's content is compiled as is.
 */
export function buildRawEmailHtml(content: string, footer?: FooterOptions): string {
  const footerMjml = footer ? `<mj-wrapper padding="0 16px 24px 16px">${buildFooterMjml(footer)}</mj-wrapper>` : "";
  const compile = (mjmlSource: string) => {
    const { html, errors } = mjml2html(mjmlSource, {
      validationLevel: "soft",
      minify: false,
    }) as unknown as Awaited<ReturnType<typeof mjml2html>>;
    if (errors && errors.length > 0) {
      console.warn("[MJML raw] compile warnings:", JSON.stringify(errors));
    }
    return html;
  };
  if (/<mjml[\s>]/i.test(content)) {
    if (!footerMjml) return compile(content);
    if (content.includes(RAW_FOOTER_MARKER)) return compile(content.split(RAW_FOOTER_MARKER).join(footerMjml));
    const close = content.search(/<\/mj-body>/i);
    return compile(close >= 0 ? `${content.slice(0, close)}${footerMjml}${content.slice(close)}` : content);
  }
  if (!footerMjml) return content;
  // Plain HTML: compile the footer on its own and place its markup.
  const compiled = compile(`<mjml><mj-body>${footerMjml}</mj-body></mjml>`);
  const block = /<body[^>]*>([\s\S]*)<\/body>/i.exec(compiled)?.[1] ?? "";
  if (content.includes(RAW_FOOTER_MARKER)) return content.split(RAW_FOOTER_MARKER).join(block);
  const close = content.search(/<\/body>/i);
  return close >= 0 ? `${content.slice(0, close)}${block}${content.slice(close)}` : `${content}${block}`;
}

/**
 * Convert HTML content to plain text
 */
function htmlToPlainText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<\/h[1-6]>/gi, "\n\n")
    .replace(/<\/li>/gi, "\n")
    .replace(/<\/blockquote>/gi, "\n\n")
    .replace(/<hr\s*\/?>/gi, "\n---\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(
      /<img[^>]*src="([^"]*)"[^>]*alt="([^"]*)"[^>]*>/gi,
      "[Image: $2] ($1)"
    )
    .replace(
      /<img[^>]*alt="([^"]*)"[^>]*src="([^"]*)"[^>]*>/gi,
      "[Image: $1] ($2)"
    )
    .replace(/<img[^>]*src="([^"]*)"[^>]*>/gi, "[Image] ($1)")
    .replace(/<\/tr>/gi, "\n")
    .replace(/<\/td>/gi, " | ")
    .replace(/<\/th>/gi, " | ")
    .replace(/<table[^>]*>/gi, "\n")
    .replace(/<\/table>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Build a plain text version of the email for fallback
 */
export function buildEmailText(options: EmailTemplateOptions): string {
  const {
    organization,
    content,
    greeting,
    salutation,
    boardMembers,
  } = options;
  const orgName = organization.name || "Organization";
  const finalSalutation = salutation || defaultSalutations[options.emailType];

  let text = "";

  // Greeting
  const greetingTemplate = greeting || getDefaultGreeting(orgName);
  const processedGreeting = processGreeting(greetingTemplate, greetingValues(options));
  if (processedGreeting) {
    text += `${processedGreeting}\n\n`;
  }

  // Content
  let plainContent: string;
  if (isHtmlContent(content)) {
    plainContent = htmlToPlainText(content);
  } else {
    plainContent = content
      .replace(/\*\*(.*?)\*\*/g, "$1")
      .replace(/\*(.*?)\*/g, "$1");
  }
  text += `${plainContent}\n\n`;

  // Salutation
  const sign = signatureLines(finalSalutation, options.signature || orgName);
  text += `${sign.closing}\n${sign.signature}\n\n`;

  // Board members
  if (boardMembers && boardMembers.length > 0) {
    text += "---\nBoard of Directors:\n";
    boardMembers.forEach((member) => {
      text += `${member.name} - ${formatTitle(member.title)}\n`;
    });
    text += "\n";
  }

  if (options.enclosures?.length) text += `${options.enclosures.map((e) => `${e.label}: ${e.href}`).join("\n")}\n\n`;
  if (options.callout) text += `${options.callout.heading}\n`;
  for (const l of options.quickLinks ?? []) text += `${l.label}: ${l.href}\n`;
  if (options.callout?.message) text += `${options.callout.message}\n`;
  if (options.callout) text += "\n";
  for (const l of options.socialLinks ?? []) text += `${l.label}: ${l.href}\n`;
  if ((!options.callout && options.quickLinks?.length) || options.socialLinks?.length) text += "\n";

  // Footer
  const addressParts = [
    organization.street_address,
    organization.city,
    organization.state,
    organization.zip,
  ].filter(Boolean);
  if (addressParts.length > 0) {
    text += `${addressParts.join(", ")}\n`;
  }
  if (organization.email) {
    text += `${organization.email}\n`;
  }
  text += `\n© ${new Date().getFullYear()} ${orgName}. All rights reserved.`;
  if (options.complianceFooter?.text) {
    text += `\n\n${options.complianceFooter.text}`;
  }

  return text;
}

/**
 * Web view template options
 */
interface WebViewTemplateOptions {
  organization: HoaOrganization & {
    settings?: BlockSetting | null;
  };
  subject: string;
  subtitle?: string;
  content: string;
  emailType: EmailType;
  greeting?: string;
  salutation?: string;
  boardMembers?: BoardMemberInfo[];
  directusUrl: string;
  urgent?: boolean;
  /** Custom line under the logo, e.g. "Official Communication of {name}". Supports {name}/{legal_name}. */
  headerText?: string | null;
  /** Building-photo file (id or object) shown full-width in the footer. */
  footerImage?: DirectusFile | string | null;
  /** Homepage link shown in the footer. */
  homepageUrl?: string | null;
  /** The org's own footer copy (`block_settings.email_footer_text`), shown above the compliance footer. */
  footerText?: string | null;
  /** The class footer, as in the sent mail but without a personal unsubscribe link. */
  complianceFooter?: { html: string; text: string } | null;
}

/**
 * Build HTML for web view page matching SendGrid template style
 * Uses Avenir font family and matching layout
 */
export function buildWebViewHtml(options: WebViewTemplateOptions): string {
  const {
    organization,
    subject,
    subtitle,
    content,
    emailType,
    greeting,
    salutation,
    boardMembers,
    directusUrl,
    urgent,
    headerText,
    footerImage,
    homepageUrl,
  } = options;

  // Classic layout: the page is the classic email itself, without the "open in a
  // browser" bar or a recipient (no attention line, the greeting's fallback name).
  if (isClassicLayout(organization.settings)) {
    return buildEmailHtml({
      organization,
      subject,
      subtitle,
      content,
      emailType: urgent ? "alert" : emailType,
      greeting,
      salutation,
      boardMembers,
      directusUrl,
      headerText,
      footerImage,
      homepageUrl,
      footerText: options.footerText,
      complianceFooter: options.complianceFooter,
    });
  }

  const orgName = organization.name || "Organization";
  const logoUrl = getLogoUrl(organization, directusUrl);
  const finalSalutation = salutation || defaultSalutations[emailType];
  const sign = signatureLines(finalSalutation, orgName);
  const year = new Date().getFullYear();
  const processedHeaderText = processHeaderText(headerText, orgName, organization.legal_name);
  const footerImageUrl = getFileUrl(footerImage, directusUrl, "width=1200&format=png&fit=cover");
  const homepageLabel = homepageUrl ? homepageUrl.replace(/^https?:\/\//, "").replace(/\/$/, "") : "";

  // --- Theme ---------------------------------------------------------------
  // Unlike the email, this is a real browser page: the web font ALWAYS loads,
  // so an org's display face finally renders for everyone rather than only for
  // the half on Apple Mail.
  //
  // `WEB_VIEW_STACK` is the Avenir stack this page has always used, and it stays
  // exactly that for an org with no theme — the page is a deliberate imitation
  // of the 1033/SendGrid layout and an unthemed org must not drift off it.
  const settings = organization.settings as BlockSetting | null | undefined;
  const fonts = resolveEmailFonts(settings);
  const themed = fonts.webFonts.length > 0;
  const WEB_VIEW_STACK = "Avenir, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
  const bodyFamily = themed ? fonts.body : WEB_VIEW_STACK;
  const headingFamily = themed ? fonts.heading : WEB_VIEW_STACK;
  const fontLinks = fonts.webFonts
    .map((f) => `\n  <link rel="stylesheet" href="${f.href}">`)
    .join("");

  // The org's primary tints the subject and the rule under it. Everything else
  // stays the page's editorial grey, so the brand reads as an accent rather
  // than a repaint. `urgent` still wins outright — see the alert rule.
  //
  // Both are emitted as EMPTY strings when the org has no theme/palette, so an
  // unthemed org's page comes out byte-identical to before this was themed.
  const palette = Array.isArray(settings?.colors) ? settings?.colors[0] : null;
  const brand = normalizeHexColor(palette?.primary);
  const headingCss = themed ? `font-family:${headingFamily}; ` : "";
  const subjectColorCss = urgent ? "color: red; " : brand ? `color: ${brand}; ` : "";
  const ruleColor = brand ? `${brand}33` : "lightgrey";

  // Process content with styling for headings and paragraphs
  // Same link colour as the email (the org's accent), same body rhythm.
  const processedContent = processHtmlForEmail(
    content,
    headingFamily,
    resolveLinkColor(emailType, settings ?? null)
  );
  // The page is shared, so a personal tag in the greeting uses its fallback.
  const greetingHtml = escapeText(mergeGreeting(greeting || getDefaultGreeting(orgName), {}));

  // Build board members HTML
  let boardMembersHtml = "";
  if (boardMembers && boardMembers.length > 0) {
    // Same people and order as the email; 2 columns at desktop, 1 on mobile
    // (.mj-column-per-50 is 50% from 480px up, 100% below).
    const cells = boardMembers
      .map((member) => {
        const glyph = boardIconGlyph(member.icon);
        return `
        <div class="mj-column-per-50 board-member" style="font-size:0px;text-align:left;direction:ltr;display:inline-block;vertical-align:top;width:100%;">
          <div style="font-family:${bodyFamily};padding:0 10px;font-size:10px;line-height:1;text-align:left;color:#333333;">${boardMemberInner(glyph, member.name, formatTitle(member.title))}</div>
        </div>`;
      })
      .join("");
    boardMembersHtml = `
        <div class="mj-column-per-100 board-heading" style="font-size:0px;width:100%;display:block;">
          <p style="font-family:${bodyFamily};font-size:12px;letter-spacing:0.1em;text-transform:uppercase;color:#6b7280;margin:0;padding:8px 10px;">Board of Directors</p>
        </div>
        <div class="board-list" style="font-size:0px;">${cells}
        </div>`;
  }

  // Build the HTML matching SendGrid template style
  return `<!doctype html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
  <title>${subject}</title>
  <meta http-equiv="Content-Type" content="text/html; charset=UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">${fontLinks}
  <style type="text/css">
    body { margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;font-family:${bodyFamily}; }
    table, td { border-collapse:collapse; }
    p { display:block;margin:13px 0; }
    .avenir { font-family:${bodyFamily}; }
    @media only screen and (min-width:480px) {
      .mj-column-per-100 { width:100% !important; max-width: 100%; }
      .mj-column-per-50 { width:50% !important; max-width: 50%; }
      .mj-column-per-40 { width:40% !important; max-width: 40%; }
    }
    @media only screen and (max-width:480px) {
      table.mj-full-width-mobile { width: 100% !important; }
      td.mj-full-width-mobile { width: auto !important; }
    }
  </style>
</head>
<body style="word-spacing:normal;background-color:#ffffff;">
  <div style="background-color:#ffffff;">
    <!-- Logo Section -->
    <div style="margin:0px auto;max-width:600px;">
      <table align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="width:100%;">
        <tbody>
          <tr>
            <td style="direction:ltr;font-size:0px;padding:0px;text-align:center;">
              <div class="mj-column-per-100 mj-outlook-group-fix" style="font-size:0px;text-align:left;direction:ltr;display:inline-block;vertical-align:top;width:100%;">
                <table border="0" cellpadding="0" cellspacing="0" role="presentation" width="100%">
                  <tbody>
                    <tr>
                      <td style="vertical-align:top;padding:0px;">
                        <table border="0" cellpadding="0" cellspacing="0" role="presentation" width="100%">
                          <tbody>
                            <tr>
                              <td align="center" style="font-size:0px;padding:20px 30px 0px;word-break:break-word;">
                                <table border="0" cellpadding="0" cellspacing="0" role="presentation" style="border-collapse:collapse;border-spacing:0px;">
                                  <tbody>
                                    <tr>
                                      <td>
                                        ${logoUrl
                                          ? `<img height="auto" src="${logoUrl}" style="border:0;display:block;outline:none;text-decoration:none;height:auto;width:100%;font-size:13px;max-width:150px;margin-bottom:10px;" width="150">`
                                          : `<span style="display: inline-block; font-family:${themed ? headingFamily : bodyFamily}; text-decoration: none; color: #666666; letter-spacing: 0.15em; font-weight: 700; font-size: 16px; line-height:20px; text-transform: uppercase;">${orgName}</span>`
                                        }
                                        ${processedHeaderText
                                          ? `<div style="font-family:${bodyFamily}; text-align:center; color:#888888; letter-spacing:0.25em; font-weight:700; font-size:9px; line-height:14px; text-transform:uppercase; margin-top:6px;">${processedHeaderText}</div>`
                                          : ""
                                        }
                                      </td>
                                    </tr>
                                  </tbody>
                                </table>
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Subject Section -->
    <table align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="background:#ffffff;background-color:#ffffff;width:100%;">
      <tbody>
        <tr>
          <td>
            <div style="margin:0px auto;max-width:600px;">
              <table align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="width:100%;">
                <tbody>
                  <tr>
                    <td style="direction:ltr;font-size:0px;padding:20px 0px 20px;text-align:center;">
                      <div class="mj-column-per-100 mj-outlook-group-fix" style="font-size:0px;text-align:left;direction:ltr;display:inline-block;vertical-align:top;width:100%;">
                        <table border="0" cellpadding="0" cellspacing="0" role="presentation" style="vertical-align:top;" width="100%">
                          <tbody>
                            <tr>
                              <td align="center" class="avenir" style="font-size:0px;padding:0 10px;word-break:break-word;">
                                <div style="font-family:${bodyFamily};font-size:13px;line-height:1;text-align:center;color:#666666;">
                                  <h3 style="${headingCss}font-weight: 700; line-height: 22px; font-size: 20px; text-transform: uppercase; ${subjectColorCss}margin: 0; padding: 0 0 10px 0;" class="avenir">${urgent ? `🚨 ${subject}` : subject}</h3>
                                  ${subtitle ? `<h5 style="${headingCss}font-weight: 700; line-height: 16px; font-size: 14px; text-transform: uppercase; margin: 0; padding: 0;" class="avenir">${subtitle}</h5>` : ""}
                                </div>
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <!-- Divider -->
    <table align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="width:100%;">
      <tbody>
        <tr>
          <td>
            <div style="margin:0px auto;max-width:600px;">
              <table align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="width:100%;">
                <tbody>
                  <tr>
                    <td style="direction:ltr;font-size:0px;padding:20px 0;text-align:center;">
                      <div class="mj-column-per-100 mj-outlook-group-fix" style="font-size:0px;text-align:left;direction:ltr;display:inline-block;vertical-align:top;width:100%;">
                        <table border="0" cellpadding="0" cellspacing="0" role="presentation" style="vertical-align:top;" width="100%">
                          <tbody>
                            <tr>
                              <td align="center" style="font-size:0px;padding:0px 10px;word-break:break-word;">
                                <p style="border-top:solid 1px ${ruleColor};font-size:1px;margin:0px auto;width:100%;"></p>
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <!-- Content Section -->
    <div style="margin:0px auto;max-width:600px;">
      <table align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="width:100%;">
        <tbody>
          <tr>
            <td style="direction:ltr;font-size:0px;padding:20px 0 0px;text-align:center;">
              <div class="mj-column-per-100 mj-outlook-group-fix" style="font-size:0px;text-align:left;direction:ltr;display:inline-block;vertical-align:top;width:100%;">
                <table border="0" cellpadding="0" cellspacing="0" role="presentation" style="vertical-align:top;" width="100%">
                  <tbody>
                    <tr>
                      <td align="left" class="avenir" style="font-size:0px;padding:0 10px;word-break:break-word;">
                        <div style="font-family:${bodyFamily};font-size:16px;line-height:1.6;text-align:left;color:#374151;">
                          ${greetingHtml ? `<p style="margin: 0; padding: 0 0 16px 0; line-height: 1.6;">${greetingHtml}</p>` : ""}
                          ${processedContent}
                        </div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Salutation Section -->
    <table align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="width:100%;">
      <tbody>
        <tr>
          <td>
            <div style="margin:0px auto;max-width:600px;">
              <table align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="width:100%;">
                <tbody>
                  <tr>
                    <td style="direction:ltr;font-size:0px;padding:0px 0px 20px 0;text-align:left;">
                      <div class="mj-column-per-100 mj-outlook-group-fix" style="font-size:0px;text-align:left;direction:ltr;display:inline-block;vertical-align:top;width:100%;">
                        <table border="0" cellpadding="0" cellspacing="0" role="presentation" style="vertical-align:top;" width="100%">
                          <tbody>
                            <tr>
                              <td align="left" class="avenir" style="font-size:0px;padding:0 10px;word-break:break-word;">
                                <div style="font-family:${bodyFamily};font-size:16px;line-height:1.6;text-align:left;color:#374151;">
                                  <p style="font-weight: 400; margin: 0; padding: 0 0 4px 0;" class="avenir">${sign.closing}</p>
                                  <p style="font-weight: 600; color: #1f2937; margin: 0; padding: 0;" class="avenir">${sign.signature}</p>
                                </div>
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>

                      <!-- Board Members -->
                      ${boardMembersHtml}

                      <!-- Divider after board members -->
                      ${boardMembers && boardMembers.length > 0 ? `
                      <div class="mj-column-per-100 mj-outlook-group-fix" style="font-size:0px;text-align:left;direction:ltr;display:inline-block;vertical-align:top;width:100%;">
                        <table border="0" cellpadding="0" cellspacing="0" role="presentation" style="vertical-align:top;" width="100%">
                          <tbody>
                            <tr>
                              <td align="center" style="font-size:0px;padding:40px 10px 0px;word-break:break-word;">
                                <p style="border-top:solid 1px ${ruleColor};font-size:1px;margin:0px auto;width:100%;"></p>
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>` : ""}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <!-- Footer Section -->
    <table align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="width:100%;">
      <tbody>
        <tr>
          <td>
            <div style="margin:0px auto;max-width:600px;">
              <table align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="width:100%;">
                <tbody>
                  <tr>
                    <td style="direction:ltr;font-size:0px;padding:20px 0px 20px 0px;text-align:center;">
                      <div class="mj-column-per-40 mj-outlook-group-fix" style="font-size:0px;text-align:left;direction:ltr;display:inline-block;vertical-align:top;width:100%;">
                        <table border="0" cellpadding="0" cellspacing="0" role="presentation" style="vertical-align:top;" width="100%">
                          <tbody>
                            <tr>
                              <td align="center" style="font-size:0px;padding:10px 25px;padding-top:0px;padding-bottom:10px;word-break:break-word;">
                                <div style="font-family:${bodyFamily};font-size:10px;line-height:1;text-align:center;text-transform:uppercase;color:#666666;">
                                  <span style="text-decoration: none; color: #666666; letter-spacing: 0.5em; font-weight: 700">${orgName}</span>
                                </div>
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                      ${organization.phone ? `
                      <div class="mj-column-per-40 mj-outlook-group-fix" style="font-size:0px;text-align:left;direction:ltr;display:inline-block;vertical-align:top;width:100%;">
                        <table border="0" cellpadding="0" cellspacing="0" role="presentation" style="vertical-align:top;" width="100%">
                          <tbody>
                            <tr>
                              <td align="center" style="font-size:0px;padding:10px 25px;padding-top:0px;padding-bottom:10px;word-break:break-word;">
                                <div style="font-family:${bodyFamily};font-size:10px;line-height:1;text-align:center;text-transform:uppercase;color:#666666;">
                                  <a href="tel:${organization.phone}" style="text-decoration: none; color: #666666; letter-spacing: 0.5em; font-weight: 700">${organization.phone}</a>
                                </div>
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>` : ""}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <!-- Copyright Section -->
    <table align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="width:100%;">
      <tbody>
        <tr>
          <td>
            <div style="margin:0px auto;max-width:600px;">
              <table align="center" border="0" cellpadding="0" cellspacing="0" role="presentation" style="width:100%;">
                <tbody>
                  <tr>
                    <td style="direction:ltr;font-size:0px;padding:20px 0;padding-bottom:60px;padding-top:0px;text-align:center;">
                      <div class="mj-column-per-100 mj-outlook-group-fix" style="font-size:0px;text-align:left;direction:ltr;display:inline-block;vertical-align:top;width:100%;">
                        <table border="0" cellpadding="0" cellspacing="0" role="presentation" style="vertical-align:top;" width="100%">
                          <tbody>
                            <tr>
                              <td align="center" style="font-size:0px;padding:10px 25px;padding-top:15px;padding-bottom:0px;word-break:break-word;">
                                ${homepageUrl
                                  ? `<div style="font-family:${bodyFamily};font-size:9px;font-weight:700;letter-spacing:0.25em;line-height:1;text-align:center;text-transform:uppercase;color:#666666;padding-bottom:12px;"><a href="${homepageUrl}" style="color:#666666;text-decoration:none;">${homepageLabel}</a></div>`
                                  : ""
                                }
                                <div style="font-family:${bodyFamily};font-size:8px;font-weight:700;letter-spacing:0.3em;line-height:1;text-align:center;text-decoration:none;text-transform:uppercase;color:#666666;">
                                  © ${year} ${organization.legal_name || orgName}
                                </div>
                                ${options.footerText?.trim() ? `<div style="font-family:${bodyFamily};font-size:11px;line-height:1.5;text-align:center;color:#666666;padding-top:14px;">${renderFooterTextHtml(options.footerText)}</div>` : ""}
                                ${options.complianceFooter ? `<div style="font-family:${bodyFamily};padding-top:14px;">${options.complianceFooter.html}</div>` : ""}
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <!-- Footer building photo (full width) -->
    ${footerImageUrl
      ? `<div style="margin:0 auto;max-width:600px;">
      <img src="${footerImageUrl}" alt="${orgName}" width="600" style="border:0;display:block;outline:none;text-decoration:none;width:100%;height:auto;" />
    </div>`
      : ""
    }
  </div>
</body>
</html>`;
}

/**
 * Extract all image URLs from HTML content
 * Used to prepare images for CID embedding
 */
export function extractImageUrls(content: string): string[] {
  const imgRegex = /<img[^>]*?src=["']([^"']+)["'][^>]*?>/gi;
  const urls: string[] = [];
  let match;

  while ((match = imgRegex.exec(content)) !== null) {
    if (match[1]) urls.push(match[1]);
  }

  return urls;
}

/**
 * Replace image URLs with CID references
 * Call this after downloading images and before building HTML
 */
export function replaceImageUrlsWithCid(
  content: string,
  urlToCidMap: Map<string, string>
): string {
  let processed = content;

  for (const [url, cid] of urlToCidMap) {
    // Escape special regex characters in URL
    const escapedUrl = url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`src=["']${escapedUrl}["']`, "gi");
    processed = processed.replace(regex, `src="cid:${cid}"`);
  }

  return processed;
}
