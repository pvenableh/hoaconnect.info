/**
 * "Send Reminder Now" (docs/plan-payments-easy.md 4.3): who a hand reminder
 * reaches and why a household is left out — dues and meetings — with the
 * automatic reminders' recipients, words and suppressions.
 */
import { describe, it, expect } from "vitest";
import {
  duesStageNow,
  loggedPair,
  planDuesRemindNow,
  planMeetingRemindNow,
  startOfLocalDay,
  type RemindCharge,
} from "#core/shared/reminders/remind-now";
import { composeReminder } from "#core/shared/reminders/messages";
import { groupReminders } from "#core/shared/reminders/rules";
import { resolveReminderSettings } from "#core/shared/reminders/settings";

const TZ = "America/New_York";
// Sat, Dec 12 2026, 3 pm in New York.
const AS_OF = new Date("2026-12-12T20:00:00Z");
const ORG = { timeZone: TZ, graceDays: 5 };

const charge = (id: string, over: Partial<RemindCharge> = {}): RemindCharge => ({
  id,
  label: `Dues ${id}`,
  status: "active",
  amountRemaining: 300,
  dueDate: "2026-12-01",
  billedUserId: "u1",
  residents: [],
  sentStages: [],
  memberId: "m1",
  unitId: "unit-1",
  ...over,
});

const plan = (charges: RemindCharge[], over: Partial<Parameters<typeof planDuesRemindNow>[0]> = {}) =>
  planDuesRemindNow({
    charges,
    onTheirWay: new Set(),
    quickbooksLeads: false,
    remindedToday: new Set(),
    org: ORG,
    settings: resolveReminderSettings(null),
    asOf: AS_OF,
    ...over,
  });

describe("dues: who a household's reminder reaches", () => {
  it("one household per billed member, reminded of every open charge, one email per person", () => {
    const [h] = plan([charge("c1"), charge("c2", { amountRemaining: 75 })]);
    expect(h).toMatchObject({ key: "m:m1", memberId: "m1", outcome: "send", recipients: ["u1"], remindedChargeIds: ["c1", "c2"] });
    const groups = groupReminders(h!.reminders);
    expect(groups).toHaveLength(1);
    const c = composeReminder(groups[0]!);
    expect(c.template).toBe("reminder-dues");
    expect(c.essential).toBe(true);
    expect(c.lines).toHaveLength(2);
    expect(c.subject).toBe("Past due: $375.00");
  });

  it("follows the tick's recipients: owners and billing representatives, tenants only with the rule's tenants on", () => {
    const residents = [
      { userId: "u2", residency: "owner" as const },
      { userId: "t1", residency: "tenant" as const },
    ];
    expect(plan([charge("c1", { residents })])[0]!.recipients).toEqual(["u1", "u2"]);
    const tenantsOn = resolveReminderSettings({ rules: { dues: { tenants: true } } });
    expect(plan([charge("c1", { residents })], { settings: tenantsOn })[0]!.recipients).toEqual(["u1", "u2", "t1"]);
  });

  it("a charge with no billed member is its unit's household, reached through its residents", () => {
    const [h] = plan([charge("c1", { memberId: null, billedUserId: null, residents: [{ userId: "u2", residency: "owner" }] })]);
    expect(h).toMatchObject({ key: "u:unit-1", memberId: null, outcome: "send", recipients: ["u2"] });
  });

  it("uses a key of its own, so the scheduled reminder still goes out, and the same key all day", () => {
    const [h] = plan([charge("c1")]);
    expect(h!.reminders[0]!.key).toBe("dues:c1:overdue@now.20261212:u1");
    const later = plan([charge("c1")], { asOf: new Date("2026-12-13T01:00:00Z") })[0]!; // 8 pm, same local day
    expect(later.reminders[0]!.key).toBe(h!.reminders[0]!.key);
  });
});

