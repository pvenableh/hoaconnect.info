/**
 * POST /api/org/money/reminders (docs/spec-payments-desk.md §5.4, D-25) on an
 * in-memory Directus with `hoa_reminder_log.reminder_key` UNIQUE: one a day
 * per household, a household with no account counted, each reminded charge
 * stamped, a held home left out, and 409 while QuickBooks leads. No email
 * leaves: the sender is a fake.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryDirectus } from "./support/memory-directus";
import type { ComposedReminder } from "#core/shared/reminders/messages";

vi.mock("@directus/sdk", async () => (await import("./support/email-queue-memory")).sdkDescriptors);

const h = vi.hoisted(() => ({ sends: [] as ComposedReminder[], denied: false, quickbooks: false, asked: [] as string[][] }));
vi.mock("#core/server/utils/pay-links", () => ({
  payLinkHrefs: async (_org: string, ids: string[]) => {
    h.asked.push(ids);
    return new Map([["m1", "https://app.test/pay/m1"]]);
  },
}));

vi.mock("#core/server/utils/reminders", async (orig) => ({
  ...((await orig()) as any),
  reminderSchema: async () => true,
  sendReminder: async (_org: any, c: ComposedReminder) => {
    h.sends.push(c);
    return { bell: c.recipients.length, push: 0, email: c.recipients.length };
  },
}));
vi.mock("#core/server/utils/billing-access", () => ({
  requireReceivablesRecordFrom: async () => {
    if (h.denied) throw Object.assign(new Error("Board, admin or billing access required to record payments"), { statusCode: 403 });
    return { userId: "admin" };
  },
}));
vi.mock("#core/server/utils/quickbooks", () => ({
  requireNoAccountingLead: async () => {
    if (h.quickbooks) throw Object.assign(new Error("quickbooks_leads"), { statusCode: 409 });
  },
}));

const ORG = "11111111-1111-4111-8111-111111111111";
let db: MemoryDirectus;
let body: any;
let moduleOn: boolean;

beforeAll(() => {
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("readBody", async () => body);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.statusMessage || o.message), o));
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: "admin" } }));
  vi.stubGlobal("requireModule", async () => {
    if (!moduleOn) throw Object.assign(new Error("module_off"), { statusCode: 404 });
  });
  vi.stubGlobal("readItemsBatch", async () => ({ members: [] }));
  vi.stubGlobal("orgMembersSpec", () => ({}));
  vi.stubGlobal("seatsOfMembers", () => []);
  vi.stubGlobal("getTypedDirectus", () => db);
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-12T20:00:00Z"));
  h.sends = [];
  h.asked = [];
  h.denied = false;
  h.quickbooks = false;
  moduleOn = true;
  db = new MemoryDirectus({ hoa_reminder_log: ["reminder_key"] });
  db.seed("hoa_organizations", [
    { id: ORG, slug: "oak", name: "Oak Court", timezone: "America/New_York", payment_grace_period_days: 5, settings: { reminders: null } },
  ]);
  const charge = (id: string, member: string, user: string | null, extra: Record<string, unknown> = {}) => ({
    id, organization: ORG, title: "December dues", status: "overdue", amount_remaining: 300, due_date: "2026-12-01",
    metadata: {}, unit: `unit-${member}`, member: { id: member, user }, ...extra,
  });
  db.seed("payment_requests", [
    charge("c1", "m1", "u1", { metadata: { reminders: { due: "2026-12-01" }, other: 1 } }),
    charge("c2", "m2", "u2"),
    charge("c4", "m4", null),
  ]);
});

const route = async () => ((await import("#core/server/api/org/money/reminders.post")).default as (e: unknown) => Promise<any>)({});
const stored = (id: string) => db.all("payment_requests").find((r) => r.id === id) as any;

describe("POST /api/org/money/reminders", () => {
  it("403 without the right, 404 with payments off, 409 while QuickBooks leads", async () => {
    body = { orgId: ORG, memberIds: ["m1"] };
    h.denied = true;
    await expect(route()).rejects.toMatchObject({ statusCode: 403 });
    h.denied = false;
    moduleOn = false;
    await expect(route()).rejects.toMatchObject({ statusCode: 404 });
    moduleOn = true;
    h.quickbooks = true;
    await expect(route()).rejects.toMatchObject({ statusCode: 409 });
    expect(h.sends).toEqual([]);
  });

  it("needs households, and keeps the note short", async () => {
    body = { orgId: ORG, memberIds: [] };
    await expect(route()).rejects.toMatchObject({ statusCode: 400 });
    body = { orgId: ORG, memberIds: ["m1"], note: "x".repeat(501) };
    await expect(route()).rejects.toMatchObject({ statusCode: 400 });
  });

  it("a dry run names what each owes and writes nothing", async () => {
    body = { orgId: ORG, memberIds: ["m1", "m4", "m9"], dryRun: true };
    const r = await route();
    expect(r).toMatchObject({ sent: 1, skipped: { noEmail: 1, nothingOwed: 1, today: 0 } });
    expect(r.households.find((x: any) => x.memberId === "m1").owedCents).toBe(30000);
    expect(h.sends).toEqual([]);
    expect(stored("c1").metadata.reminders.manual).toBeUndefined();
  });

  it("sends once with the note, and stamps the charge beside its scheduled stages", async () => {
    body = { orgId: ORG, memberIds: ["m1", "m2"], note: "The pool fund is short." };
    const r = await route();
    expect(r).toMatchObject({ sent: 2, failed: 0 });
    expect(h.sends[0]!.intro).toContain("The pool fund is short.");
    expect(stored("c1").reminder_sent).toBe(true);
    expect(stored("c1").metadata).toMatchObject({ other: 1, reminders: { due: "2026-12-01", manual: { how: "manual", by: "admin" } } });

    h.sends = [];
    const again = await route();
    expect(again).toMatchObject({ sent: 0, skipped: { today: 2 } });
    expect(h.sends).toEqual([]);
  });

  it("asks for every household's pay link once, and puts it on their own email", async () => {
    body = { orgId: ORG, memberIds: ["m1", "m2"] };
    await route();
    expect(h.asked).toEqual([["m1", "m2"]]);
    expect(h.sends.map((c) => c.payUrl)).toEqual(["https://app.test/pay/m1", undefined]);
  });

  it("sends nothing to a home whose paid-ahead credit is waiting", async () => {
    db.seed("opening_adjustments", [
      {
        id: "a1", organization: ORG, kind: "owner", status: "proposed", amount: -300, member: "m1", unit: "unit-m1",
        approval: { lines: { paidAhead: true, hold: true, items: [{ adjustmentId: "a1", memberId: "m1", unitId: "unit-m1", cents: 30000 }] } },
      },
    ]);
    body = { orgId: ORG, memberIds: ["m1", "m2"] };
    const r = await route();
    expect(r).toMatchObject({ sent: 1, skipped: { paidAhead: 1 } });
    expect(h.sends).toHaveLength(1);
  });
});
