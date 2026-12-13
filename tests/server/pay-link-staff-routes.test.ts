// Staff pay-link routes (docs/spec-pay-link.md §2.5, §6.3, §6.4; package 3.1b):
// revoke, copy, switch and the Setup › Payments summary, plus their ledger entries.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { H3Event } from "h3";
import { buildPayLinkCopiedEntry, buildPayLinksRevokedEntry, buildPayLinksSwitchedEntry } from "#core/shared/ledger/entries";

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, q: unknown) => ({ op: "read", collection, q }),
  updateItem: (collection: string, id: string, data: unknown) => ({ op: "update", collection, id, data }),
  updateItems: (collection: string, ids: string[], data: unknown) => ({ op: "updateMany", collection, ids, data }),
}));
let access: { canRecord: boolean; isAdmin: boolean; userId: string };
vi.mock("#core/server/utils/billing-access", () => ({
  requireReceivablesRecordFrom: async () => {
    if (!access.canRecord) throw Object.assign(new Error("forbidden"), { statusCode: 403 });
    return access;
  },
}));
const issuePayLinks = vi.fn();
let enabled = true;
vi.mock("#core/server/utils/pay-links", () => ({ issuePayLinks: (...a: unknown[]) => issuePayLinks(...a), payLinksEnabled: () => enabled }));
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);

const revoke = (await import("#core/server/api/org/money/pay-links/revoke.post")).default as (e: H3Event) => Promise<any>;
const copy = (await import("#core/server/api/org/money/pay-links/copy.post")).default as (e: H3Event) => Promise<any>;
const switchRoute = (await import("#core/server/api/org/money/pay-links/switch.post")).default as (e: H3Event) => Promise<any>;
const summary = (await import("#core/server/api/org/money/pay-links/summary.get")).default as (e: H3Event) => Promise<any>;

const ORG = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const STRANGER = "99999999-9999-4999-8999-999999999999";
const ADMIN_USER = "77777777-7777-4777-8777-777777777777";
const event = {} as H3Event;

let body: unknown;
let query: Record<string, string>;
let isAdmin: boolean;
let reads: Array<Record<string, any>>;
let writes: any[];
let audits: any[];
let links: Array<{ id: string }>;
let modules: Record<string, unknown> | null;
let activeCount: string;
let missingSchema: boolean;
let paymentsOn: boolean;

const actor = { userId: ADMIN_USER, name: "Pat Lee", email: "pat@example.com" };

beforeEach(() => {
  vi.clearAllMocks();
  access = { canRecord: true, isAdmin: true, userId: ADMIN_USER };
  isAdmin = true;
  enabled = true;
  body = {};
  query = {};
  reads = [];
  writes = [];
  audits = [];
  links = [{ id: "l1" }, { id: "l2" }];
  modules = {};
  activeCount = "3";
  missingSchema = false;
  paymentsOn = true;
  vi.stubGlobal("requireModule", async (_e: unknown, _o: string, key: string) => {
    if (key === "payments" && !paymentsOn) throw Object.assign(new Error("module off"), { statusCode: 404 });
  });
  issuePayLinks.mockImplementation(async (_o: string, ids: string[]) =>
    new Map(ids.map((id) => [id, { memberId: id, linkId: "link-9", url: "https://app.test/pay/tok", shortUrl: "https://app.test/p/ABCD", code: "ABCD-EFGH", expiresAt: "2027-02-01T00:00:00.000Z" }])),
  );
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: ADMIN_USER, first_name: "Pat", last_name: "Lee" } }));
  vi.stubGlobal("requireAdminAccess", async () => {
    if (!isAdmin) throw Object.assign(new Error("admin only"), { statusCode: 403 });
  });
  vi.stubGlobal("readBody", async () => body);
  vi.stubGlobal("getQuery", () => query);
  vi.stubGlobal("orgMembersSpec", (orgId: string) => ({ collection: "hoa_members", filter: { organization: { _eq: orgId } } }));
  vi.stubGlobal("seatsOfMembers", () => []);
  vi.stubGlobal("ledgerActorFor", async () => actor);
  vi.stubGlobal("writeAuditEntry", async (e: unknown) => void audits.push(e));
  vi.stubGlobal("readItemsBatch", async (specs: Record<string, any>) => {
    reads.push(specs);
    if (missingSchema && (specs.links || specs.active)) throw { errors: [{ extensions: { code: "FORBIDDEN" } }] };
    const out: Record<string, any[]> = {};
    if (specs.members) out.members = [{ id: MEMBER, first_name: "Jane", last_name: "Owner" }];
    if (specs.org) out.org = [{ id: ORG, name: "Oak Court HOA", modules }];
    if (specs.links) out.links = links;
    if (specs.active) out.active = [{ count: activeCount }];
    return out;
  });
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      writes.push(op);
      return op.op === "read" ? [{ id: ORG, name: "Oak Court HOA", modules }] : null;
    },
  }));
});