describe("dues: why a household is left out", () => {
  it("nothing owed: paid, canceled or nothing remaining", () => {
    expect(plan([charge("c1", { status: "paid" })])[0]).toMatchObject({ outcome: "skip", reason: "nothing_owed" });
    expect(plan([charge("c1", { amountRemaining: 0 })])[0]).toMatchObject({ outcome: "skip", reason: "nothing_owed" });
  });

  it("a bank payment on its way: that charge is left out, the household too when it was the only one", () => {
    expect(plan([charge("c1")], { onTheirWay: new Set(["c1"]) })[0]).toMatchObject({ outcome: "skip", reason: "on_its_way", reminders: [] });
    const [h] = plan([charge("c1"), charge("c2")], { onTheirWay: new Set(["c1"]) });
    expect(h).toMatchObject({ outcome: "send", remindedChargeIds: ["c2"] });
  });

  it("while QuickBooks leads, no one", () => {
    expect(plan([charge("c1")], { quickbooksLeads: true })[0]).toMatchObject({ outcome: "skip", reason: "quickbooks" });
  });

  it("no one with an app account", () => {
    expect(plan([charge("c1", { billedUserId: null })])[0]).toMatchObject({ outcome: "skip", reason: "no_account" });
  });

  it("already reminded today (by hand or by the tick): only those not yet reminded get it", () => {
    const residents = [{ userId: "u2", residency: "owner" as const }];
    const all = new Set([loggedPair("c1", "u1"), loggedPair("c1", "u2")]);
    expect(plan([charge("c1", { residents })], { remindedToday: all })[0]).toMatchObject({ outcome: "skip", reason: "reminded_today" });
    const one = new Set([loggedPair("c1", "u1")]);
    expect(plan([charge("c1", { residents })], { remindedToday: one })[0]!.recipients).toEqual(["u2"]);
  });
});

describe("dues: the words follow the oldest charge", () => {
  it("past due, due today, due on", () => {
    expect(duesStageNow("2026-12-11", AS_OF, TZ)).toBe("overdue");
    expect(duesStageNow("2026-12-12", AS_OF, TZ)).toBe("due");
    expect(duesStageNow("2026-12-20", AS_OF, TZ)).toBe("before");
    const [h] = plan([charge("c1", { dueDate: "2026-12-20" }), charge("c2", { dueDate: "2026-12-12" })]);
    expect(new Set(h!.reminders.map((r) => r.stage))).toEqual(new Set(["due"]));
  });

  it("today begins at the community's midnight", () => {
    expect(startOfLocalDay(AS_OF, TZ).toISOString()).toBe("2026-12-12T05:00:00.000Z");
  });
});

describe("meetings", () => {
  const meeting = (over: Record<string, unknown> = {}) => ({
    id: "mt1",
    title: "December board meeting",
    startsAt: "2026-12-17T00:00:00Z", // Wed, Dec 16, 7 pm in New York
    status: "scheduled",
    published: true,
    location: "Clubhouse",
    audienceUserIds: ["u1", "u2", "u2"],
    attachments: ["Agenda.pdf"],
    ...over,
  });
  const opts = { asOf: AS_OF, timeZone: TZ, remindedToday: new Set<string>() };

  it("reaches the audience once each, with the meeting reminder's email", () => {
    const p = planMeetingRemindNow(meeting(), opts);
    expect(p.refused).toBeUndefined();
    expect(p.recipients).toEqual(["u1", "u2"]);
    const c = composeReminder(p.reminders);
    expect(c.template).toBe("reminder-meeting");
    expect(c.subject).toBe("Reminder: December board meeting Wed, Dec 16 at 7:00 PM");
    expect(c.channels).toEqual(["bell", "push", "email"]);
    expect(c.vars.attachments).toBe("Agenda.pdf");
  });

  it("a person with a zone of their own gets the time there, named, in a group of their own", () => {
    const p = planMeetingRemindNow(meeting(), { ...opts, memberTimeZones: { u2: "Europe/London" } });
    const u2 = p.reminders.find((r) => r.member === "u2")!;
    expect(u2.vars.time).toBe("12:00 AM GMT");
    expect(u2.vars.when).toBe("Thu, Dec 17 at 12:00 AM GMT");
    expect(p.reminders.find((r) => r.member === "u1")!.vars.time).toBe("7:00 PM");
    const groups = groupReminders(p.reminders);
    expect(groups).toHaveLength(2);
    expect(composeReminder(groups.find((g) => g[0]!.member === "u2")!).subject).toBe(
      "Reminder: December board meeting Thu, Dec 17 at 12:00 AM GMT",
    );
  });

  it("leaves out anyone already reminded of it today", () => {
    const p = planMeetingRemindNow(meeting(), { ...opts, remindedToday: new Set([loggedPair("mt1", "u1")]) });
    expect(p.recipients).toEqual(["u2"]);
    expect(p.alreadyReminded).toBe(1);
  });

  it("refuses a draft, a canceled meeting and one already started", () => {
    expect(planMeetingRemindNow(meeting({ published: false }), opts).refused).toBe("not_published");
    expect(planMeetingRemindNow(meeting({ status: "canceled" }), opts).refused).toBe("not_scheduled");
    expect(planMeetingRemindNow(meeting({ startsAt: "2026-12-12T19:00:00Z" }), opts).refused).toBe("past");
  });
});
