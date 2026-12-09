/**
 * Org footer text (E6): resolved from block_settings, rendered once in the one
 * footer (visual and raw/builder modes), escaped, URLs linked, hidden when empty.
 */
import { describe, it, expect } from "vitest";
import { resolveEmailBranding, renderFooterTextHtml } from "#core/server/utils/email-branding";
import { buildFooterMjml, buildEmailHtml, buildRawEmailHtml, buildWebViewHtml } from "#core/server/utils/email-templates-mjml";

const org: any = { name: "Test HOA", legal_name: "Test HOA Inc", slug: "t", settings: {} };
const footerOpts = (footerText?: string | null) =>
  ({ organization: org, emailType: "announcement", directusUrl: "https://d.test", footerText }) as any;

describe("resolveEmailBranding footerText", () => {
  it("reads and trims the org's text, null when empty", () => {
    expect(resolveEmailBranding({ ...org, settings: { email_footer_text: "  Hi  " } }).footerText).toBe("Hi");
    expect(resolveEmailBranding({ ...org, settings: { email_footer_text: "  " } }).footerText).toBeNull();
    expect(resolveEmailBranding(org).footerText).toBeNull();
  });
});

describe("renderFooterTextHtml", () => {
  it("is empty for empty input", () => {
    expect(renderFooterTextHtml("")).toBe("");
    expect(renderFooterTextHtml(null)).toBe("");
    expect(renderFooterTextHtml("  \n ")).toBe("");
  });
  it("escapes HTML so <script> is inert", () => {
    const out = renderFooterTextHtml(`<script>alert(1)</script> & "q"`);
    expect(out).not.toContain("<script");
    expect(out).toContain("&lt;script&gt;");
    expect(out).toContain("&amp;");
  });
  it("links http(s) and mailto URLs, leaving trailing punctuation outside", () => {
    const out = renderFooterTextHtml("See https://example.com/help. Mail mailto:a@b.co");
    expect(out).toContain('<a href="https://example.com/help"');
    expect(out).toContain('>https://example.com/help</a>.');
    expect(out).toContain('<a href="mailto:a@b.co"');
  });
  it("does not link javascript: URLs and keeps line breaks", () => {
    const out = renderFooterTextHtml("javascript:alert(1)\nline two");
    expect(out).not.toContain("<a ");
    expect(out).toContain("<br />");
  });
  it("cannot break out of the href attribute", () => {
    const out = renderFooterTextHtml(`https://x.com/"onmouseover="alert(1)`);
    expect(out).not.toMatch(/href="[^"]*"[^>]*onmouseover=/);
  });
});

describe("footer text in the footer", () => {
  it("renders once, before the compliance block, with a link", () => {
    const html = buildEmailHtml({
      ...footerOpts("Visit https://example.com/help"),
      subject: "s",
      content: "<p>x</p>",
      complianceFooter: { html: "COMPLIANCE_BLOCK" },
    } as any);
    expect(html.match(/https:\/\/example\.com\/help<\/a>/g)).toHaveLength(1);
    expect(html.indexOf("example.com/help")).toBeLessThan(html.indexOf("COMPLIANCE_BLOCK"));
  });
  it("is hidden when empty", () => {
    expect(buildFooterMjml(footerOpts(""))).not.toContain("padding-top=\"12px\"");
    expect(buildFooterMjml(footerOpts(null))).toBe(buildFooterMjml(footerOpts(undefined)));
  });
  it("appears once in raw MJML mode", () => {
    const html = buildRawEmailHtml(
      "<mjml><mj-body><mj-section><mj-column><mj-text>hi</mj-text></mj-column></mj-section></mj-body></mjml>",
      footerOpts("Raw footer https://example.org/x")
    );
    expect(html.match(/Raw footer/g)).toHaveLength(1);
    expect(html).toContain('href="https://example.org/x"');
  });
});

describe("web view (View in Browser) footer text", () => {
  const view = (footerText?: string | null) =>
    buildWebViewHtml({ organization: org, subject: "S", content: "<p>Hi</p>", emailType: "announcement", directusUrl: "https://d.test", footerText } as any);

  it("shows the org's footer text once, escaped, with links", () => {
    const html = view("Office hours <b>9-5</b> https://oak.test/hours");
    expect(html.split("Office hours").length - 1).toBe(1);
    expect(html).toContain("&lt;b&gt;9-5&lt;/b&gt;");
    expect(html).toContain('href="https://oak.test/hours"');
  });

  it("renders nothing when empty", () => {
    expect(view("   ")).not.toContain("Office hours");
  });
});
