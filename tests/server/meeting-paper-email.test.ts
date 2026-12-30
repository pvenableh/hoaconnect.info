/**
 * The meeting paper email through the real send path, for a themed and a classic
 * community (docs/plan-meeting-papers.md §7): a letter either way, with the unit, the
 * board's names, one button into the app and one for the PDF, the PDF linked and never
 * attached, a plain-text part, and every value escaped.
 * Set DUMP_PAPER_EMAIL=/some/dir to write each rendered email there for looking at.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStore, fakeDirectus } from "./support/email-queue-memory";
import { paperEmailParts } from "#core/server/utils/meeting-paper-send";
import { sampleAgenda, sampleMinutes, MEETING } from "./__fixtures__/meeting-paper-samples";

vi.mock("@directus/sdk", async () => (await import("./support/email-queue-memory")).sdkDescriptors);

const sent: any[] = [];
vi.mock("#core/server/utils/sendgrid", async (orig) => ({
  ...(await orig<typeof import("#core/server/utils/sendgrid")>()),
  sendOrganizationEmail: async (m: any) => {
    sent.push(m);
    return { success: true, messageId: `msg-${sent.length}` };
  },
}));
vi.mock("#core/server/utils/org-members", () => ({ scopeRecipientsToOrg: async (_org: string, ids: string[]) => ids }));

const FILE = "0f8fad5b-d9cb-469f-a165-70867728950e";
const base = {
  id: "org-a", name: "Lenox Plaza", slug: "lenox", email: "office@lenox.test", phone: "(305) 555-0142", modules: { payments: false }, hero: { background_image: "hero-id" },
  street_address: "1 Elm St", city: "Austin", state: "TX", zip: "78701", timezone: "America/New_York",
};
const THEMED = { ...base, settings: { from_name: "Lenox Plaza", header_text: "Your community, in one place", email_footer_text: "Questions? Ask the board.", social_links: { instagram: "https://www.instagram.com/lenox", facebook: "https://evil.test/lenox", youtube: "https://www.youtube.com/@lenox" }, colors: [{ primary: "#1e3a8a", secondary: "#1e3a8a", accent: "#f59e0b" }] } };
const CLASSIC = { ...base, settings: { ...THEMED.settings, email_layout: "classic" } };
let org: any = THEMED;
let boardFails = false;
let secret = "";
const PAPER = "1f8fad5b-d9cb-469f-a165-70867728950e";
const term = (id: string, first: string, last: string, title: string, icon: string | null = null) => ({ id, status: "published", sort: 1, title, icon, term_start: "2020-01-01", term_end: null, hoa_member: { id: `m-${id}`, first_name: first, last_name: last } });
const BOARD = [term("1", "Lee", "Park", "president", "🌴"), term("2", "Dana", "O'Kim", "treasurer"), term("3", "Sam", "Ortiz", "member")];
const UNITS = [{ id: "m1", user: "u1", units: [{ is_primary_unit: true, end_date: "2021-01-01", unit_id: { unit_number: "101" } }, { is_primary_unit: false, end_date: null, unit_id: { unit_number: "314" } }] }, { id: "m9", user: null, units: [{ is_primary_unit: true, end_date: null, unit_id: { unit_number: "207" } }] }];

beforeAll(async () => {
  await import("#core/server/utils/transactional-email");
}, 120_000);

beforeEach(async () => {
  sent.length = 0;
  org = THEMED;
  boardFails = false;
  secret = "";
  vi.stubGlobal("useRuntimeConfig", () => ({ public: { appUrl: "https://app.test" }, payLinkSecret: secret, directus: { url: "https://d.test", staticToken: "t" } }));
  for (const m of ["info", "warn", "log"] as const) vi.spyOn(console, m).mockImplementation(() => {});
  const directus = fakeDirectus(new MemoryStore(), { org: THEMED, members: [] });
  const request = directus.request.bind(directus);
  directus.request = async (op: any) => {
    if (op.op === "readItems" && op.collection === "hoa_organizations") return [structuredClone(org)];
    if (op.op === "readItems" && op.collection === "hoa_board_members") {
      if (boardFails) throw new Error("403");
      return BOARD;
    }
    if (op.op === "readItems" && op.collection === "hoa_members" && (op.query?.filter?.user || op.query?.filter?._or)) return UNITS;
    if (op.op === "readUsers") return [{ id: "u1", email: "pat@example.com", first_name: "Pat", notification_preferences: null }].filter((u) => (op.query?.filter?.id?._in ?? []).includes(u.id));
    return request(op);
  };
  vi.stubGlobal("getTypedDirectus", () => directus);
  (await import("#core/server/utils/email-compliance"))._resetEmailComplianceSchemaCache();
});

async function send(kind: "agenda" | "minutes", over: Record<string, any> = {}) {
  const { sendBrandedTransactionalEmail } = await import("#core/server/utils/transactional-email");
  const p = paperEmailParts({
    kind,
    status: kind === "minutes" ? "posted" : "posted",
    blocks: kind === "agenda" ? sampleAgenda() : sampleMinutes(),
    meeting: MEETING,
    org,
    pdfFileId: FILE,
    revised: false,
    ...over,
  });
  const n = await sendBrandedTransactionalEmail({
    organizationId: "org-a", recipientUserIds: ["u1"], subject: p.subject, heading: p.heading, bodyHtml: p.bodyHtml,
    enclosures: p.enclosures, emailType: "notice", category: "meeting", contentPartial: p.contentPartial, letter: true, preheader: p.preheader,
  });
  const dir = process.env.DUMP_PAPER_EMAIL;
  if (dir) {
    const fs = await import("node:fs");
    fs.writeFileSync(`${dir}/${kind}-${org === CLASSIC ? "classic" : "themed"}.html`, sent.at(-1).html);
  }
  return n;
}

describe.each([
  ["themed", THEMED],
  ["classic", CLASSIC],
] as const)("the %s layout", (_name, which) => {
  beforeEach(() => {
    org = which;
  });

  it("an agenda: the subject, the paper whole, the org's header and footer, two buttons", async () => {
    expect(await send("agenda")).toBe(1);
    const { html, text, subject, attachments } = sent[0];
    expect(subject).toBe("Agenda: Board of Directors Meeting, Jan 14");
    for (const c of ["Call to order", "Reserves presentation", "Study findings", "Thursday, January 14, 2027", "Clubhouse, 1033 Lenox Ave", "zoom.us/j/84213005512", "Your community, in one place", "Questions? Ask the board.", "Hello Pat,"]) expect(html).toContain(c);
    expect(html).toContain('href="https://app.test/lenox/meetings"');
    expect(html).toContain(`href="https://app.test/files/${FILE}"`);
    expect(html).toContain("Open the agenda");
    expect(html).toContain("Download the PDF");
    expect(attachments ?? []).toHaveLength(0);
    expect(text).toContain("1. Call to order");
    expect(text).toContain(`https://app.test/files/${FILE}`);
  });

  it("minutes: decisions and action items, then the way to the rest", async () => {
    await send("minutes");
    const { html, subject } = sent[0];
    expect(subject).toBe("Draft minutes: Board of Directors Meeting, Jan 14");
    expect(html).toContain("Decisions at a glance");
    expect(html).toContain("Action items");
    expect(html).toContain("Read the full minutes");
    expect(html).toContain('href="https://app.test/lenox/meetings"');
  });

  it("is a letter: to the person and their unit, signed by the board, white in dark mode", async () => {
    await send("agenda");
    const { html, text } = sent[0];
    expect(html).toContain("To the attention of <strong>Pat</strong> @ unit <strong>314</strong>");
    expect(html).toContain("Board of Directors Meeting: January 14, 2027");
    expect(html).toContain("Sincerely,");
    expect(html).toContain("Lenox Plaza Board of Directors");
    for (const name of ["Lee Park", "Dana O", "Sam Ortiz"]) expect(html).toContain(name);
    expect(html).toContain('<meta name="color-scheme" content="light only"');
    expect(html).toContain("📋 ☑️ Agenda");
    expect(html).not.toContain("Sign in to open");
    expect(html).toContain("🌴");
    // People reply to the email: it goes to the community's address.
    expect(sent[0].replyTo).toEqual({ email: "office@lenox.test", name: "Lenox Plaza" });
    expect(html).not.toContain("Email the board");
    expect(html).toContain('src="https://app.test/images/email/request-white.png"');
    expect(html).toContain('href="https://app.test/lenox/requests?new=request"');
    expect(html).toMatch(/requests\?new=request"[^>]*><img[^>]*>Request<\/a>/);
    expect(html).toContain("We are here for you");
    expect(html).toContain("/assets/hero-id?key=email-callout");
    // Square corners: classic Outlook draws no others, so every inbox gets the same email.
    expect(html.match(/border-radius:\s*[1-9][^;"]*/g) ?? []).toEqual([]);
    // The board's names, the buttons, the callout, then the links inside it, in both parts.
    for (const part of [html, text]) {
      const at = ["Ortiz", "Open the agenda", "Download the PDF", "We are here for you", "/requests?new=request"].map((w) => part.lastIndexOf(w));
      expect(at).toEqual([...at].sort((a, b) => a - b));
      expect(at[0]).toBeGreaterThan(-1);
    }
    for (const part of [html, text]) expect(part).not.toContain("Questions, concerns or ideas");
    expect(text).toContain("We are here for you\nRequest: ");
    expect(html).toContain('href="https://www.instagram.com/lenox"');
    expect(html).toContain('alt="YouTube"');
    expect(html).not.toContain("evil.test");
    expect(text).toContain("Instagram: https://www.instagram.com/lenox");
    expect(html).toContain("305.555.0142");
    expect(html).toContain('href="tel:3055550142"');
    expect(html).not.toContain("/lenox/payments");
    expect(text).toContain("Request: https://app.test/lenox/requests?new=request");
    expect(html).toContain("Below are the meeting's date, time and agenda. Thursday");
    expect(text).toContain("Sincerely,\nLenox Plaza Board of Directors");
    expect(text).toContain("Lee Park - President");
  });

  it.each([
    ["no brand colours", undefined, "#333333"],
    ["colours too light for white words", [{ primary: "#8f8f8f", accent: "#00E1FF" }], "#333333"],
    ["a readable primary", [{ primary: "#454545", accent: "#c9a96e" }], "#454545"],
  ])("the button with %s", async (_what, colors, want) => {
    org = { ...which, settings: { ...which.settings, colors } };
    expect(await send("agenda")).toBe(1);
    expect(sent[0].html).toContain(`bgcolor="${want}"`);
    expect(sent[0].html).not.toContain("#3b82f6");
  });

  it("no phone, no email, no social pages: nothing stands in their place", async () => {
    org = { ...which, phone: null, email: null, hero: null, settings: { ...which.settings, social_links: null } };
    expect(await send("agenda")).toBe(1);
    const { html, text } = sent[0];
    for (const gone of ["tel:", "mailto:", "instagram", "youtube", "null", "undefined"]) expect(html.toLowerCase()).not.toContain(gone);
    expect(text).not.toMatch(/null|undefined|Instagram/);
    // No photo, so the community's colour.
    expect(html).toContain("We are here for you");
    expect(html).not.toContain("/assets/");
  });

  it("the links stand on their own when the callout is off, and an admin's own line shows under them", async () => {
    org = { ...which, settings: { ...which.settings, email_callout: { off: true } } };
    await send("agenda");
    expect(sent[0].html).not.toContain("We are here for you");
    expect(sent[0].html).toContain("/images/email/request.png");
    org = { ...which, settings: { ...which.settings, email_callout: { message: "Office hours are 9 to 5." } } };
    await send("agenda");
    expect(sent[1].html.indexOf("Office hours")).toBeGreaterThan(sent[1].html.indexOf("request-white.png"));
  });

  it.each([
    ["https://www.1033lenox.com/", "1033LENOX.COM", true],
    ["https://www.hoaconnect.info/payments-test", "HOACONNECT.INFO/PAYMENTS-TEST", false],
  ])("the site %s and the phone stay on one line each", async (homepage_url, label, beside) => {
    org = { ...which, settings: { ...which.settings, homepage_url } };
    await send("agenda");
    const { html } = sent[0];
    expect(html).toMatch(new RegExp(`white-space: nowrap;">${label.replace(/[./]/g, "\\$&")}</a>`));
    const between = html.slice(html.indexOf(`>${label}<`), html.indexOf("305.555.0142"));
    expect(between.includes("mj-column-per-100")).toBe(!beside);
  });

  it("the building graphic closes the email", async () => {
    org = { ...which, settings: { ...which.settings, footer_image: "building-id", homepage_url: "https://lenox.test" } };
    await send("agenda");
    const { html } = sent[0];
    expect(html).toContain("/assets/building-id?key=email-footer");
    expect(html.indexOf("building-id")).toBeGreaterThan(html.indexOf("305.555.0142"));
  });

  it("both buttons open without an account, except a board-only meeting's", async () => {
    secret = Buffer.alloc(32, 7).toString("base64");
    await send("agenda", { paperId: PAPER });
    const { html } = sent[0];
    expect(html).toMatch(/href="https:\/\/app\.test\/files\/paper\/[\w-]{50}\?open=1"/);
    expect(html).toMatch(/href="https:\/\/app\.test\/files\/paper\/[\w-]{50}"/);
    expect(html).not.toContain(`/files/${FILE}`);
    await send("agenda", { paperId: PAPER, meeting: { ...MEETING, target_audience: "board_members" } });
    expect(sent[1].html).not.toContain("/files/paper/");
    expect(sent[1].html).toContain(`/files/${FILE}`);
  });

  it("a member with no account gets the same letter, with their unit and their own unsubscribe link", async () => {
    const { sendBrandedTransactionalEmail } = await import("#core/server/utils/transactional-email");
    const p = paperEmailParts({ kind: "agenda", status: "posted", blocks: sampleAgenda(), meeting: MEETING, org, pdfFileId: FILE, revised: false });
    const token = "a".repeat(32);
    const n = await sendBrandedTransactionalEmail({
      organizationId: "org-a", recipientUserIds: [], recipientAddresses: [{ email: "lou@example.com", first_name: "Lou", memberId: "m9", unsubscribeToken: token }],
      subject: p.subject, bodyHtml: p.bodyHtml, enclosures: p.enclosures, emailType: "notice", category: "meeting", contentPartial: p.contentPartial, letter: true,
    });
    expect(n).toBe(1);
    expect(sent[0].to).toBe("lou@example.com");
    expect(sent[0].html).toContain("To the attention of <strong>Lou</strong> @ unit <strong>207</strong>");
    expect(sent[0].html).toContain(`/unsubscribe?token=${token}`);
    expect(sent[0].headers["List-Unsubscribe"]).toContain(token);
  });

  it("still goes out, unsigned by name, when the board can't be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    boardFails = true;
    expect(await send("agenda")).toBe(1);
    expect(sent[0].html).toContain("Lenox Plaza Board of Directors");
    expect(sent[0].html).not.toContain("Lee Park");
  });

  it("no stored PDF, no PDF button", async () => {
    await send("agenda", { pdfFileId: null });
    expect(sent[0].html).not.toContain("Download the PDF");
    expect(sent[0].html).not.toContain("/files/");
  });

  it("a paper's text can't become markup", async () => {
    const evil = '<script>alert(1)</script><img src=x onerror=1>';
    await send("agenda", {
      meeting: { ...MEETING, title: evil, location: evil },
      blocks: [{ id: "i", type: "item", text: evil, children: [] }],
    });
    const { html } = sent[0];
    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
});

describe("escaping in the board's letter", () => {
  it("writes a community's name and a subject with & once-escaped, header to footer", async () => {
    org = { ...CLASSIC, name: "O'Brien & Sons", legal_name: "O'Brien & Sons <LLC>" };
    const { sendBrandedTransactionalEmail } = await import("#core/server/utils/transactional-email");
    await sendBrandedTransactionalEmail({ organizationId: "org-a", recipientUserIds: ["u1"], subject: "Pool & patio", heading: "Hello", bodyHtml: "<p>Words.</p>", letter: true });
    const { html, subject, text } = sent[0];
    expect(subject).toBe("Pool & patio");
    expect(html).toContain("<title>Pool &amp; patio</title>");
    expect(html).toMatch(/<h3[^>]*>Pool &amp; patio<\/h3>/);
    expect(html).toContain("O'Brien &amp; Sons Board of Directors");
    expect(html).toContain("O'Brien &amp; Sons &lt;LLC&gt;");
    expect(html).not.toContain("&amp;amp;");
    expect(html).not.toContain("O'Brien & Sons");
    expect(text).toContain("O'Brien & Sons Board of Directors");
  });
});
