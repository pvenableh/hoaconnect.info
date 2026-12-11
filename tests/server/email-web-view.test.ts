/**
 * The public email web view: sent emails for their audience, drafts for senders only,
 * and never script on the app's origin.
 *
 *  - GET /api/email/view/:id — a draft takes requireAreaWork
 *    (communications) on its community; every answer carries a CSP sandbox
 *    with no allow-scripts / allow-same-origin. Until 2026-11-12 drafts were
 *    public and the community's raw HTML ran on the app's origin;
 *  - GET /api/email/resolve — a draft's web_slug resolves only for senders
 *    (404 otherwise; the slug comes from the subject, so it is guessable).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { H3Event } from "h3";

const h = vi.hoisted(() => ({
  id: "email-sent",
  query: {} as Record<string, string>,
  headers: {} as Record<string, string>,
  rendered: 0,
}));

vi.mock("@directus/sdk", () => ({
  readItem: (collection: string, id: string, query: any) => ({ op: "readItem", collection, id, query }),
  readItems: (collection: string, query: any) => ({ op: "readItems", collection, query }),
}));
vi.mock("#core/server/utils/email-templates-mjml", () => ({
  buildWebViewHtml: () => {
    h.rendered++;
    return "<html><script>alert(1)</script></html>";
  },
}));
vi.mock("#core/server/utils/email-compliance", () => ({ emailComplianceSchema: async () => ({ members: true, emailClass: false }) }));
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);

const view = (await import("#core/server/api/email/view/[id].get")).default as (e: H3Event) => Promise<any>;
const resolve = (await import("#core/server/api/email/resolve.get")).default as (e: H3Event) => Promise<any>;

const ORG = { id: "org-lenox", name: "1033 Lenox", slug: "lenox", settings: null };
const EMAILS: Record<string, any> = {
  "email-sent": { id: "email-sent", status: "sent", subject: "Dues", content: "<p>Hi</p>", email_type: "general", visibility: "public", recipient_filter: "all", organization: ORG },
  "email-owners": { id: "email-owners", status: "sent", subject: "Owners", content: "<p>O</p>", email_type: "general", recipient_filter: "owners", organization: ORG },
  "email-private": { id: "email-private", status: "sent", subject: "Private", content: "<p>P</p>", email_type: "general", visibility: "private", recipient_filter: "all", organization: ORG },
  "email-custom": { id: "email-custom", status: "sent", subject: "Custom", content: "<p>C</p>", email_type: "general", recipient_filter: "custom", recipient_ids: ["m-1"], organization: ORG },
  // No visibility on the row, an unknown one, and a notice to one unit stored as "all" or with no filter.
  "email-unset": { id: "email-unset", status: "sent", subject: "Unset", content: "<p>U</p>", email_type: "general", recipient_filter: "all", organization: ORG },
  "email-odd": { id: "email-odd", status: "sent", subject: "Odd", content: "<p>U</p>", email_type: "general", visibility: "members", recipient_filter: "all", organization: ORG },
  "email-notice": { id: "email-notice", status: "sent", subject: "Past due: unit 4", content: "<p>N</p>", email_type: "announcement", visibility: "private", recipient_filter: "all", organization: ORG },
  "email-notice-null": { id: "email-notice-null", status: "sent", subject: "Past due: unit 5", content: "<p>N</p>", email_type: "announcement", visibility: "private", recipient_filter: null, organization: ORG },
  "email-undelivered": { id: "email-undelivered", status: "sent", subject: "Old", content: "<p>N</p>", email_type: "announcement", visibility: "private", recipient_filter: "all", organization: ORG },
  "email-draft": { id: "email-draft", status: "draft", subject: "Assessment", content: "<p>Draft</p>", email_type: "general", organization: ORG },
};

/** hoa_email_recipients. email-owners and email-custom have none: the filter then decides. */
const RECIPIENTS: Array<{ email: string; member: string }> = [
  ...["email-private", "email-unset", "email-odd", "email-notice", "email-notice-null"].map((email) => ({ email, member: "m-1" })),
  { email: "email-private", member: "m-2" },
];
let canSend: boolean;
let session: any;
let members: any[];

beforeEach(() => {
  h.id = "email-sent";
  h.query = {};
  h.headers = {};
  h.rendered = 0;
  canSend = false;
  session = {};
  members = [];
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message ?? o.statusMessage), o));
  vi.stubGlobal("sendRedirect", (_e: unknown, to: string, code: number) => ({ redirect: to, code }));
  vi.stubGlobal("getUserSession", async () => session);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("getRouterParam", () => h.id);
  vi.stubGlobal("getQuery", () => h.query);
  vi.stubGlobal("setHeader", (_e: unknown, name: string, value: string) => {
    h.headers[name] = value;
  });
  vi.stubGlobal("useRuntimeConfig", () => ({ public: { appUrl: "https://app.test" }, directus: { url: "https://d.test" } }));
  vi.stubGlobal("resolveEmailBranding", () => ({ headerText: null, footerImage: null, homepageUrl: null }));
  vi.stubGlobal("requireAreaWork", async (_e: unknown, org: string, grant: string) => {
    if (!canSend || org !== "org-lenox" || grant !== "communications") {
      throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
    }
  });
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      if (op.op === "readItem") return EMAILS[op.id] ?? null;
      if (op.op === "readItems" && op.collection === "hoa_emails") {
        const ref = op.query.filter._or[0].web_slug._eq;
        const e = Object.values(EMAILS).find((x) => x.id === ref || x.web_slug === ref || `${x.id}-slug` === ref);
        return e ? [{ ...e, organization: e.organization.id }] : [];
      }
      if (op.collection === "hoa_members") return members;
      if (op.collection === "hoa_email_recipients") {
        const { email, member } = op.query.filter;
        return RECIPIENTS.filter((r) => r.email === email._eq && (!member || member._in.includes(r.member)));
      }
      return [];
    },
  }));
});

