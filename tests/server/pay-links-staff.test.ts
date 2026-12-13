// The desk's "Pay link" row (docs/spec-pay-link.md §6.3, package 3.3): who may
// copy, see and turn off a home's link, and what is written down. The role
// rules are the real ones (billing-access on orgHatsFrom); the routes are
// 3.1b's copy and revoke, and 3.3's status read.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { H3Event } from "h3";
import { payLinkStatus } from "#core/shared/billing/pay-link-status";

vi.mock("@directus/sdk", () => ({
  updateItems: (collection: string, ids: string[], data: unknown) => ({ op: "updateMany", collection, ids, data }),
}));
vi.mock("#core/server/utils/pay-links", () => ({
  issuePayLinks: async (_o: string, ids: string[]) =>
    new Map(ids.map((id) => [id, { memberId: id, linkId: "link-9", url: "https://app.test/pay/tok", shortUrl: "https://app.test/p/ABCD", code: "ABCD-EFGH", expiresAt: "2027-02-01T00:00:00.000Z" }])),
  payLinksEnabled: () => true,
}));
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.statusMessage || o.message), o));

const revoke = (await import("#core/server/api/org/money/pay-links/revoke.post")).default as (e: H3Event) => Promise<any>;
const copy = (await import("#core/server/api/org/money/pay-links/copy.post")).default as (e: H3Event) => Promise<any>;
const status = (await import("#core/server/api/org/money/pay-links/household.get")).default as (e: H3Event) => Promise<any>;

const ORG = "11111111-1111-4111-8111-111111111111";
const HOME = "22222222-2222-4222-8222-222222222222";
const event = {} as H3Event;

type Who = "admin" | "treasurer" | "billing_manager" | "plain_manager" | "owner";
const PEOPLE: Record<Who, Record<string, unknown>> = {
  admin: { role: "role-admin" },
  treasurer: { role: null },
  billing_manager: { role: "role-pm", manager_permissions: { billing: true } },
  plain_manager: { role: "role-pm", manager_permissions: { projects: true } },
  owner: { role: null },
};
let who: Who;
let body: unknown;
let audits: any[];
let writes: any[];
let rows: any[];

beforeAll(async () => {
  vi.stubGlobal("isAppAdminSession", () => false);
  vi.stubGlobal("isHoaAdminRole", (r: unknown) => r === "role-admin");
  vi.stubGlobal("isPropertyManagerRole", (r: unknown) => r === "role-pm");
  vi.stubGlobal("orgHatsFrom", (await import("#core/server/utils/money-access")).orgHatsFrom);
});

beforeEach(() => {
  who = "admin";
  body = { orgId: ORG, memberId: HOME };
  audits = [];
  writes = [];
  rows = [{ id: "l1", date_created: "2026-12-03T12:00:00.000Z", expires_at: "2027-02-01T00:00:00.000Z", revoked_at: null, opened_count: 2, paid_count: 1 }];
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: `u-${who}`, first_name: "Pat", last_name: "Lee" } }));
  vi.stubGlobal("requireModule", async () => {});
  vi.stubGlobal("readBody", async () => body);
  vi.stubGlobal("getQuery", () => body);
  vi.stubGlobal("queryId", (v: unknown) => (v ? String(v) : null));
  vi.stubGlobal("orgMembersSpec", () => ({ collection: "hoa_members" }));
  vi.stubGlobal("seatsOfMembers", () => (who === "treasurer" ? [{ userId: "u-treasurer", office: "treasurer" }] : []));
  vi.stubGlobal("ledgerActorFor", async () => ({ userId: `u-${who}`, name: "Pat Lee", email: "pat@example.com" }));
  vi.stubGlobal("writeAuditEntry", async (e: unknown) => void audits.push(e));
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => ({
    ...(specs.members ? { members: [{ id: HOME, user: null, status: "active", first_name: "Jane", last_name: "Owner" }, { id: "me", user: `u-${who}`, status: "active", ...PEOPLE[who] }] } : {}),
    ...(specs.org ? { org: [{ id: ORG, name: "Oak Court HOA", modules: {} }] } : {}),
    ...(specs.links ? { links: rows } : {}),
    ...(specs.memberUnits ? { memberUnits: [{ unit_id: { id: "u2", unit_number: "202" }, is_primary_unit: false, end_date: null, status: "active" }, { unit_id: { id: "u1", unit_number: "201" }, is_primary_unit: true, end_date: null, status: "active" }, { unit_id: { id: "u9", unit_number: "9" }, is_primary_unit: false, end_date: "2020-01-01", status: "active" }] } : {}),
  }));
  vi.stubGlobal("getTypedDirectus", () => ({ request: async (op: any) => void writes.push(op) }));
});

describe.each(["admin", "treasurer", "billing_manager"] as Who[])("%s", (role) => {
  beforeEach(() => void (who = role));

  it("copies a home's link and leaves an entry without the URL", async () => {
    await expect(copy(event)).resolves.toMatchObject({ url: "https://app.test/pay/tok" });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ event_type: "pay_link_copied", payload: { member_id: HOME, link_id: "link-9" } });
    expect(JSON.stringify(audits[0])).not.toContain("pay/tok");
  });

  it("turns off a home's links and leaves an entry with the count", async () => {
    await expect(revoke(event)).resolves.toEqual({ revoked: 1 });
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ op: "updateMany", ids: ["l1"], data: { revoked_by: `u-${role}` } });
    expect(audits[0]).toMatchObject({ event_type: "pay_links_revoked", payload: { member_id: HOME, count: 1 } });
  });

  it("reads the row's one line, with every unit the link covers (home first; a past unit left out)", async () => {
    await expect(status(event)).resolves.toMatchObject({ state: "active", units: ["Unit 201", "Unit 202"] });
  });
});

describe.each(["plain_manager", "owner"] as Who[])("%s", (role) => {
  beforeEach(() => void (who = role));

  it("can't copy, turn off or look", async () => {
    for (const route of [copy, revoke, status]) await expect(route(event)).rejects.toMatchObject({ statusCode: 403 });
    expect(writes).toHaveLength(0);
    expect(audits).toHaveLength(0);
  });
});

describe("payLinkStatus", () => {
  const NOW = new Date("2026-12-13T12:00:00Z");
  const row = (over: Record<string, unknown> = {}) => ({ date_created: "2026-12-03T12:00:00.000Z", expires_at: "2027-02-01T12:00:00.000Z", ...over });

  it("says what the link has done", () => {
    expect(payLinkStatus([row({ opened_count: 2, paid_count: 1 })], {}, NOW)).toEqual({
      state: "active",
      words: "Active · sent Dec 3 · opened 2 times · paid once · works until Feb 1",
    });
    expect(payLinkStatus([row()], {}, NOW).words).toBe("Active · sent Dec 3 · not opened yet · works until Feb 1");
  });

  it("says none, or off", () => {
    expect(payLinkStatus([], {}, NOW)).toEqual({ state: "none", words: "No link yet" });
    expect(payLinkStatus([row({ expires_at: "2026-12-01T00:00:00.000Z" })], {}, NOW).state).toBe("none");
    expect(payLinkStatus([row({ revoked_at: "2026-12-10T00:00:00.000Z" })], {}, NOW)).toEqual({ state: "off", words: "Turned off" });
    expect(payLinkStatus([row()], { pay_links: false }, NOW).words).toBe("Turned off");
  });
});
