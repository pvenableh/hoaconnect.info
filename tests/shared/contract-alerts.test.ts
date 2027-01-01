/** When a contract can be stopped, and who is told (docs/spec-contract-alerts.md). Made-up people. */
import { describe, expect, it } from "vitest";
import { checkTerms, contractLine, contractState, sameEnd, type ContractTerms } from "../../core/shared/vendors/contract-alerts";
import { evaluateReminders, groupReminders, type ContractInput, type ReminderSnapshot } from "../../core/shared/reminders/rules";
import { composeReminder } from "../../core/shared/reminders/messages";
import { resolveReminderSettings } from "../../core/shared/reminders/settings";
import { fromContracts } from "../../core/shared/home/need-sources";

// Three years, renewing yearly unless notice is given 90 to 120 days before it ends.
const lift: ContractTerms = { endsOn: "2027-01-18", renewal: "renews", renewsMonths: 12, noticeByDays: 90, noticeFromDays: 120, handledTerm: null, handledAs: null };
const ends: ContractTerms = { ...lift, renewal: "ends", renewsMonths: null, noticeByDays: null, noticeFromDays: null };
const stageOn = (c: ContractTerms, day: string) => contractState(c, day)?.stage ?? null;

describe("the days that matter", () => {
  it.each([
    ["2026-08-20", null],
    ["2026-08-21", "soon"],
    ["2026-09-19", "soon"],
    ["2026-09-20", "opens"],
    ["2026-10-05", "opens"],
    ["2026-10-06", "closing"],
    ["2026-10-20", "closing"], // the last day is still in time
    ["2026-10-21", "missed"],
    ["2026-10-27", "missed"],
    ["2026-10-28", null],
    ["2027-01-18", null],
  ])("on %s: %s", (day, want) => expect(stageOn(lift, day)).toBe(want));

  it("a deadline missed months ago sends nothing, and the page still says so", () => {
    const s = contractState(lift, "2027-01-01")!;
    expect(s).toMatchObject({ stage: null, deadlinePassed: true, decide: true, noticeFrom: "2026-09-20", noticeBy: "2026-10-20", nextEnds: "2028-01-18" });
    expect(contractLine(s, "renews")).toBe("Renews by itself after January 18, 2027, until January 18, 2028. The last day to give notice was October 20, 2026.");
  });
  it("after it renews, the next term has its own days", () => {
    expect(contractState(lift, "2027-01-19")).toMatchObject({ termEnds: "2028-01-18", noticeBy: "2027-10-20", stage: null });
    expect(stageOn(lift, "2027-10-10")).toBe("closing");
  });
  it("counts renewals from the signed day, so the end of a month does not drift", () => {
    expect(contractState({ ...lift, endsOn: "2026-08-31", renewsMonths: 6 }, "2027-03-01")?.termEnds).toBe("2027-08-31");
  });
  it("with no first day on file, notice counts as open 60 days before the last one", () => {
    const c = { ...lift, noticeFromDays: null };
    expect([stageOn(c, "2026-07-22"), stageOn(c, "2026-08-20"), stageOn(c, "2026-08-21")]).toEqual(["soon", "soon", "opens"]);
  });
  it("one that ends, or with no notice days, is told 60 days before; one that is over, never", () => {
    expect([stageOn(ends, "2026-11-18"), stageOn(ends, "2026-11-19"), stageOn(ends, "2027-01-18"), stageOn(ends, "2027-01-19")]).toEqual([null, "ends", "ends", null]);
    expect(stageOn({ ...lift, noticeByDays: null, noticeFromDays: null }, "2026-12-01")).toBe("ends");
    expect(contractState({ ...ends, endsOn: null }, "2026-12-01")).toBeNull();
  });
  it("month to month is watched for its signed term only", () => {
    const c = { ...lift, renewsMonths: 1, noticeByDays: 20, noticeFromDays: null };
    expect(stageOn(c, "2026-12-29")).toBe("closing");
    for (let d = 19; d < 32; d++) expect(stageOn(c, `2027-01-${d}`)).toBeNull();
  });
});

describe("once it is decided", () => {
  it("kept: quiet for this term, told again for the next", () => {
    const c = { ...lift, handledTerm: "2027-01-18", handledAs: "kept" as const };
    expect(contractState(c, "2026-10-10")).toMatchObject({ stage: null, handled: "kept", renews: true });
    expect(contractState(c, "2027-10-10")).toMatchObject({ stage: "closing", handled: null });
  });
  it("notice given: it ends with this term and does not renew", () => {
    const c = { ...lift, handledTerm: "2027-01-18", handledAs: "notice" as const };
    expect(contractState(c, "2026-10-10")).toMatchObject({ stage: null, renews: false, nextEnds: null });
    expect(contractState(c, "2027-01-19")).toBeNull();
    expect(contractState(c, "2029-10-10")).toBeNull();
  });
});

