/**
 * E4: raw MJML / builder emails carry the same branded footer as visual mode —
 * sign-off, board list (per-send switch), address, ©, the compliance block once.
 */
import { describe, expect, it } from "vitest";
import { buildEmailHtml, buildRawEmailHtml, RAW_FOOTER_MARKER } from "#core/server/utils/email-templates-mjml";

const organization: any = {
  id: "o1",
  name: "Oak HOA",
  legal_name: "Oak Homeowners Association, Inc.",
  street_address: "12 Oak Lane",
  city: "Miami",
  state: "FL",
  zip: "33139",
  email: "board@oak.test",
};
const footer = { html: '<span class="email-compliance-footer">Unsubscribe-HERE</span>', text: "Unsubscribe-HERE" };
const board = [{ name: "Pat Board", title: "president" }];
const opts = (over: any = {}) => ({
  organization,
  emailType: "newsletter" as const,
  directusUrl: "https://d",
  complianceFooter: footer,
  ...over,
});
const MJML = "<mjml><mj-body><mj-section><mj-column><mj-text>Mine</mj-text></mj-column></mj-section></mj-body></mjml>";
const count = (s: string, needle: string) => s.split(needle).length - 1;

describe("buildRawEmailHtml with the branded footer", () => {
  it("MJML: © line, address, one compliance block, after the author's content", () => {
    const html = buildRawEmailHtml(MJML, opts());
    expect(html).toContain(`© ${new Date().getFullYear()} Oak Homeowners Association, Inc.`);
    expect(html).toContain("12 Oak Lane, Miami, FL, 33139");
    expect(html).toContain("board@oak.test");
    expect(count(html, "Unsubscribe-HERE")).toBe(1);
    expect(html.indexOf("Unsubscribe-HERE")).toBeGreaterThan(html.indexOf("Mine"));
  });

  it("plain HTML: footer before </body>, still once", () => {
    const html = buildRawEmailHtml("<html><body><p>Mine</p></body></html>", opts());
    expect(html).toContain("© ");
    expect(count(html, "Unsubscribe-HERE")).toBe(1);
    expect(html.indexOf("Unsubscribe-HERE")).toBeGreaterThan(html.indexOf("Mine"));
    expect(html.indexOf("Unsubscribe-HERE")).toBeLessThan(html.lastIndexOf("</body>"));
  });

  it("board list follows the switch", () => {
    expect(buildRawEmailHtml(MJML, opts({ boardMembers: board }))).toContain("Pat Board");
    expect(buildRawEmailHtml(MJML, opts({ boardMembers: undefined }))).not.toContain("Pat Board");
  });

  it("an <!-- @FOOTER --> marker places the footer there and it is not added twice", () => {
    const src = MJML.replace("<mj-section>", `${RAW_FOOTER_MARKER}<mj-section>`);
    const html = buildRawEmailHtml(src, opts());
    expect(count(html, "Unsubscribe-HERE")).toBe(1);
    expect(html.indexOf("Unsubscribe-HERE")).toBeLessThan(html.indexOf("Mine"));
    const plain = buildRawEmailHtml(`<p>a</p>${RAW_FOOTER_MARKER}<p>b</p>`, opts());
    expect(count(plain, "Unsubscribe-HERE")).toBe(1);
    expect(plain.indexOf("Unsubscribe-HERE")).toBeLessThan(plain.indexOf("<p>b</p>"));
  });

  it("without footer options the content is untouched (assemble validation)", () => {
    expect(buildRawEmailHtml("<p>x</p>")).toBe("<p>x</p>");
    expect(buildRawEmailHtml(MJML)).not.toContain("©");
  });

  it("matches visual mode's footer text", () => {
    const visual = buildEmailHtml({ ...opts({ boardMembers: board }), subject: "S", content: "<p>Hi</p>" });
    const raw = buildRawEmailHtml(MJML, opts({ boardMembers: board }));
    for (const s of ["Pat Board", "12 Oak Lane, Miami, FL, 33139", "board@oak.test", "Unsubscribe-HERE", "All rights reserved."]) {
      expect(visual).toContain(s);
      expect(raw).toContain(s);
    }
  });
});
