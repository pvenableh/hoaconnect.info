// The launch email as a letter from the board (branded docs BD.5): the logo,
// the board's sign-off, everything from the community escaped, and the send
// queue adding only the recipient's footer to it.
import { describe, expect, it } from "vitest";
import { renderLaunchEmail, type LaunchEmailInput } from "#core/server/utils/launch-email";
import { buildRenderContext, FOOTER_SENTINEL, renderMessage } from "#core/server/utils/email-send-render";
import { LAUNCH_BODY_FIELD, LAUNCH_EMAIL_CONTENT, SNAPSHOT_BYTES, snapshotBatchSize } from "#core/server/utils/launch-send";

const org = {
  id: "o1", name: "A & B <HOA>", slug: "ab", street_address: "1 Main St", city: "Miami Beach", state: "FL", zip: "33139", email: "board@ab.example",
  settings: { colors: [{ primary: "#336699" }], logo: { id: "logo-file", width: 400, height: 100 }, email_footer_text: "Ask the board." },
};
const input = (extra: Partial<LaunchEmailInput> = {}): LaunchEmailInput => ({
  organization: org,
  board: [{ name: "Pat Lee", title: "president" }] as any,
  appUrl: "https://app.test",
  directusUrl: "https://d.test",
  subject: "How to pay",
  intro: "Hello <script>x</script>",
  signOff: "The Board of Directors",
  greeting: "Ana and Luis",
  unit: "101",
  bill: {
    homes: [{ label: "Unit 101", rows: [{ text: "Dues {{x}}", amount: "$533.33" }] }],
    owedToday: "$1,606.67", firstBills: [{ text: "January dues", amount: "$533.33" }], later: [], toPayNow: "$2,673.33", nothingWords: null, notes: [], duesWords: [],
  } as any,
  link: { url: "https://app.test/pay/TOKEN", shortUrl: "https://app.test/p/ab", worksUntil: "Feb 16, 2027" },
  feeWords: "pay by bank",
  checkWords: "Mail a check.",
  complianceFooter: { html: FOOTER_SENTINEL, text: FOOTER_SENTINEL },
  ...extra,
});

describe("the launch email", () => {
  it("is the board's letter in the community's dress, escaped", () => {
    const { html } = renderLaunchEmail(input());
    expect(html).toContain("https://d.test/assets/logo-file?");
    expect(html).toContain("Dear Ana and Luis,");
    expect(html).toContain("Pat Lee");
    expect(html).toContain("A &amp; B &lt;HOA&gt; Board of Directors");
    expect(html).toContain("Ask the board.");
    expect(html).toContain("&lt;script&gt;x&lt;/script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<HOA>");
    expect(html).toContain("https://app.test/pay/TOKEN");
    expect(html).toContain("Or type app.test/p/ab into any browser.");
    // The bills ahead under their own heading, after Owed today.
    expect(html.indexOf("Bills coming due")).toBeGreaterThan(html.indexOf("Owed today"));
  });

  it("shows the icon beside the name when the community has an icon and no logo, and the logo alone when it has one", () => {
    const iconOnly = { ...org, settings: { ...org.settings, logo: null, icon: "icon-file" } };
    const { html } = renderLaunchEmail(input({ organization: iconOnly }));
    expect(html).toContain("https://d.test/assets/icon-file?key=email-icon");
    expect(html).toContain("A &amp; B &lt;HOA&gt;</span>");
    const withLogo = renderLaunchEmail(input({ organization: { ...org, settings: { ...org.settings, icon: "icon-file" } } })).html;
    expect(withLogo).not.toContain("assets/icon-file");
    expect(renderLaunchEmail(input({ organization: { ...org, settings: { ...org.settings, logo: null } } })).html).not.toContain("key=email-icon");
  });

  it("has no button without a link, and signs with the board's own words when it wrote them", () => {
    const { html } = renderLaunchEmail(input({ link: null, signOff: "Your treasurer" }));
    expect(html).not.toContain("See Your Bill and Pay");
    expect(html).toContain("Your treasurer");
    expect(html).not.toContain("HOA&gt; Board of Directors");
  });

  it("goes through the queue with its own footer only, and a readable text part", () => {
    const body = renderLaunchEmail(input()).html;
    const ctx = buildRenderContext({
      emailId: "e1", org: org as any, emailClass: "essential", mailingAddress: "1 Main St",
      email: { subject: "How to pay", content: LAUNCH_EMAIL_CONTENT, email_type: "notice", content_mode: "mjml", include_board_footer: false },
      boardMembers: [], attachments: [], config: { appUrl: "https://app.test", directusUrl: "https://d.test" },
    });
    const msg = renderMessage(ctx, { toEmail: "ana@example.test", fields: { [LAUNCH_BODY_FIELD]: body } }, null);
    expect(msg.html.match(/Sincerely/g)).toHaveLength(1);
    expect(msg.html).not.toContain(FOOTER_SENTINEL);
    expect(msg.text).toContain("Dear Ana and Luis,");
    expect(msg.text).toContain("See Your Bill and Pay: https://app.test/pay/TOKEN");
    expect(msg.text).not.toMatch(/\{margin|@media|<div|<table|FOOTERSENTINEL/);
    expect(msg.text!.match(/Sincerely/g)).toHaveLength(1);
  });

  it("keeps a snapshot request under the payload cap", () => {
    const html = renderLaunchEmail(input()).html;
    const rows = Array.from({ length: 200 }, () => ({ member_fields: { [LAUNCH_BODY_FIELD]: html } })) as any[];
    const size = snapshotBatchSize(rows);
    expect(size).toBeGreaterThan(5);
    expect(Buffer.byteLength(JSON.stringify(rows.slice(0, size)))).toBeLessThanOrEqual(SNAPSHOT_BYTES);
    console.info("[launch-email] bytes per letter:", Buffer.byteLength(html), "rows per request:", size);
  });
});
