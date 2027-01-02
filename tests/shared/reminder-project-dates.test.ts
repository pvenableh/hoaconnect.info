/** The `project` rule (docs/reminders.md, "Project dates"): each stage, who, the moved date, and when it stays quiet. */
import { describe, expect, it } from "vitest";
import { evaluateReminders, groupReminders, type ContractInput, type ProjectStepInput, type ReminderSnapshot } from "#core/shared/reminders/rules";
import { composeReminder } from "#core/shared/reminders/messages";
import { REMINDER_RULES, resolveReminderSettings, type ReminderRuleSettings } from "#core/shared/reminders/settings";

const NY = "America/New_York";
const settings = (over: Partial<Record<string, ReminderRuleSettings>> = {}) =>
  resolveReminderSettings({ rules: Object.fromEntries(REMINDER_RULES.map((r) => [r, { enabled: true, ...(over[r] ?? {}) }])) });
const step = (over: Partial<ProjectStepInput> = {}): ProjectStepInput => ({
  id: "s1",
  title: "Second payment",
  status: "scheduled",
  eventDate: "2026-11-17",
  endDate: null,
  durationDays: 1,
  kind: "payment",
  recordId: "k1",
  projectId: "p1",
  project: "Roof",
  projectStatus: "active",
  userIds: ["u1", "admin"],
  adminUserIds: ["admin"],
  ...over,
});
const snap = (over: Partial<ReminderSnapshot> = {}): ReminderSnapshot => ({
  org: { id: "org", slug: "oak", name: "Oak Court", timeZone: NY, graceDays: 5 },
  settings: settings(),
  charges: [],
  meetings: [],
  requests: [],
  polls: [],
  vendors: [],
  projectSteps: [step()],
  adminUserIds: [],
  ...over,
});
/** 10:00 in New York on that November day. */
const on = (s: ReminderSnapshot, day: string) => evaluateReminders(s, new Date(`2026-11-${day}T15:00:00Z`)).filter((r) => r.rule === "project");
const keys = (s: ReminderSnapshot, day: string) => on(s, day).map((r) => r.key);

describe("the project rule", () => {
  it("before: from 7 days ahead until the day before, under one key", () => {
    expect(keys(snap(), "09")).toEqual([]);
    expect(keys(snap(), "10")).toEqual(["project:s1:before@20261117:admin", "project:s1:before@20261117:u1"]);
    expect(keys(snap(), "16")).toEqual(keys(snap(), "10"));
    expect(keys(snap({ settings: settings({ project: { days: 2 } }) }), "10")).toEqual([]);
  });

  it("due on the day, late once the day after, and nothing later (no burst on turning on)", () => {
    expect(keys(snap(), "17")[0]).toBe("project:s1:due@20261117:admin");
    expect(keys(snap(), "18")[0]).toBe("project:s1:late@20261117:admin");
    expect(keys(snap(), "19")).toEqual([]);
  });

  it("a longer step is late the day after its last day", () => {
    const s = snap({ projectSteps: [step({ endDate: "2026-11-20" })] });
    expect(keys(s, "18")).toEqual([]);
    expect(keys(s, "21")[0]).toBe("project:s1:late@20261120:admin");
  });

  it("a moved date is a new key", () => {
    expect(keys(snap({ projectSteps: [step({ eventDate: "2026-11-18" })] }), "17")[0]).toBe("project:s1:before@20261118:admin");
  });

  it("says nothing for a done step, a project that is not under way, an undated step, or before the send hour", () => {
    for (const over of [{ status: "completed" }, { status: "archived" }, { projectStatus: "on_hold" }, { projectStatus: "completed" }, { eventDate: null }]) {
      expect(keys(snap({ projectSteps: [step(over)] }), "17")).toEqual([]);
    }
    expect(evaluateReminders(snap(), new Date("2026-11-17T12:00:00Z"))).toEqual([]);
    expect(keys(snap({ projectSteps: [step({ projectStatus: "planning" })] }), "17")).toHaveLength(2);
  });

  it("is marked off when the rule or the stage is off", () => {
    expect(on(snap({ settings: resolveReminderSettings({}) }), "17").map((r) => r.enabled)).toEqual([false, false]);
    expect(on(snap({ settings: settings({ project: { stages: { due: false } } }) }), "17")[0]!.enabled).toBe(false);
  });

  describe("not twice", () => {
    // Ends Mar 1 2027, notice by 90 days before: Dec 1 2026.
    const contract: ContractInput = { id: "k1", title: "Lift", vendorId: "v", vendor: "Lift Co", readerUserIds: ["admin"], otherUserIds: [], endsOn: "2027-02-15", renewal: "renews", renewsMonths: 12, noticeByDays: 90, noticeFromDays: null, handledTerm: null, handledAs: null };
    const notice = step({ kind: "notice", eventDate: "2026-11-17", title: "Last day to give notice" });
    const s = (over: Partial<ReminderSnapshot> = {}) => snap({ projectSteps: [notice], contracts: [contract], ...over });

    it("a notice step is quiet for whoever the contract rule tells about the same paper and day", () => {
      const all = s({ contracts: [{ ...contract, otherUserIds: ["u1"] }] });
      expect(keys(all, "17")).toEqual([]);
      expect(keys(all, "18")).toEqual([]);
      // u1 was chosen on the step and the contract rule does not reach them.
      expect(keys(s(), "17")).toEqual(["project:s1:due@20261117:u1"]);
    });

    it("speaks for a contract renewing month to month, which the contract rule is silent about", () => {
      const monthly = { ...contract, endsOn: "2026-06-17", renewsMonths: 3, noticeByDays: 30 };
      const r = evaluateReminders(s({ contracts: [monthly] }), new Date("2026-11-17T15:00:00Z"));
      expect(r.map((x) => x.key)).toEqual(["project:s1:due@20261117:admin", "project:s1:due@20261117:u1"]);
    });

    it("is quiet for everyone once the board has decided about that term", () => {
      expect(keys(s({ contracts: [{ ...contract, handledTerm: "2027-02-15", handledAs: "kept" }] }), "17")).toEqual([]);
    });

    it("speaks when the contract rule is off, the paper or day differs, or it is not a notice step", () => {
      expect(keys(s({ settings: settings({ contract: { enabled: false } }) }), "17")).toHaveLength(2);
      expect(keys(s({ settings: settings({ contract: { stages: { closing: false } } }) }), "17")).toHaveLength(2);
      expect(keys(s({ contracts: [{ ...contract, id: "other" }] }), "17")).toHaveLength(2);
      expect(keys(s({ contracts: [{ ...contract, noticeByDays: 60 }] }), "17")).toHaveLength(2);
      expect(keys(s({ projectSteps: [step()] }), "17")).toHaveLength(2);
    });
  });

  it("one notification a step and stage, saying what the date is", () => {
    const say = (day: string, over: Partial<ProjectStepInput> = {}) => composeReminder(groupReminders(on(snap({ projectSteps: [step(over)] }), day))[0]!);
    expect(say("10")).toMatchObject({ subject: "Roof: Second payment on Tue, Nov 17", message: "A payment is due on Tue, Nov 17: Second payment.", path: "/projects/p1", recipients: ["admin", "u1"] });
    expect(say("17", { kind: "start", title: "Work begins" }).message).toBe("Work starts today: Work begins.");
    expect(say("18", { kind: "milestone", title: "Tear off" })).toMatchObject({ subject: "Roof: Tear off is not marked done", message: "Tear off was due on Tue, Nov 17 and is not marked done." });
    expect(say("17").channels).toEqual(["bell", "push", "email"]);
    expect(say("17").essential).toBe(false);
  });
});
