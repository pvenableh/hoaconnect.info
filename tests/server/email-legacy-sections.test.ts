/**
 * P8 (1033 email parity): the sections the legacy email had, for every org —
 * a "view in browser" bar, an attention line, and the title + subtitle in the
 * body. The web view is shared, so it has no attention line.
 */
import { describe, expect, it } from "vitest";
import { attentionLineHtml, buildEmailHtml, buildWebViewHtml } from "#core/server/utils/email-templates-mjml";

const org = (settings: any = { colors: [{ primary: "#454545", accent: "#c9a96e" }], theme: "classic" }): any => ({
  id: "o1",
  name: "Oak HOA",
  legal_name: "Oak HOA Association, Inc.",
  slug: "oak",
  settings,
});
const base = (over: Record<string, unknown> = {}): any => ({
  organization: org(),
  subject: "Annual Meeting Update",
  subtitle: "Monday at 7pm",
  content: "<p>Body</p>",
  emailType: "announcement",
  directusUrl: "https://d.test",
  emailId: "e-123",
  appUrl: "https://app.test",
  mergeValues: { first_name: "Jordan", unit: "12B" },
  ...over,
});

describe("view in browser bar", () => {
  it("is present by default and links to the email's view page", () => {
    const html = buildEmailHtml(base());
    expect(html).toContain("OPEN THIS EMAIL IN A WEB BROWSER");
    expect(html).toContain('href="https://app.test/api/email/view/e-123"');
  });
  it("wears the org primary with readable text", () => {
    const html = buildEmailHtml(base());
    expect(html).toMatch(/background:#454545[^]*?OPEN THIS EMAIL IN A WEB BROWSER/);
    expect(html).toMatch(/color:\s*#ffffff;\s*text-decoration:\s*none;"[^>]*>\s*OPEN THIS EMAIL/);
  });
  it("uses the friendly web view URL when the send has one", () => {
    expect(buildEmailHtml(base({ webViewUrl: "https://app.test/oak/announcements/email/x" }))).toContain(
      'href="https://app.test/oak/announcements/email/x"'
    );
  });
  it("is left out of the composer preview (no email id)", () => {
    const html = buildEmailHtml(base({ emailId: undefined, appUrl: undefined, forPreview: true }));
    expect(html).not.toContain("OPEN THIS EMAIL IN A WEB BROWSER");
  });
});

describe("title and subtitle block", () => {
  it("shows the subject as the title, then the subtitle, above the greeting", () => {
    const html = buildEmailHtml(base());
    const t = html.indexOf(">Annual Meeting Update</div>");
    const s = html.indexOf(">Monday at 7pm</div>");
    const g = html.indexOf("Hello Jordan,");
    expect(t).toBeGreaterThan(0);
    expect(s).toBeGreaterThan(t);
    expect(g).toBeGreaterThan(s);
    expect(html).toMatch(/text-transform:uppercase;color:#454545;"\s*>Annual Meeting Update/);
  });
  it("omits the subtitle when the email has none; the title stays", () => {
    const html = buildEmailHtml(base({ subtitle: null }));
    expect(html).toContain(">Annual Meeting Update</div>");
    expect(html).not.toContain("Monday at 7pm");
  });
  it("drops the [TEST] prefix and escapes", () => {
    const html = buildEmailHtml(base({ subject: "[TEST] Fees <now>" }));
    expect(html).toContain(">Fees &lt;now&gt;</div>");
  });
});

describe("attention line", () => {
  it("names the recipient and unit, above the title", () => {
    const html = buildEmailHtml(base());
    const a = html.indexOf("To the attention of <strong>Jordan</strong> @ unit <strong>12B</strong>");
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThan(html.indexOf(">Annual Meeting Update</div>"));
  });
  it("leaves out '@ unit' when there is no unit", () => {
    const html = buildEmailHtml(base({ mergeValues: { first_name: "Jordan", unit: "" } }));
    expect(html).toContain("To the attention of <strong>Jordan</strong>");
    expect(html).not.toContain("@ unit");
  });
  it("is left out with no first name, or only the fallback", () => {
    expect(buildEmailHtml(base({ mergeValues: {} }))).not.toContain("To the attention of");
    expect(buildEmailHtml(base({ mergeValues: { first_name: "", unit: "12B" } }))).not.toContain("To the attention of");
    expect(buildEmailHtml(base({ mergeValues: { first_name: "neighbor", unit: "12B" } }))).not.toContain("To the attention of");
  });
  it("escapes the values", () => {
    expect(attentionLineHtml({ first_name: "<b>", unit: "1&2" })).toBe(
      "To the attention of <strong>&lt;b&gt;</strong> @ unit <strong>1&amp;2</strong>"
    );
  });
  it("is not in the shared web view, which shows title and subtitle", () => {
    const html = buildWebViewHtml(base());
    expect(html).not.toContain("To the attention of");
    expect(html).toContain("Annual Meeting Update");
    expect(html).toContain("Monday at 7pm");
  });
});