describe("ledger builders", () => {
  const base = { organizationId: ORG, organizationName: "Oak Court HOA", actor, occurredAt: "2026-12-13T10:00:00.000Z" };
  it("revoke names one home or every link, with the count", () => {
    const one = buildPayLinksRevokedEntry({ ...base, memberId: MEMBER, householdName: "Jane Owner", count: 2 });
    expect(one.event_type).toBe("pay_links_revoked");
    expect(one.summary).toBe("Pay links for Jane Owner turned off by Pat Lee: 2 links.");
    expect(one.payload).toMatchObject({ member_id: MEMBER, count: 2 });
    const all = buildPayLinksRevokedEntry({ ...base, memberId: null, householdName: null, count: 1 });
    expect(all.summary).toBe("Every pay link turned off by Pat Lee: 1 link.");
    expect(all.payload).toMatchObject({ all: true, count: 1 });
    expect(all.visibility).toBe("board");
  });
  it("switch says on or off and is visible to owners", () => {
    const e = buildPayLinksSwitchedEntry({ ...base, on: false });
    expect(e.summary).toBe("Paying from a link turned off by Pat Lee.");
    expect(e.visibility).toBe("owners");
  });
  it("copy records the link id, never the URL or code", () => {
    const e = buildPayLinkCopiedEntry({ ...base, memberId: MEMBER, householdName: "Jane Owner", linkId: "link-9" });
    expect(e.summary).toBe("Pay link for Jane Owner copied by Pat Lee.");
    expect(JSON.stringify(e)).not.toMatch(/https?:|ABCD/);
    expect(e.payload).toMatchObject({ link_id: "link-9" });
  });
});

describe("POST /api/org/money/pay-links/revoke", () => {
  it("turns off one home's unrevoked links in one batched update and writes one entry", async () => {
    body = { orgId: ORG, memberId: MEMBER };
    access = { canRecord: true, isAdmin: false, userId: "treasurer" };
    expect(await revoke(event)).toEqual({ revoked: 2 });
    expect(JSON.stringify(reads[0].links.filter)).toContain(MEMBER);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ op: "updateMany", collection: "pay_links", ids: ["l1", "l2"], data: { revoked_by: "treasurer" } });
    expect(writes[0].data.revoked_at).toEqual(expect.any(String));
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ event_type: "pay_links_revoked", payload: { member_id: MEMBER, count: 2 } });
  });

  it("every link needs an admin", async () => {
    body = { orgId: ORG, all: true };
    access = { canRecord: true, isAdmin: false, userId: "treasurer" };
    await expect(revoke(event)).rejects.toMatchObject({ statusCode: 403 });
    expect(writes).toHaveLength(0);
  });

  it("an admin turns off every link of the community", async () => {
    body = { orgId: ORG, all: true };
    expect(await revoke(event)).toEqual({ revoked: 2 });
    expect(JSON.stringify(reads[0].links.filter)).not.toContain(MEMBER);
    expect(audits[0].payload).toMatchObject({ all: true, count: 2 });
  });

  it("refuses an owner, a home outside the community and a bad body", async () => {
    access = { canRecord: false, isAdmin: false, userId: "owner" };
    body = { orgId: ORG, memberId: MEMBER };
    await expect(revoke(event)).rejects.toMatchObject({ statusCode: 403 });
    access = { canRecord: true, isAdmin: true, userId: ADMIN_USER };
    body = { orgId: ORG, memberId: STRANGER };
    await expect(revoke(event)).rejects.toMatchObject({ statusCode: 404 });
    body = { orgId: ORG, memberId: MEMBER, all: true };
    await expect(revoke(event)).rejects.toMatchObject({ statusCode: 400 });
    expect(writes).toHaveLength(0);
  });

  it("no links means no write, but still one entry", async () => {
    links = [];
    body = { orgId: ORG, memberId: MEMBER };
    expect(await revoke(event)).toEqual({ revoked: 0 });
    expect(writes).toHaveLength(0);
    expect(audits).toHaveLength(1);
  });

  it("answers 409 before the schema exists", async () => {
    missingSchema = true;
    body = { orgId: ORG, all: true };
    await expect(revoke(event)).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("POST /api/org/money/pay-links/copy", () => {
  it("mints with source staff and answers the link; the entry holds no URL", async () => {
    body = { orgId: ORG, memberId: MEMBER };
    access = { canRecord: true, isAdmin: false, userId: "manager" };
    const out = await copy(event);
    expect(out).toEqual({ url: "https://app.test/pay/tok", shortUrl: "https://app.test/p/ABCD", code: "ABCD-EFGH", expiresAt: "2027-02-01T00:00:00.000Z" });
    expect(issuePayLinks).toHaveBeenCalledWith(ORG, [MEMBER], "staff");
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ event_type: "pay_link_copied", payload: { member_id: MEMBER, link_id: "link-9" } });
    expect(JSON.stringify(audits[0])).not.toContain("pay/tok");
  });

  it("answers 409 when the home gets no link, and writes nothing", async () => {
    issuePayLinks.mockResolvedValue(new Map([[MEMBER, null]]));
    body = { orgId: ORG, memberId: MEMBER };
    await expect(copy(event)).rejects.toMatchObject({ statusCode: 409, data: { reason: "links_unavailable" } });
    expect(audits).toHaveLength(0);
  });

  it("refuses an owner and a home outside the community", async () => {
    body = { orgId: ORG, memberId: STRANGER };
    await expect(copy(event)).rejects.toMatchObject({ statusCode: 404 });
    access = { canRecord: false, isAdmin: false, userId: "owner" };
    body = { orgId: ORG, memberId: MEMBER };
    await expect(copy(event)).rejects.toMatchObject({ statusCode: 403 });
    expect(issuePayLinks).not.toHaveBeenCalled();
  });
});

