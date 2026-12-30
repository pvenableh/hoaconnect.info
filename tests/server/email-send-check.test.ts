/**
 * POST /api/org/communications/send-check: the dry run behind the send dialog. The same
 * people and the same merge values as send.post.ts, and not one write.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStore, fakeDirectus } from "./support/email-queue-memory";

vi.mock("@directus/sdk", async () => (await import("./support/email-queue-memory")).sdkDescriptors);
const sendgrid = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@sendgrid/mail", () => ({ default: { send: sendgrid.send, setApiKey: vi.fn(), setTimeout: vi.fn() } }));

const ORG = { id: "org-a", name: "Oak Court", street_address: "1 Elm St", city: "Miami", state: "FL", zip: "33101", settings: {} };
const unit = (n: string, member_type: string) => [{ is_primary_unit: true, member_type, unit_id: { unit_number: n } }];
const MEMBERS = [
  { id: "m1", first_name: "Ana", email: "ana@x.test", units: unit("1A", "owner") },
  { id: "m2", first_name: "", email: "bo@x.test", units: unit("2A", "tenant") },
  { id: "m3", first_name: "Cy", email: "cy@x.test", units: unit("3A", "owner"), email_community_opt_out: true },
  { id: "m4", first_name: "Di", email: null, units: unit("4A", "owner") },
  { id: "m5", first_name: "Ed", email: "ed@x.test", units: [] },
];

let store: MemoryStore;
let directus: ReturnType<typeof fakeDirectus>;
let org: any;
let body: any;
const run = async () => ((await import("#core/server/api/org/communications/send-check.post")).default as any)({});

beforeEach(async () => {
  org = { ...ORG };
  store = new MemoryStore();
  directus = fakeDirectus(store, { org, members: structuredClone(MEMBERS) });
  body = {
    organizationId: "org-a",
    recipientFilter: "all",
    emailType: "announcement",
    contentMode: "visual",
    subject: "Hi",
    content: "<p>x</p>",
  };
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("createError", (e: any) => Object.assign(new Error(e.message), e));
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: "u1" } }));
  vi.stubGlobal("readBody", async () => body);
  vi.stubGlobal("requireAreaWork", async (_e: unknown, o: string, area: string) => {
    if (o !== "org-a" || area !== "communications") throw Object.assign(new Error("403"), { statusCode: 403 });
  });
  vi.stubGlobal("useRuntimeConfig", () => ({ public: { appUrl: "https://app.test" }, directus: {} }));
  vi.stubGlobal("getTypedDirectus", () => directus);
  (await import("#core/server/utils/email-compliance"))._resetEmailComplianceSchemaCache();
});

describe("send-check", () => {
  it("resolves the audience, says who is skipped and why, and writes nothing", async () => {
    const res = await run();
    expect(res.people.map((p: any) => [p.id, p.held])).toEqual([
      ["m1", null],
      ["m2", null],
      ["m3", "opted_out"],
      ["m5", null],
    ]);
    expect(res).toMatchObject({ alreadySent: false, refusal: null, blanks: [], foreign: [] });
    expect(directus.ops.filter((o: any) => /^(create|update|delete)/.test(o.op))).toEqual([]);
    expect(sendgrid.send).not.toHaveBeenCalled();
  });

  it("owners, tenants and a chosen list resolve as the send does", async () => {
    const ids = async (over: object) => {
      Object.assign(body, over);
      return (await run()).people.map((p: any) => p.id);
    };
    expect(await ids({ recipientFilter: "owners" })).toEqual(["m1", "m3"]);
    expect(await ids({ recipientFilter: "tenants" })).toEqual(["m2"]);
    expect(await ids({ recipientFilter: "custom", recipientIds: ["m5"] })).toEqual(["m5"]);
    expect(await ids({ recipientFilter: "custom", recipientIds: [] })).toEqual([]);
  });

  it("an essential email reaches someone who opted out of community mail", async () => {
    Object.assign(body, { emailType: "notice", emailClass: "essential" });
    expect((await run()).people.every((p: any) => p.held === null)).toBe(true);
  });

  it("names the people a tag is blank for, skips one with a fallback, and flags the sign-off", async () => {
    Object.assign(body, { content: "<p>{{first_name}} {{unit}} {{vehicle|none}} {{frist}}</p>", salutation: "Yours, {{org_name}}" });
    const res = await run();
    expect(res.blanks).toEqual([{ tag: "{{unit}}", missing: ["m5"] }]);
    expect(res.foreign).toEqual(["{{frist}}", "{{org_name}}"]);
  });

  it("says when the email already went, and what the server would refuse", async () => {
    store.addEmail({ id: "e1", organization: "org-a", status: "sent" } as any);
    body.emailId = "e1";
    org.street_address = null;
    const res = await run();
    expect(res.alreadySent).toBe(true);
    expect(res.refusal).toContain("no mailing address");
  });

  it("refuses a missing audience, another community and another community's email", async () => {
    body.recipientFilter = undefined;
    await expect(run()).rejects.toMatchObject({ statusCode: 400 });
    body.recipientFilter = "all";
    store.addEmail({ id: "e2", organization: "org-b", status: "draft" } as any);
    body.emailId = "e2";
    await expect(run()).rejects.toMatchObject({ statusCode: 404 });
    body.organizationId = "org-b";
    await expect(run()).rejects.toMatchObject({ statusCode: 403 });
  });
});
