/**
 * POST /api/org/money/statements/send (docs/spec-payments-desk.md §5.5): one
 * email per household with its PDF attached; no address is counted; more than
 * 50 come back as `remaining` and the next call sends them, nobody twice.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDirectus } from "./__fixtures__/responsibilities-db";

const h = vi.hoisted(() => ({ mail: [] as any[], denied: false, owes: [] as string[], issued: [] as string[][], drawn: [] as any[] }));
vi.mock("#core/server/utils/pay-links", () => ({
  issuePayLinks: async (_org: string, ids: string[]) => {
    h.issued.push(ids);
    return new Map(ids.map((id) => [id, { memberId: id, url: `https://app.test/pay/${id}`, shortUrl: "https://app.test/p/K7M2-QX9R-4T", code: "K7M2-QX9R-4T", expiresAt: "2027-02-10T00:00:00.000Z" }]));
  },
}));

vi.mock("#core/server/utils/transactional-email", () => ({
  sendBrandedTransactionalEmail: async (o: any) => {
    h.mail.push(o);
    return 1;
  },
}));
vi.mock("#core/server/utils/billing-access", () => ({
  requireReceivablesRecordFrom: async () => {
    if (h.denied) throw Object.assign(new Error("no"), { statusCode: 403 });
    return {};
  },
}));
vi.mock("#core/server/utils/my-account", () => ({
  readAccount: async (_org: string, memberId: string) => ({ memberId, org: { name: "Oak", testMode: false }, fundNames: new Map() }),
  accountOf: (d: any, q: any) => ({ from: q.from, to: q.to, balance: { leftCents: h.owes.includes(d.memberId) ? 100 : 0 } }),
}));
vi.mock("#core/server/utils/money-pdf", () => ({ renderMoneyPdf: async (d: any) => (h.drawn.push(d), Buffer.from(`PDF:${d.filename}`)), sendPdf: () => null }));
vi.mock("#core/shared/money/my-account", () => ({ statementOfAccount: () => ({}) }));
vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/shared/reporting/statement-pdf", () => ({ buildPeriodStatementDoc: (i: any) => ({ filename: "s.pdf", note: i.note }) }));

let body: any;
let booksStart: string | null;
// The claims (4.12) on a fake Directus that refuses a second send_key as Postgres does.
const store: { db: Record<string, any[]> } = { db: { statement_sends: [] } };

beforeAll(() => {
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("readBody", async () => body);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.statusMessage || o.message), o));
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: "u-admin" } }));
  vi.stubGlobal("getTypedDirectus", () => fakeDirectus(store as never));
  vi.stubGlobal("requireModule", async () => {});
  vi.stubGlobal("orgMembersSpec", () => ({}));
  vi.stubGlobal("seatsOfMembers", () => []);
  vi.stubGlobal("todayDay", () => "2026-12-12");
  vi.stubGlobal("readItemsBatch", async (specs: any) => {
    if (specs.members) return { members: [] };
    const ids: string[] = specs.people.filter.id._in;
    return {
      org: [{ id: "o", books_start_date: booksStart }],
      // m0 has no address, "stranger" is not a member here.
      people: ids.filter((id) => id !== "stranger").map((id) => ({ id, first_name: id, last_name: "", email: id === "m0" ? null : `${id}@example.com` })),
    };
  });
});

beforeEach(() => {
  store.db = { statement_sends: [] };
  h.mail = [];
  h.owes = [];
  h.issued = [];
  h.drawn = [];
  h.denied = false;
  booksStart = null;
});

const route = async () => ((await import("#core/server/api/org/money/statements/send.post")).default as (e: unknown) => Promise<any>)({});
let key = 0;
const ask = (memberIds: string[], extra: Record<string, unknown> = {}) => ({ orgId: "o", memberIds, from: "2026-01-01", to: "2026-12-12", requestKey: `sheet-key-${++key}`, ...extra });

describe("POST /api/org/money/statements/send", () => {
  it("403 without the right", async () => {
    h.denied = true;
    body = ask(["m1"]);
    await expect(route()).rejects.toMatchObject({ statusCode: 403 });
  });

  it("one email per household with its PDF, and counts who can't get one", async () => {
    body = ask(["m1", "m2", "m3", "m0", "stranger", "m1"]);
    const r = await route();
    expect(r).toMatchObject({ sent: 3, failed: 0, skipped: { noEmail: 1, notFound: 1 }, remaining: [] });
    expect(h.mail.map((m) => m.recipientAddresses[0].email)).toEqual(["m1@example.com", "m2@example.com", "m3@example.com"]);
    expect(h.mail[0].attachments[0]).toMatchObject({ filename: "s.pdf", type: "application/pdf" });
    expect(h.mail.every((m) => m.track === true)).toBe(true);
  });

  it("puts the pay link and its block only where something is owed, asked once", async () => {
    h.owes = ["m1", "m3"];
    body = ask(["m1", "m2", "m3"]);
    await route();
    expect(h.issued).toEqual([["m1", "m3"]]);
    expect(h.mail.map((m) => m.cta)).toEqual([
      { label: "Pay Now", path: "/payments", href: "https://app.test/pay/m1" },
      { label: "View my account", path: "/payments" },
      { label: "Pay Now", path: "/payments", href: "https://app.test/pay/m3" },
    ]);
    expect(h.drawn.map((d) => d.payBlock?.url)).toEqual(["https://app.test/pay/m1", undefined, "https://app.test/pay/m3"]);
  });

  it("sends 50 a request and hands back the rest, so nobody gets two", async () => {
    const ids = Array.from({ length: 120 }, (_, i) => `m${i + 1}`);
    let remaining = ids;
    let calls = 0;
    const requestKey = "sheet-key-pages";
    while (remaining.length) {
      body = ask(remaining, { requestKey });
      remaining = (await route()).remaining;
      calls++;
    }
    expect(calls).toBe(3);
    expect(new Set(h.mail.map((m) => m.recipientAddresses[0].email)).size).toBe(120);
    expect(h.mail).toHaveLength(120);
  });

  it("two submits at once send each household one statement (4.12)", async () => {
    body = ask(["m1", "m2", "m3"]);
    const [a, b] = await Promise.all([route(), route()]);
    expect(h.mail).toHaveLength(3);
    expect(a.sent + b.sent).toBe(3);
    expect(a.skipped.alreadySent + b.skipped.alreadySent).toBe(3);
    expect(store.db.statement_sends!.map((r) => [r.member, r.status, r.sent_by])).toEqual([
      ["m1", "sent", "u-admin"],
      ["m2", "sent", "u-admin"],
      ["m3", "sent", "u-admin"],
    ]);
    expect(store.db.statement_sends![0]!.send_key).toBe(`o:${body.requestKey}:m1`);
  });

  it("a retry under the same key sends again only what failed", async () => {
    body = ask(["m1", "m2"]);
    store.db.statement_sends!.push({ id: "s-1", organization: "o", member: "m1", send_key: `o:${body.requestKey}:m1`, status: "failed" });
    store.db.statement_sends!.push({ id: "s-2", organization: "o", member: "m2", send_key: `o:${body.requestKey}:m2`, status: "sent" });
    const r = await route();
    expect(r).toMatchObject({ sent: 1, skipped: { alreadySent: 1 } });
    expect(h.mail.map((m) => m.recipientAddresses[0].email)).toEqual(["m1@example.com"]);
    expect(store.db.statement_sends!.map((x) => x.status)).toEqual(["sent", "sent"]);
  });

  it("needs the sheet's request key", async () => {
    body = ask(["m1"], { requestKey: undefined });
    await expect(route()).rejects.toMatchObject({ statusCode: 400 });
    expect(h.mail).toHaveLength(0);
  });

  it("refuses a period that ends before the books start, and a backwards one", async () => {
    booksStart = "2027-01-01";
    body = ask(["m1"]);
    await expect(route()).rejects.toMatchObject({ statusCode: 422 });
    booksStart = null;
    body = ask(["m1"], { from: "2026-12-12", to: "2026-01-01" });
    await expect(route()).rejects.toMatchObject({ statusCode: 422 });
  });
});
