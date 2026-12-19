/**
 * The launch email's draft (package 5.3a, spec-payments-onboarding §4.4): the
 * same words and bill lines as the letter, one button and the short link under
 * it. 5.3b sends it; this only renders. Pure; everything from the community is
 * escaped.
 */
import { BILLS_COMING_DUE, type LaunchBill } from "./launch-kit";

export interface LaunchEmailInput {
  community: string;
  accent: string | null;
  subject: string;
  intro: string;
  signOff: string;
  greeting: string;
  bill: LaunchBill;
  /** Null: the household has no pay link, so no button. */
  link: { url: string; shortUrl: string; worksUntil: string } | null;
  feeWords: string;
  /** "Mail a check to …" */
  checkWords: string;
  /** The community's own email footer, already escaped HTML (`renderFooterTextHtml`). */
  footerHtml: string;
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const paragraphs = (t: string) =>
  t
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\n/g, "<br />")}</p>`)
    .join("");

const row = (text: string, amount: string, bold = false) =>
  `<tr><td style="padding:4px 12px 4px 0;${bold ? "font-weight:bold;" : ""}">${esc(text)}</td><td style="padding:4px 0;text-align:right;white-space:nowrap;${bold ? "font-weight:bold;" : ""}">${esc(amount)}</td></tr>`;

export function renderLaunchEmail(i: LaunchEmailInput): { subject: string; html: string } {
  const color = i.accent && /^#[0-9a-f]{6}$/i.test(i.accent) ? i.accent : "#111827";
  const b = i.bill;
  const many = b.homes.length > 1;
  const rows = [
    ...b.homes.flatMap((h) => [
      ...(many && h.rows.length ? [`<tr><td colspan="2" style="padding:8px 0 2px;font-weight:bold;">${esc(h.label)}</td></tr>`] : []),
      ...h.rows.map((r) => row(r.text, r.amount)),
    ]),
    ...(b.owedToday ? [row("Owed today", b.owedToday, true)] : []),
    ...(b.firstBills.length || b.later.length ? [`<tr><td colspan="2" style="padding:12px 0 2px;font-weight:bold;">${BILLS_COMING_DUE}</td></tr>`] : []),
    ...b.firstBills.map((r) => row(r.text, r.amount)),
    ...b.later.map((r) => row(r.text, r.amount)),
    ...(b.toPayNow ? [row("To pay now", b.toPayNow, true)] : []),
  ];
  const small = (t: string) => `<p style="color:#6b7280;font-size:13px;margin:6px 0;">${esc(t)}</p>`;
  const button = i.link
    ? `<p style="margin:24px 0 6px;"><a href="${esc(i.link.url)}" style="background:${color};color:#ffffff;padding:12px 22px;border-radius:999px;text-decoration:none;display:inline-block;font-weight:bold;">See Your Bill and Pay</a></p>
${small(`Or type ${i.link.shortUrl.replace(/^https?:\/\//, "")} into any browser. Works until ${i.link.worksUntil}.`)}`
    : "";
  const ways = [
    ...(i.link ? [`Use the button above. You see your bill and ${i.feeWords}. No account needed.`, "Type the short link into any browser."] : []),
    i.checkWords,
  ];
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px;background:#ffffff;color:#111827;font-family:Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;">
<div style="max-width:560px;margin:0 auto;">
<h1 style="font-size:18px;color:${color};border-bottom:2px solid ${color};padding-bottom:8px;">${esc(i.community)}</h1>
<p>Dear ${esc(i.greeting)},</p>
${paragraphs(i.intro)}
${b.nothingWords ? `<p style="font-weight:bold;">${esc(b.nothingWords)}</p>` : ""}
${rows.length ? `<table role="presentation" style="width:100%;border-collapse:collapse;">${rows.join("")}</table>` : ""}
${b.notes.map(small).join("")}
${b.duesWords.map(small).join("")}
${button}
<p style="font-weight:bold;margin-top:24px;">Ways to pay</p>
<ol>${ways.map((w) => `<li>${esc(w)}</li>`).join("")}</ol>
<p>${esc(i.signOff)}</p>
${i.footerHtml ? `<p style="color:#6b7280;font-size:12px;border-top:1px solid #e5e7eb;padding-top:12px;">${i.footerHtml}</p>` : ""}
</div></body></html>`;
  return { subject: i.subject, html };
}
