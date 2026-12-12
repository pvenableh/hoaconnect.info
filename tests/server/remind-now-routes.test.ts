/**
 * "Send Reminder Now" routes (docs/plan-payments-easy.md 4.3) end to end on an
 * in-memory Directus with `hoa_reminder_log.reminder_key` UNIQUE:
 *
 *   POST /api/org/payments/remind        money:read; per-household outcome
 *   POST /api/org/meetings/:id/remind    the Meetings area; the count sent
 *
 * The gate, the dry run (nothing written or sent), the log claim before the
 * send, the same-day dedupe, and the suppressions. No email leaves: the
 * sender is a fake.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryDirectus } from "./support/memory-directus";
import type { ComposedReminder } from "#core/shared/reminders/messages";

vi.mock("@directus/sdk", async () => (await import("./support/email-queue-memory")).sdkDescriptors);

const h = vi.hoisted(() => ({
  sends: [] as Array<{ org: any; c: ComposedReminder }>,
  schema: true,
  sendFails: false,
  audience: [] as string[],
  meetingsDenied: false,
}));

vi.mock("#core/server/utils/reminders", async (orig) => {
  const mod = (await orig()) as any;
  return {
    ...mod,
    reminderSchema: async () => h.schema,
    sendReminder: async (org: any, c: ComposedReminder) => {
      if (h.sendFails) throw new Error("smtp down");
      h.sends.push({ org, c });
      return { bell: c.recipients.length, push: 0, email: c.recipients.length };
    },
  };
});
vi.mock("#core/server/utils/meeting-access", () => ({
  requireMeetingsWork: async () => {
    if (h.meetingsDenied) throw Object.assign(new Error("Not authorized for this action (meetings)"), { statusCode: 403 });
    return { via: "admin" };
  },
}));
vi.mock("#core/server/utils/notification-events", () => ({ orgAudienceUserIds: async () => h.audience }));

const ORG = "11111111-1111-4111-8111-111111111111";
let db: MemoryDirectus;
let body: any;
let moneyDenied: boolean;
let param: string;

beforeAll(() => {
  vi.stubGlobal("defineEventHandler", (fn: any) => fn);
  vi.stubGlobal("readBody", async () => body);
  vi.stubGlobal("getRouterParam", () => param);
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.statusMessage || o.message), o));
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: "admin" } }));
  vi.stubGlobal("requireMoneyRead", async (_e: unknown, orgId: string) => {
    if (!orgId) throw Object.assign(new Error("orgId is required"), { statusCode: 400 });
    if (moneyDenied) throw Object.assign(new Error("Board or admin access required"), { statusCode: 403 });
    return orgId;
  });
  vi.stubGlobal("getTypedDirectus", () => db);
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-12T20:00:00Z")); // Sat 3 pm in New York
  h.sends = [];
  h.schema = true;
  h.sendFails = false;
  h.audience = ["u1", "u2"];
  h.meetingsDenied = false;
  moneyDenied = false;
  param = "mt1";
  db = new MemoryDirectus({ hoa_reminder_log: ["reminder_key"] });
  db.seed("hoa_organizations", [
    { id: ORG, slug: "oak", name: "Oak Court", timezone: "America/New_York", payment_grace_period_days: 5, settings: { reminders: null } },
  ]);
  db.seed("payment_requests", [
    { id: "c1", organization: ORG, title: "December dues", status: "overdue", amount_remaining: 300, due_date: "2026-12-01", metadata: {}, unit: "unit-1", member: { id: "m1", user: "u1" } },
    { id: "c2", organization: ORG, title: "December dues", status: "active", amount_remaining: 300, due_date: "2026-12-01", metadata: {}, unit: "unit-2", member: { id: "m2", user: "u2" } },
    { id: "c3", organization: ORG, title: "December dues", status: "paid", amount_remaining: 0, due_date: "2026-12-01", metadata: {}, unit: "unit-3", member: { id: "m3", user: "u3" } },
    { id: "c4", organization: ORG, title: "December dues", status: "active", amount_remaining: 300, due_date: "2026-12-01", metadata: {}, unit: "unit-4", member: { id: "m4", user: null } },
  ]);
  db.seed("hoa_meetings", [
    { id: "mt1", organization: ORG, title: "December board meeting", meeting_date: "2026-12-17T00:00:00Z", status: "scheduled", is_published: true, location: "Clubhouse", target_audience: "owners", attachments: [] },
    { id: "mt-draft", organization: ORG, title: "Draft", meeting_date: "2026-12-17T00:00:00Z", status: "scheduled", is_published: false, target_audience: "all", attachments: [] },
    { id: "mt-other", organization: "org-elm", title: "Elsewhere", meeting_date: "2026-12-17T00:00:00Z", status: "scheduled", is_published: true, target_audience: "all", attachments: [] },
  ]);
});

const duesRoute = async () => ((await import("#core/server/api/org/payments/remind.post")).default as (e: unknown) => Promise<any>)({});
const meetingRoute = async () => ((await import("#core/server/api/org/meetings/[id]/remind.post")).default as (e: unknown) => Promise<any>)({});
const writes = () => db.ops.filter((o) => o.op !== "readItems" && o.op !== "readFields");

describe("POST /api/org/payments/remind", () => {
  it("is for whoever sees admin Payments (money:read): 403 otherwise, and asks for a household or charge", async () => {
    moneyDenied = true;
    body = { orgId: ORG, chargeIds: ["c1"] };
    await expect(duesRoute()).rejects.toMatchObject({ statusCode: 403 });
    moneyDenied = false;
    body = { orgId: ORG };
    await expect(duesRoute()).rejects.toMatchObject({ statusCode: 400 });
    body = { orgId: ORG, chargeIds: "c1" };
    await expect(duesRoute()).rejects.toMatchObject({ statusCode: 400 });
    expect(h.sends).toEqual([]);
  });

  it("a dry run says who would get it and why the rest won't, and writes and sends nothing", async () => {
    body = { orgId: ORG, chargeIds: ["c1", "c3", "c4"], memberIds: ["m2"], dryRun: true };
    const r = await duesRoute();
    expect(r).toMatchObject({ success: true, dryRun: true, sent: 2, skipped: 2, failed: 0 });
    const by = Object.fromEntries(r.households.map((x: any) => [x.memberId ?? x.chargeIds.join(","), x]));
    expect(by.m1).toMatchObject({ outcome: "sent", chargeIds: ["c1"], recipients: 1 });
    expect(by.m2).toMatchObject({ outcome: "sent", chargeIds: ["c2"] });
    expect(by.m4).toMatchObject({ outcome: "skipped", reason: "no_account" });
    expect(by.c3).toMatchObject({ outcome: "skipped", reason: "nothing_owed" });
    expect(writes()).toEqual([]);
    expect(h.sends).toEqual([]);
  });

  it("claims a log row per reminder before sending the dues reminder email, and writes nothing to the charges", async () => {
    body = { orgId: ORG, chargeIds: ["c1", "c2"] };
    const r = await duesRoute();
    expect(r).toMatchObject({ sent: 2, skipped: 0 });
    expect(h.sends.map((s) => s.c.recipients.join(",")).sort()).toEqual(["u1", "u2"]);
    expect(h.sends[0]!.c.template).toBe("reminder-dues");
    const log = db.all("hoa_reminder_log");
    expect(log.map((l) => l.reminder_key).sort()).toEqual(["dues:c1:overdue@now.20261212:u1", "dues:c2:overdue@now.20261212:u2"]);
    expect(log.every((l) => l.organization === ORG && l.rule === "dues" && l.result === "sent")).toBe(true);
    expect(writes().some((o) => o.collection === "payment_requests")).toBe(false);
  });

  it("a second ask the same day sends nothing: the household was reminded today", async () => {
    body = { orgId: ORG, chargeIds: ["c1"] };
    await duesRoute();
    h.sends = [];
    const r = await duesRoute();
    expect(r).toMatchObject({ sent: 0, skipped: 1 });
    expect(r.households[0]).toMatchObject({ memberId: "m1", outcome: "skipped", reason: "reminded_today" });
    expect(h.sends).toEqual([]);
  });

  it("counts the tick's reminders from today too", async () => {
    db.seed("hoa_reminder_log", [
      { organization: ORG, rule: "dues", entity_id: "c1", recipient: "u1", result: "sent", reminder_key: "dues:c1:overdue@20261201:u1", date_created: "2026-12-12T14:00:00.000Z" },
      // Yesterday's does not count.
      { organization: ORG, rule: "dues", entity_id: "c2", recipient: "u2", result: "sent", reminder_key: "dues:c2:due@20261201:u2", date_created: "2026-12-11T14:00:00.000Z" },
    ]);
    body = { orgId: ORG, chargeIds: ["c1", "c2"], dryRun: true };
    const r = await duesRoute();
    expect(r.households.find((x: any) => x.memberId === "m1")).toMatchObject({ outcome: "skipped", reason: "reminded_today" });
    expect(r.households.find((x: any) => x.memberId === "m2")).toMatchObject({ outcome: "sent" });
  });

  it("leaves out a charge with a bank payment on its way, and everyone while QuickBooks leads", async () => {
    db.seed("payment_transactions", [{ id: "t1", organization: ORG, status: "pending", payment_request: "c1", metadata: {} }]);
    body = { orgId: ORG, chargeIds: ["c1", "c2"], dryRun: true };
    let r = await duesRoute();
    expect(r.households.find((x: any) => x.memberId === "m1")).toMatchObject({ outcome: "skipped", reason: "on_its_way" });
    db.seed("quickbooks_links", [{ id: "q1", organization: ORG, mode: "quickbooks_leads", status: "live" }]);
    r = await duesRoute();
    expect(r.households.every((x: any) => x.reason === "quickbooks")).toBe(true);
  });

  it("a failed send is the household's outcome, and its log rows say failed", async () => {
    h.sendFails = true;
    body = { orgId: ORG, chargeIds: ["c1"] };
    const r = await duesRoute();
    expect(r).toMatchObject({ sent: 0, failed: 1 });
    expect(db.all("hoa_reminder_log")[0]).toMatchObject({ result: "failed" });
  });

  it("before the log exists it still sends, and writes nothing", async () => {
    h.schema = false;
    body = { orgId: ORG, chargeIds: ["c1"] };
    const r = await duesRoute();
    expect(r).toMatchObject({ sent: 1 });
    expect(writes()).toEqual([]);
  });
});

describe("POST /api/org/meetings/:id/remind", () => {
  it("needs the Meetings area", async () => {
    h.meetingsDenied = true;
    body = { orgId: ORG };
    await expect(meetingRoute()).rejects.toMatchObject({ statusCode: 403 });
    expect(h.sends).toEqual([]);
  });

  it("404s a meeting of another community; 409s a draft", async () => {
    body = { orgId: ORG };
    param = "mt-other";
    await expect(meetingRoute()).rejects.toMatchObject({ statusCode: 404 });
    param = "mt-draft";
    await expect(meetingRoute()).rejects.toMatchObject({ statusCode: 409 });
  });

  it("a dry run counts the audience and sends nothing", async () => {
    body = { orgId: ORG, dryRun: true };
    expect(await meetingRoute()).toEqual({ success: true, dryRun: true, sent: 2, skipped: 0, audience: "owners" });
    expect(writes()).toEqual([]);
    expect(h.sends).toEqual([]);
  });

  it("sends the meeting reminder to the audience the server reads, logged; a second send the same day reaches no one", async () => {
    body = { orgId: ORG };
    expect(await meetingRoute()).toMatchObject({ sent: 2, skipped: 0 });
    expect(h.sends).toHaveLength(1);
    expect(h.sends[0]!.c).toMatchObject({ template: "reminder-meeting", recipients: ["u1", "u2"] });
    expect(db.all("hoa_reminder_log").map((l) => l.result)).toEqual(["sent", "sent"]);
    h.sends = [];
    expect(await meetingRoute()).toMatchObject({ sent: 0, skipped: 2 });
    expect(h.sends).toEqual([]);
  });

  it("someone on a zone of their own gets a send of their own, the time read there", async () => {
    db.seed("directus_users", [
      { id: "u1", app_prefs: null },
      { id: "u2", app_prefs: { timeZone: "America/Los_Angeles" } },
    ]);
    body = { orgId: ORG };
    expect(await meetingRoute()).toMatchObject({ sent: 2, skipped: 0 });
    expect(h.sends.map((s) => s.c.recipients)).toEqual([["u1"], ["u2"]]);
    expect(h.sends[0]!.c.vars.time).not.toMatch(/PST/);
    expect(h.sends[1]!.c.vars.time).toMatch(/ PST$/);
  });
});
