/**
 * P4 (1033 email parity): one body rhythm for the email and the View in
 * Browser page, links from the org theme, no doubled punctuation, one
 * signature line, and a greeting on the page.
 */
import { describe, expect, it } from "vitest";

import {
  buildEmailHtml,
  buildEmailText,
  buildWebViewHtml,
  processHtmlForEmail,
  signatureLines,
} from "#core/server/utils/email-templates-mjml";

const org = (over: Record<string, unknown> = {}): any => ({
  id: "o1",
  name: "Oak HOA",
  legal_name: "Oak HOA Association, Inc.",
  settings: { colors: [{ primary: "#454545", accent: "#c9a96e" }], theme: "classic" },
  ...over,
});
const base = (over: Record<string, unknown> = {}): any => ({
  organization: org(),
  subject: "Meeting",
  content: "<p>One</p><p>Two</p>",
  emailType: "announcement",
  directusUrl: "https://d.test",
  ...over,
});

describe("body rhythm", () => {
  it("paragraphs: one 16px gap, no margin as well as padding", () => {
    const out = processHtmlForEmail("<p>a</p>");
    expect(out).toContain("margin: 0; padding: 0 0 16px 0");
  });
  it("lists: 32px indent, 12px below, items 4px apart", () => {
    const out = processHtmlForEmail("<ul><li>a</li><li>b</li></ul>");
    expect(out).toContain('<ul style="margin: 0 0 12px 0; padding-left: 32px;">');
    expect(out.match(/<li style="margin: 0 0 4px 0;">/g)).toHaveLength(2);
  });
  it("nested lists: smaller indent, tight; ordered lists follow the same rule", () => {
    const out = processHtmlForEmail("<ol><li>a<ul><li>b</li></ul></li></ol>");
    expect(out).toContain('<ol style="margin: 0 0 12px 0; padding-left: 32px;">');
    expect(out).toContain('<ul style="margin: 4px 0 0 0; padding-left: 24px;">');
    // after the nested list closes, the next top-level list is top-level again
    expect(processHtmlForEmail("<ul><li><ul><li>x</li></ul></li></ul><ul><li>y</li></ul>").match(/padding-left: 32px/g)).toHaveLength(2);
  });
  it("drops a trailing <br> inside an <li>, keeps one in the middle", () => {
    const out = processHtmlForEmail("<ul><li>a<br><br></li><li>b<br>c</li></ul>");
    expect(out).toContain(">a</li>");
    expect(out).toContain("b<br>c</li>");
  });
});

describe("links", () => {
  it("take the colour passed in, stay underlined and wrap long URLs", () => {
    const out = processHtmlForEmail('<a href="https://x.test/aaaa">x</a>', undefined, "#112233");
    expect(out).toContain("color: #112233");
    expect(out).toContain("text-decoration: underline");
    expect(out).toContain("overflow-wrap: anywhere");
  });
  it("fall back to the default blue with no colour", () => {
    expect(processHtmlForEmail('<a href="https://x.test">x</a>')).toContain("color: #3b82f6");
  });
  it("email: accent if it passes 4.5:1 on white, else the primary, else the blue (P8)", () => {
    const withLink = base({ content: '<p><a href="https://x.test">x</a></p>' });
    // 1033's #c9a96e accent fails on white, so the primary is used
    expect(buildEmailHtml(withLink)).toMatch(/color:\s*#454545;\s*text-decoration:\s*underline/i);
    const unthemed = buildEmailHtml({ ...withLink, organization: org({ settings: null }) });
    expect(unthemed).toMatch(/color:\s*#3b82f6;\s*text-decoration:\s*underline/i); // the announcement orange fails too
    const basic = buildEmailHtml({ ...withLink, emailType: "basic", organization: org({ settings: null }) });
    expect(basic).toMatch(/color:\s*#3b82f6;\s*text-decoration:\s*underline/i);
  });
  it("web view: same colour as the email", () => {
    const html = buildWebViewHtml(base({ content: '<p><a href="https://x.test">x</a></p>' }));
    expect(html).toMatch(/color:\s*#454545;\s*text-decoration:\s*underline/i);
  });
});

describe("punctuation", () => {
  it("no ',,' after a salutation that already ends in a comma (email, web view, text)", () => {
    const o = base({ salutation: "Sincerely," });
    expect(buildEmailHtml(o)).not.toMatch(/Sincerely,,/);
    expect(buildEmailHtml(o)).toContain("Sincerely,");
    expect(buildWebViewHtml(o)).not.toMatch(/Sincerely,,/);
    expect(buildEmailText(o)).not.toMatch(/Sincerely,,/);
    expect(buildEmailHtml(base({ salutation: "Warmly" }))).toContain("Warmly,");
  });
  it("no '..' after a legal name that already ends in a period", () => {
    const html = buildEmailHtml(base());
    expect(html).toContain("Oak HOA Association, Inc. All rights reserved.");
    expect(html).not.toContain("Inc..");
    expect(buildEmailHtml(base({ organization: org({ legal_name: "Oak HOA" }) }))).toContain("Oak HOA. All rights reserved.");
  });
  it("signatureLines", () => {
    expect(signatureLines("Best,", "Oak")).toEqual({ closing: "Best,", signature: "Oak" });
    expect(signatureLines("Best", "Oak")).toEqual({ closing: "Best,", signature: "Oak" });
  });
});

describe("web view chrome", () => {
  it("prints the stored greeting, merged with fallbacks, and no personal name", () => {
    expect(buildWebViewHtml(base({ greeting: "Hello Lenox Residents," }))).toContain("Hello Lenox Residents,</p>");
    const tagged = buildWebViewHtml(base({ greeting: "Hi {{first_name}}," }));
    expect(tagged).toContain("Hi neighbor,");
    expect(tagged).not.toContain("{{");
    expect(buildWebViewHtml(base({ greeting: "Hello" }))).toContain("Hello neighbor,</p>");
  });
  it("prints the same signature line as the email, not '<org> Team'", () => {
    const html = buildWebViewHtml(base());
    expect(html).toContain(">Oak HOA</p>");
    expect(html).not.toContain("Team ☀️");
    expect(buildEmailHtml(base())).toContain("Oak HOA");
  });
  it("body text matches the email: 16px, #374151", () => {
    const html = buildWebViewHtml(base());
    expect(html).toContain("font-size:16px;line-height:1.6;text-align:left;color:#374151;");
    expect(html).not.toContain("color:#666666;\">\n                          <p");
  });
});
