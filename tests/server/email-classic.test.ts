/**
 * The "classic" email layout (block_settings.email_layout = 'classic'): a white
 * page after 1033 Lenox's legacy SendGrid template, in the sent email, the
 * composer preview (same builder) and the View in Browser page.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildEmailHtml, buildRawEmailHtml, buildWebViewHtml, isClassicLayout } from "#core/server/utils/email-templates-mjml";

/** MJML spreads tags over lines; collapse whitespace so the assertions read as markup. */
const flat = (h: string) => h.replace(/\s+/g, " ").replace(/> </g, "><");

const org = (settings: any = null) =>
  ({
    id: "org-1",
    name: "Lenox Plaza",
    legal_name: "Lenox Plaza Association Inc.",
    phone: "786-395-3049",
    street_address: "1033 Lenox Ave",
    settings,
  }) as any;

const classic = { email_layout: "classic", colors: [{ primary: "#0f766e" }], logo: { id: "logo-id", width: 400, height: 170 } };

const base = {
  subject: "Annual meeting update",
  subtitle: "Hybrid meeting",
  content: "<p>First paragraph.</p><ul><li>One</li><li>Two</li></ul><p>Link <a href=\"https://x.example/a\">here</a></p>",
  emailType: "announcement" as const,
  greeting: "Hello {{first_name}},",
  salutation: "Sincerely",
  boardMembers: [
    { name: "Ada Lovelace", title: "president" },
    { name: "Alan Turing", title: "treasurer" },
  ],
  mergeValues: { first_name: "Grace", unit: "4B" },
  directusUrl: "https://cms.example",
  webViewUrl: "https://site.example/announcements/email/abc",
  headerText: "Official Communication of {name}",
  footerImage: "photo-id",
  homepageUrl: "https://1033lenox.com",
  footerText: "Questions? Reply to this email.",
  complianceFooter: { html: "COMPLIANCE-FOOTER-HTML", text: "COMPLIANCE-FOOTER-TEXT" },
};

// Set here, not in beforeAll: the emails below are built while the tests are collected.
vi.useFakeTimers();
vi.setSystemTime(new Date("2026-12-09T12:00:00Z"));
beforeAll(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterAll(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("isClassicLayout", () => {
  it("is true only for 'classic'", () => {
    expect(isClassicLayout({ email_layout: "classic" } as any)).toBe(true);
    expect(isClassicLayout({ email_layout: "themed" } as any)).toBe(false);
    expect(isClassicLayout({} as any)).toBe(false);
    expect(isClassicLayout(null)).toBe(false);
  });
});

describe("classic email", () => {
  const html = flat(buildEmailHtml({ ...base, organization: org(classic) }));

  it("is a white 600px page with no brand bands", () => {
    expect(html).toContain('background-color:#ffffff');
    expect(html).toMatch(/max-width:600px/);
    expect(html).not.toMatch(/background(-color)?:\s*#0f766e/i);
    expect(html).not.toContain("border-radius:8px"); // no logo plate
  });

  it("has the tiny #414141 view-in-browser bar linking the web page", () => {
    expect(html).toContain("#414141");
    expect(html).toContain("font-size:6px");
    expect(html).toContain("https://site.example/announcements/email/abc");
    expect(html).toMatch(/Open this email in a Web browser/i);
  });

  it("links a 175px logo to the site", () => {
    expect(html).toContain("https://cms.example/assets/logo-id?key=email-logo");
    expect(html).toMatch(/<a href="https:\/\/1033lenox\.com"[^>]*>\s*<img[^>]*width="175"/);
  });

  it("sets the attention line, title and subtitle like the legacy template", () => {
    expect(html).toContain("To the attention of <strong>Grace</strong> @ unit <strong>4B</strong>");
    expect(html).toMatch(/<h3 style="font-weight: 500;[^"]*font-size: 19px; text-transform: uppercase/);
    expect(html).toMatch(/<h5 style="font-weight: 400;[^"]*font-size: 12px/);
    expect(html).toContain("border-top:solid 1px lightgrey");
  });

  it("sets the body at 13px with 13px paragraph margins and a 40px flush list", () => {
    expect(html).toContain("font-size:13px");
    expect(html).toContain('<p style="margin: 13px 0;">Hello Grace,</p>');
    expect(html).toContain('<ul style="margin: 13px 0; padding-left: 40px;">');
    expect(html).toContain('<li style="margin: 0;">One</li>');
  });

  it("signs off, draws the board, and has the contact row, © line, photo and compliance footer", () => {
    expect(html).toContain("Sincerely,");
    expect(html).toMatch(/font-weight: 500;">Lenox Plaza</);
    expect(html).toContain("Ada Lovelace");
    expect(html).toContain("1033LENOX.COM");
    expect(html).toContain("786.395.3049");
    expect(html).toContain('href="tel:7863953049"');
    expect(html).toContain("letter-spacing:0.3em");
    expect(html).toContain("© 2026 Lenox Plaza Association Inc.");
    expect(html).toMatch(/<a href="https:\/\/1033lenox\.com"[^>]*>\s*<img[^>]*assets\/photo-id[^>]*width="250"/);
    expect(html).toContain("Questions? Reply to this email.");
    expect(html).toContain("COMPLIANCE-FOOTER-HTML");
    expect(html.indexOf("COMPLIANCE-FOOTER-HTML")).toBeGreaterThan(html.indexOf("assets/photo-id"));
  });

  it("fits a square logo into 80px and sets the type in Avenir without web fonts", () => {
    const sq = flat(buildEmailHtml({ ...base, organization: org({ ...classic, logo: { id: "sq", width: 500, height: 500 }, theme: "modern" }) }));
    expect(sq).toContain("width:80px");
    expect(sq).toContain("Avenir");
    expect(sq).not.toContain("fonts.googleapis.com");
  });

  it("gives an alert a red, siren-marked title", () => {
    const alert = buildEmailHtml({ ...base, emailType: "alert", organization: org(classic) });
    expect(alert).toContain("color: red");
    expect(alert).toContain("🚨 Annual meeting update");
  });

  it("leaves out the bar and the attention line when there is no web view or recipient", () => {
    const bare = buildEmailHtml({ ...base, webViewUrl: undefined, mergeValues: undefined, organization: org(classic) });
    expect(bare).not.toMatch(/Open this email in a Web browser/i);
    expect(bare).not.toContain("To the attention of");
  });

  it("is untouched for a themed (or unset) org", () => {
    for (const s of [null, { email_layout: "themed", colors: [{ primary: "#0f766e" }] }]) {
      const themed = buildEmailHtml({ ...base, organization: org(s) });
      expect(themed).not.toContain("#414141");
      expect(themed).not.toContain("border-top:solid 1px lightgrey");
    }
  });
});

describe("classic web view and raw footer", () => {
  it("renders the web page as the classic email without the bar", () => {
    const html = buildWebViewHtml({ ...base, organization: org(classic) } as any);
    expect(html).toContain("font-weight: 500;");
    expect(html).toContain("1033LENOX.COM");
    expect(html).not.toMatch(/Open this email in a Web browser/i);
    expect(html).not.toContain("To the attention of");
    expect(html).toContain("Hello neighbor,");
  });

  it("gives raw/builder emails the classic footer", () => {
    const html = buildRawEmailHtml("<mjml><mj-body></mj-body></mjml>", { ...base, organization: org(classic) });
    expect(html).toContain("1033LENOX.COM");
    expect(html).toContain("COMPLIANCE-FOOTER-HTML");
  });
});
