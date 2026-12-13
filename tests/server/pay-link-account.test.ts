// POST /api/pay/[token]/account — "Create your account" (docs/spec-pay-link.md §3.5, D-114; S10).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { H3Event } from "h3";
import { signPayToken } from "#core/shared/billing/pay-link-token";

const invite = vi.fn();
vi.mock("#core/server/utils/invitations", () => ({ issueInvitations: (...a: unknown[]) => invite(...a) }));
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);

const handler = (await import("#core/server/api/pay/[token]/account.post")).default as (e: H3Event) => Promise<any>;
const { resetPayLinkBudget } = await import("#core/server/utils/pay-links");

const KEY = Buffer.alloc(32, 7);
const ORG = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const LINK = "44444444-4444-4444-8444-444444444444";
const ADMIN = "88888888-8888-4888-8888-888888888888";
const EXP = Math.floor(Date.now() / 1000) + 30 * 86_400;
const event = {} as H3Event;

let token: string;
let headers: Record<string, string>;
let linkRow: Record<string, any>;
let extra: Record<string, any[]>;
let batches: Array<Record<string, any>>;
let limits: Map<string, number>;

beforeEach(() => {
  vi.clearAllMocks();
  resetPayLinkBudget();
  token = signPayToken({ linkId: LINK, exp: EXP }, KEY);
  headers = { "content-type": "application/json" };
  limits = new Map();
  batches = [];
  linkRow = {
    id: LINK,
    expires_at: new Date(EXP * 1000).toISOString(),
    revoked_at: null,
    card_failures: null,
    opened_count: 1,
    organization: { id: ORG, name: "Oak Court HOA", slug: "oak-court", is_demo: false, modules: {}, payments_test_mode: true },
    member: { id: MEMBER, status: "active", email: " Jane.Owner@Example.com ", user: null },
  };
  extra = {
    member: [{ id: MEMBER, first_name: "Jane", last_name: "Owner", member_type: "owner", role: "role-member" }],
    admins: [
      { id: "m-a", user: { id: "no-name", first_name: null, email: "x@example.com" } },
      { id: "m-b", user: { id: ADMIN, first_name: "Pat", last_name: "Lee", email: "pat@example.com" } },
    ],
    recent: [],
  };
  invite.mockResolvedValue([{ id: "inv-1", email: "jane.owner@example.com", expires_at: "x" }]);
  vi.stubGlobal("useRuntimeConfig", () => ({ payLinkSecret: KEY.toString("base64"), payLinkSecretPrevious: "", public: { appUrl: "https://app.test", directusRoleHoaAdmin: "role-admin", directusRoleMember: "role-member" } }));
  vi.stubGlobal("getRouterParam", () => token);
  vi.stubGlobal("getRequestHeader", (_e: unknown, n: string) => headers[n.toLowerCase()]);
  vi.stubGlobal("getRequestURL", () => new URL("https://app.test/api/pay/x/account"));
  vi.stubGlobal("setResponseHeaders", () => undefined);
  vi.stubGlobal("clientIp", () => "203.0.113.7");
  vi.stubGlobal("isStripeLiveMode", () => false);
  vi.stubGlobal("rateLimit", (key: string, max: number) => {
    const n = (limits.get(key) ?? 0) + 1;
    limits.set(key, n);
    return n <= max;
  });
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    batches.push(specs);
    if (specs.link) return { link: [linkRow] };
    return extra;
  });
});

describe("POST /api/pay/[token]/account", () => {
  it("a household with an account is sent to sign in, with nothing sent", async () => {
    linkRow.member.user = { id: "u-1", email: "jane.user@example.com" };
    expect(await handler(event)).toEqual({ next: "sign_in", url: "/auth/login?redirect=/oak-court/payments%23autopay" });
    expect(invite).not.toHaveBeenCalled();
    expect(batches).toHaveLength(1);
  });

  it("invites the roster address only, from an admin with a name, as the member's role", async () => {
    expect(await handler(event)).toEqual({ next: "check_email" });
    expect(invite).toHaveBeenCalledTimes(1);
    const [common, people] = invite.mock.calls[0]!;
    expect(common).toEqual({ organizationId: ORG, roleId: "role-member", invitedByUserId: ADMIN, inviterName: "Pat Lee" });
    expect(people).toEqual([{ email: "jane.owner@example.com", firstName: "Jane", lastName: "Owner", memberType: "owner", unitId: null }]);
    expect(JSON.stringify(batches[1].recent.filter)).toContain("jane.owner@example.com");
  });

  it("no email on file: ask the association", async () => {
    linkRow.member.email = null;
    expect(await handler(event)).toEqual({ next: "ask_association" });
    expect(invite).not.toHaveBeenCalled();
  });

  it.each(["inactive", "archived"])("a member who is %s gets no invitation: ask the association", async (status) => {
    linkRow.member.status = status;
    expect(await handler(event)).toEqual({ next: "ask_association" });
    expect(invite).not.toHaveBeenCalled();
  });

  it("no admin who can send it: ask the association", async () => {
    extra.admins = [];
    expect(await handler(event)).toEqual({ next: "ask_association" });
    expect(invite).not.toHaveBeenCalled();
  });

  it("once a day per household: a second call sends nothing", async () => {
    await handler(event);
    expect(await handler(event)).toEqual({ next: "check_email" });
    expect(invite).toHaveBeenCalledTimes(1);
  });

  it("an invitation sent in the last day is not sent again (survives a restart)", async () => {
    extra.recent = [{ id: "inv-0" }];
    expect(await handler(event)).toEqual({ next: "check_email" });
    expect(invite).not.toHaveBeenCalled();
  });

  it("refuses a bad token, a revoked link, a demo community and a foreign origin", async () => {
    token = signPayToken({ linkId: LINK, exp: EXP }, Buffer.alloc(32, 9));
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 404 });
    token = signPayToken({ linkId: LINK, exp: EXP }, KEY);
    linkRow.revoked_at = new Date().toISOString();
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 404 });
    linkRow.revoked_at = null;
    linkRow.organization.is_demo = true;
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 403, data: { reason: "demo" } });
    linkRow.organization.is_demo = false;
    headers = { "content-type": "application/json", origin: "https://evil.example" };
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 403 });
    expect(invite).not.toHaveBeenCalled();
  });
});
