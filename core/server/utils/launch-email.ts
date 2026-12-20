/**
 * The launch email (package 5.3a, spec-payments-onboarding §4.4): the same words
 * and bill lines as the printed letter, one button and the short link under it,
 * sent as a letter from the board in the community's dress (branded docs BD.5,
 * the meeting papers' email's). The preview and the send queue both render here.
 * Nothing here reads or sends; everything from the community is escaped.
 */
import type { EmailBoardMember } from "#core/shared/email/board";
import { BILLS_COMING_DUE, DEFAULT_SIGN_OFF, type LaunchBill } from "#core/shared/money/launch-kit";
import { resolveEmailBranding } from "./email-branding";
import { fillPartial, CLASSIC_PARTIALS } from "./email-partials";
import { buildEmailHtml, resolveLinkColor } from "./email-templates-mjml";
import { letterDressing, letterSign } from "./transactional-email";
import launchMjml from "../emails/launch-introduction.mjml";

export interface LaunchEmailInput {
  /** The organization row, with its settings (the logo as { id, width, height }). */
  organization: Record<string, any>;
  board: EmailBoardMember[];
  appUrl: string;
  directusUrl: string;
  subject: string;
  intro: string;
  signOff: string;
  greeting: string;
  /** The household's one unit number, for "to the attention of"; null when it has several. */
  unit: string | null;
  bill: LaunchBill;
  /** Null: the household has no pay link, so no button. */
  link: { url: string; shortUrl: string; worksUntil: string } | null;
  feeWords: string;
  /** "Mail a check to …" */
  checkWords: string;
  complianceFooter: { html: string; text: string };
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const paragraphs = (t: string) =>
  t
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p style="margin: 13px 0;">${esc(p).replace(/\n/g, "<br />")}</p>`)
    .join("");

const row = (text: string, amount: string, bold = false) =>
  `<tr><td style="padding:4px 12px 4px 0;${bold ? "font-weight:bold;" : ""}">${esc(text)}</td><td style="padding:4px 0;text-align:right;white-space:nowrap;${bold ? "font-weight:bold;" : ""}">${esc(amount)}</td></tr>`;
const heading = (text: string, top: number) => `<tr><td colspan="2" style="padding:${top}px 0 2px;font-weight:bold;">${esc(text)}</td></tr>`;

export function renderLaunchEmail(i: LaunchEmailInput): { subject: string; html: string } {
  const b = i.bill;
  const many = b.homes.length > 1;
  const rows = [
    ...b.homes.flatMap((h) => [...(many && h.rows.length ? [heading(h.label, 8)] : []), ...h.rows.map((r) => row(r.text, r.amount))]),
    ...(b.owedToday ? [row("Owed today", b.owedToday, true)] : []),
    ...(b.firstBills.length || b.later.length ? [heading(BILLS_COMING_DUE, 12)] : []),
    ...b.firstBills.map((r) => row(r.text, r.amount)),
    ...b.later.map((r) => row(r.text, r.amount)),
    ...(b.toPayNow ? [row("To pay now", b.toPayNow, true)] : []),
  ];
  const ways = [
    ...(i.link ? [`Use the button above. You see your bill and ${i.feeWords}. No account needed.`, "Type the short link into any browser."] : []),
    i.checkWords,
  ];

  const urls = { appUrl: i.appUrl, directusUrl: i.directusUrl };
  const orgName = String(i.organization.name ?? "");
  const own = i.organization.settings && typeof i.organization.settings === "object" ? i.organization.settings : null;
  const { settings, ...dressing } = letterDressing(i.organization, own, urls);
  // The classic header and footer set the community's name and phone into the page as they are: escape them here.
  const safe = Object.fromEntries(["name", "legal_name", "phone"].map((k) => [k, i.organization[k] ? esc(String(i.organization[k])) : i.organization[k]]));
  const organization = { ...i.organization, ...safe, settings } as any;
  const branding = resolveEmailBranding(organization, null, { appUrl: i.appUrl });
  const sign = letterSign(orgName, i.board);
  // The board's own sign-off words name the signature; the default is the community's board by name.
  const signature = i.signOff.trim() && i.signOff.trim() !== DEFAULT_SIGN_OFF ? i.signOff.trim() : sign.signature;

  const body = fillPartial(
    launchMjml,
    {
      greeting: esc(i.greeting),
      intro: paragraphs(i.intro),
      nothingWords: esc(b.nothingWords ?? ""),
      rows: rows.join(""),
      notes: [...b.notes, ...b.duesWords].map((t) => `<p style="margin: 6px 0;">${esc(t)}</p>`).join(""),
      buttonHref: i.link ? esc(i.link.url) : "",
      buttonColor: resolveLinkColor("notice", settings, "#333333"),
      shortWords: i.link ? esc(`Or type ${i.link.shortUrl.replace(/^https?:\/\//, "")} into any browser. Works until ${i.link.worksUntil}.`) : "",
      ways: ways.map((w) => `<li>${esc(w)}</li>`).join(""),
    },
    "launch-introduction",
  );

  const html = buildEmailHtml({
    organization,
    // Plain text for the mail header; in the page it lands in <title>, so it is escaped there.
    subject: esc(i.subject),
    content: "",
    preheader: i.intro.replace(/\s+/g, " ").slice(0, 100),
    emailType: "notice",
    directusUrl: i.directusUrl,
    appUrl: i.appUrl,
    headerText: branding.headerText ? esc(branding.headerText) : null,
    footerImage: branding.footerImage,
    homepageUrl: branding.homepageUrl,
    footerText: branding.footerText,
    ...dressing,
    ...sign,
    signature,
    lightOnly: true,
    mergeValues: { first_name: i.greeting, ...(i.unit ? { unit: i.unit } : {}) },
    complianceFooter: i.complianceFooter,
    // The classic content block draws the title, with the household's words as its body.
    contentPartial: { name: "org-email-classic", source: CLASSIC_PARTIALS.content, vars: { title: esc(i.subject), body } },
  });
  return { subject: i.subject, html };
}
