/**
 * POST /api/org/money/statements/send (docs/spec-payments-desk.md §5.5): one
 * email per household with its PDF attached; no address is counted; more than
 * 50 come back as `remaining` and the next call sends them, nobody twice.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ mail: [] as any[], denied: false }));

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
  accountOf: (_d: any, q: any) => ({ from: q.from, to: q.to }),
}));
vi.mock("#core/server/utils/money-pdf", () => ({ renderMoneyPdf: async (d: any) => Buffer.from(`PDF:${d.filename}`), sendPdf: () => null }));
vi.mock("#core/shared/money/my-account", () => ({ statementOfAccount: () => ({}) }));
vi.mock("#core/shared/reporting/statement-pdf", () => ({ buildPeriodStatementDoc: (i: any) => ({ filename: "s.pdf", note: i.note }) }));

let body: any;
let booksStart: string | null;

beforeAll(() => {
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("readBody", async () => body);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.statusMessage || o.message), o));
  vi.stubGlobal("requireUserSession", async () => ({}));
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
  h.mail = [];
  h.denied = false;
  booksStart = null;
});

const route = async () => ((await import("#core/server/api/org/money/statements/send.post")).default as (e: unknown) => Promise<any>)({});
const ask = (memberIds: string[], extra: Record<string, unknown> = {}) => ({ orgId: "o", memberIds, from: "2026-01-01", to: "2026-12-12", ...extra });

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
  });

  it("sends 50 a request and hands back the rest, so nobody gets two", async () => {
    const ids = Array.from({ length: 120 }, (_, i) => `m${i + 1}`);
    let remaining = ids;
    let calls = 0;
    while (remaining.length) {
      body = ask(remaining);
      remaining = (await route()).remaining;
      calls++;
    }
    expect(calls).toBe(3);
    expect(new Set(h.mail.map((m) => m.recipientAddresses[0].email)).size).toBe(120);
    expect(h.mail).toHaveLength(120);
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