describe("POST /api/org/money/pay-links/switch", () => {
  it("is admin only", async () => {
    isAdmin = false;
    body = { orgId: ORG, on: false };
    await expect(switchRoute(event)).rejects.toMatchObject({ statusCode: 403 });
    expect(writes).toHaveLength(0);
  });

  it("turns links off, keeping the other module keys, and writes one entry", async () => {
    modules = { violations: false };
    body = { orgId: ORG, on: false };
    expect(await switchRoute(event)).toEqual({ on: false, changed: true });
    const update = writes.find((w) => w.op === "update");
    expect(update).toMatchObject({ collection: "hoa_organizations", id: ORG, data: { modules: { violations: false, pay_links: false } } });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ event_type: "pay_links_switched", payload: { on: false } });
  });

  it("writes nothing when the switch is already where asked (missing key is on)", async () => {
    body = { orgId: ORG, on: true };
    expect(await switchRoute(event)).toEqual({ on: true, changed: false });
    expect(writes.filter((w) => w.op === "update")).toHaveLength(0);
    expect(audits).toHaveLength(0);
  });
});

describe("GET /api/org/money/pay-links/summary", () => {
  it("answers the switch, the platform switch and the active count in one read", async () => {
    query = { orgId: ORG };
    modules = { pay_links: false };
    expect(await summary(event)).toEqual({ on: false, available: true, active: 3 });
    expect(reads).toHaveLength(1);
    expect(JSON.stringify(reads[0].active.filter)).toContain("revoked_at");
  });

  it("is admin only and falls back to zero before the schema exists", async () => {
    query = { orgId: ORG };
    missingSchema = true;
    enabled = false;
    expect(await summary(event)).toEqual({ on: true, available: false, active: 0 });
    isAdmin = false;
    await expect(summary(event)).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("payments switched off", () => {
  it("every staff route answers 404 and writes nothing", async () => {
    paymentsOn = false;
    body = { orgId: ORG, memberId: MEMBER };
    await expect(revoke(event)).rejects.toMatchObject({ statusCode: 404 });
    await expect(copy(event)).rejects.toMatchObject({ statusCode: 404 });
    body = { orgId: ORG, on: false };
    await expect(switchRoute(event)).rejects.toMatchObject({ statusCode: 404 });
    query = { orgId: ORG };
    await expect(summary(event)).rejects.toMatchObject({ statusCode: 404 });
    expect(writes).toHaveLength(0);
    expect(issuePayLinks).not.toHaveBeenCalled();
  });
});