it("says what is wrong with the terms", () => {
  expect(checkTerms(lift)).toBeNull();
  expect(checkTerms(ends)).toBeNull();
  for (const bad of [{ endsOn: null }, { renewsMonths: null }, { noticeByDays: null }, { noticeFromDays: 60 }, { renewsMonths: 1 }]) expect(checkTerms({ ...lift, ...bad })).toBeTruthy();
});

describe("the reminders", () => {
  const contract = (over: Partial<ContractInput> = {}): ContractInput => ({ ...lift, id: "k1", title: "Elevator maintenance", vendorId: "v1", vendor: "Lift Co", readerUserIds: ["admin", "board"], otherUserIds: ["manager", "admin"], ...over });
  const snap = (rules: Record<string, unknown>, over: Partial<ReminderSnapshot> = {}): ReminderSnapshot => ({
    org: { id: "o", slug: "o", name: "Oak", timeZone: "America/New_York", graceDays: 0 },
    settings: resolveReminderSettings({ rules }),
    charges: [], meetings: [], requests: [], polls: [], vendors: [], contracts: [contract()], adminUserIds: ["admin"], ...over,
  });
  const on = { contract: { enabled: true } };
  const at = (s: ReminderSnapshot, day: string) => evaluateReminders(s, new Date(`${day}T15:00:00Z`));

  it("is off until the community turns it on", () => {
    expect(at(snap({}), "2026-10-06").every((r) => !r.enabled)).toBe(true);
    expect(at(snap(on), "2026-10-06").every((r) => r.enabled)).toBe(true);
  });
  it("each person once a stage, by bell, push and email, with the same key all through the window", () => {
    const first = at(snap(on), "2026-10-06");
    expect(first.map((r) => r.member)).toEqual(["admin", "board", "manager"]);
    expect(first[0]).toMatchObject({ key: "contract:k1:closing@20270118:admin", channels: ["bell", "push", "email"] });
    expect(at(snap(on), "2026-10-20").map((r) => r.key)).toEqual(first.map((r) => r.key));
  });
  it("turning it on today sends nothing for a deadline long gone", () => {
    expect(at(snap(on), "2027-01-01")).toEqual([]);
  });
  it("someone who can't open the vendor page is told the vendor's name only, whatever the community's wording", () => {
    for (const day of ["2026-08-21", "2026-09-20", "2026-10-06", "2026-10-21"]) {
      const groups = groupReminders(at(snap(on), day)).map((g) => composeReminder(g, { subject: "{{contract}} {{ends}}", intro: "{{notice_by}}" }));
      const brief = groups.find((g) => g.recipients.includes("manager"))!;
      expect(brief.recipients).toEqual(["manager"]);
      const said = JSON.stringify([brief.subject, brief.message, brief.heading, brief.intro, brief.path, brief.vars]);
      expect(said).toContain("Lift Co");
      expect(said).not.toMatch(/Elevator|January|October|September|renew|admin\/vendors|v1/i);
      expect(groups.find((g) => g.recipients.includes("board"))!.subject).toBe("Elevator maintenance January 18, 2027");
    }
  });
  it("says what to do by when", () => {
    const say = (day: string) => composeReminder(groupReminders(at(snap(on), day))[0]!);
    expect(say("2026-10-06")).toMatchObject({
      subject: "Lift Co: last day to give notice is October 20, 2026",
      intro: "Elevator maintenance with Lift Co renews by itself after January 18, 2027, until January 18, 2028. To stop it, give written notice by October 20, 2026.",
      path: "/admin/vendors/v1",
    });
    expect(say("2026-08-21").intro).toContain("from September 20, 2026 to October 20, 2026");
    expect(say("2026-10-21").subject).toContain("has passed");
  });
  it("the vendor's own end date stays quiet only when it is this contract's and contract alerts are on", () => {
    const both = { ...on, coverage: { enabled: true } };
    const coverage = (rules: Record<string, unknown>, activeUntil: string) => at(snap(rules, { vendors: [{ id: "v1", name: "Lift Co", activeUntil }] }), "2027-01-05").filter((r) => r.rule === "coverage").length;
    expect(coverage(both, "2027-01-18")).toBe(0);
    expect(coverage(both, "2027-01-20")).toBe(1);
    expect(coverage({ coverage: { enabled: true } }, "2027-01-18")).toBe(1);
    expect(sameEnd("2028-01-18", lift, contractState(lift, "2027-06-01"))).toBe(true);
  });
});

it("is a card on the board's home, pressing only in the last days to give notice", () => {
  const row = { id: "k1", vendorId: "v1", vendor: "Lift Co", title: "Elevator maintenance", due: "2026-10-20", renews: true, line: "x" };
  const now = new Date("2026-10-07T16:00:00Z");
  expect(fromContracts([{ ...row, stage: "closing" }], "board", now)[0]).toMatchObject({ tier: 1, eyebrow: "Give notice by Oct 20", route: "/admin/vendors/v1", hat: "board" });
  expect(fromContracts([{ ...row, stage: "ends", due: "2026-11-20" }], "admin", now)[0]).toMatchObject({ tier: 2, eyebrow: "Renews after Nov 20" });
});