describe("GET /api/email/view/:id", () => {
  it("serves a sent email to anyone, sandboxed with no script and an opaque origin", async () => {
    await view({} as H3Event);
    expect(h.rendered).toBe(1);
    const csp = h.headers["Content-Security-Policy"];
    expect(csp).toMatch(/^sandbox\b/);
    expect(csp).not.toContain("allow-scripts");
    expect(csp).not.toContain("allow-same-origin");
  });

  it("refuses a draft to someone who can't send for the community, before rendering it", async () => {
    h.id = "email-draft";
    await expect(view({} as H3Event)).rejects.toMatchObject({ statusCode: 403 });
    expect(h.rendered).toBe(0);
  });

  it("shows a draft to a sender, sandboxed and uncached", async () => {
    canSend = true;
    h.id = "email-draft";
    await view({} as H3Event);
    expect(h.rendered).toBe(1);
    expect(h.headers["Content-Security-Policy"]).toMatch(/^sandbox\b/);
    expect(h.headers["Cache-Control"]).toBe("private, no-store");
  });
});

describe("a sent email with a narrower audience", () => {
  const signedIn = (over: Record<string, unknown> = {}) => {
    session = { user: { id: "u-1" } };
    members = [{ id: "m-1", member_type: "owner", ...over }];
  };

  const RESTRICTED = ["email-owners", "email-private", "email-custom", "email-unset", "email-odd", "email-notice", "email-notice-null"];

  it.each(RESTRICTED)("%s: signed out, the view goes to the email's page and its slug asks for a sign-in, with no subject", async (id) => {
    h.id = id;
    expect(await view({} as H3Event)).toEqual({ redirect: `/lenox/announcements/email/${id}`, code: 302 });
    h.query = { org: "lenox", ref: `${id}-slug` };
    const refusal = await resolve({} as H3Event).catch((e) => e);
    expect(refusal).toMatchObject({ statusCode: 401, message: "Sign in to open this email" });
    expect(JSON.stringify(refusal)).not.toContain(EMAILS[id].subject);
    expect(h.rendered).toBe(0);
  });

  it("answers a signed-out guess the same whether the email exists or not", async () => {
    const refusals = [];
    for (const ref of ["email-notice-slug", "email-draft-slug", "nothing-here"]) {
      h.query = { org: "lenox", ref };
      refusals.push(JSON.stringify(await resolve({} as H3Event).catch((e) => e)));
    }
    expect(new Set(refusals).size).toBe(1);
  });

  it.each(RESTRICTED)("%s: shown to a member it was sent to, uncached", async (id) => {
    signedIn();
    h.id = id;
    await view({} as H3Event);
    expect(h.rendered).toBe(1);
    expect(h.headers["Cache-Control"]).toBe("private, no-store");
  });

  it.each(["email-notice", "email-notice-null", "email-unset", "email-undelivered"])("%s: refused to another member, though it is stored as sent to all", async (id) => {
    signedIn({ id: "m-2" });
    h.id = id;
    await expect(view({} as H3Event)).rejects.toMatchObject({ statusCode: 403 });
    h.query = { org: "lenox", ref: `${id}-slug` };
    await expect(resolve({} as H3Event)).rejects.toMatchObject({ statusCode: 404 });
    expect(h.rendered).toBe(0);
  });

  it("refuses a tenant an owners email and an unlisted member a custom one", async () => {
    signedIn({ member_type: "tenant" });
    h.id = "email-owners";
    await expect(view({} as H3Event)).rejects.toMatchObject({ statusCode: 403 });
    signedIn({ id: "m-2" });
    h.id = "email-custom";
    await expect(view({} as H3Event)).rejects.toMatchObject({ statusCode: 403 });
  });

  it.each(["email-owners", "email-notice", "email-undelivered"])("%s: lets communications staff open it", async (id) => {
    session = { user: { id: "u-1" } };
    canSend = true;
    h.id = id;
    await view({} as H3Event);
    expect(h.rendered).toBe(1);
  });
});

describe("GET /api/email/resolve", () => {
  it("resolves a sent email for anyone", async () => {
    h.query = { org: "lenox", ref: "email-sent-slug" };
    expect(await resolve({} as H3Event)).toEqual({ id: "email-sent", subject: "Dues" });
  });

  it("answers 'not found' for a draft to a member who can't send", async () => {
    session = { user: { id: "u-1" } };
    h.query = { org: "lenox", ref: "email-draft-slug" };
    await expect(resolve({} as H3Event)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("resolves a draft for a sender", async () => {
    canSend = true;
    h.query = { org: "lenox", ref: "email-draft-slug" };
    expect(await resolve({} as H3Event)).toEqual({ id: "email-draft", subject: "Assessment" });
  });
});
