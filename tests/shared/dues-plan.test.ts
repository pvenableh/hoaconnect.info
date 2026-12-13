/**
 * The dues wizard's plan (docs/spec-payments-desk.md §4.3): the preview's
 * charges are the billing worker's first run (both call `scheduleDrafts`), the
 * books start date bounds the first month, and held credit (PB.A) covers the
 * first bills as the worker will apply it.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { billableLinksOf, firstRunDay, pausedNote, pausedWatermark, planDuesRun, scheduleDrafts, unitFactsOf } from "#core/shared/billing/dues-plan";
import { planPayAhead } from "#core/shared/billing/pay-ahead";
import { creditFromRows } from "#core/shared/billing/dues-credit";
import { centsOf, defaultStart, groupInputOf, placement, previewCsv, previewFacts, previewRows, startMonths, type DuesPreview } from "#core/shared/billing/dues-form";
import { scheduleRows, type GroupInput } from "#core/shared/billing/schedule-group";

const ORG = "org";
const funds = [
  { id: "op", organization: ORG, name: "Operating", kind: "operating", status: "active" },
  { id: "res", organization: ORG, name: "Reserve savings", kind: "reserve", status: "active" },
];
const unitRows = [
  { id: "u1", unit_number: "201", voting_weight: "40", dues_rate: "400.01" },
  { id: "u2", unit_number: "202", voting_weight: "35", dues_rate: "300.00" },
  { id: "u3", unit_number: "203", voting_weight: "25", dues_rate: null },
  { id: "u4", unit_number: "204", voting_weight: "0", dues_rate: null },
];
const linkRows = [
  { member_id: "ann", unit_id: "u1", member_type: "owner", status: "published" },
  { member_id: "bob", unit_id: "u2", member_type: "owner", status: "published", ownership_percentage: "50" },
  { member_id: "cam", unit_id: "u2", member_type: "owner", status: "published", ownership_percentage: "50" },
  { member_id: "dee", unit_id: "u3", member_type: "owner", status: "published" },
  { member_id: "gone", unit_id: "u4", member_type: "owner", status: "published" },
];
const active = new Set(["ann", "bob", "cam", "dee"]);
const units = unitFactsOf(unitRows);
const links = billableLinksOf(linkRows, active);

const group = (over: Partial<GroupInput> = {}): GroupInput => ({
  title: "Monthly dues",
  who: { all: true },
  split_method: "equal",
  co_owner_split: "primary",
  cadence: "monthly",
  start_date: "2027-01-01",
  funds: [{ fundId: "op", amount: 320 }, { fundId: "res", amount: 80 }],
  ...over,
});
const rowsOf = (g: GroupInput) => scheduleRows(g, { orgId: ORG, userId: "me", groupId: "g1" }).map((r, i) => ({ ...r, id: `s${i}` })) as any[];

/** The loop the worker's `generate` runs, one schedule at a time. */
function workerRun(rows: any[], asOf: string) {
  return rows.flatMap((schedule) => {
    const run = scheduleDrafts({ orgId: ORG, schedule, schedules: rows, funds, units, links, asOf });
    return run.ok ? run.drafts.map((d) => ({ unitId: d.unit, memberId: d.member, fundId: run.fund, cents: Math.round(d.amount * 100), dueDate: d.due_date })) : [];
  });
}
const plain = (c: { unitId: string; memberId: string; fundId: string | null; cents: number; dueDate: string }) => ({
  unitId: c.unitId,
  memberId: c.memberId,
  fundId: c.fundId,
  cents: c.cents,
  dueDate: c.dueDate,
});

describe("planDuesRun", () => {
  it.each([
    ["equal", group()],
    ["equal, co-owners", group({ co_owner_split: "ownership" })],
    ["unit rate", group({ split_method: "unit_rate", funds: [{ fundId: "op", bps: 5000 }, { fundId: "res", bps: 5000 }] })],
    ["percentage interest", group({ split_method: "percent_interest", who: { units: ["u1", "u2", "u3"] }, funds: [{ fundId: "op", amount: 1000 }] })],
  ])("previews the worker's first run to the cent (%s)", (_name, g) => {
    const rows = rowsOf(g);
    const asOf = firstRunDay("2027-01-01", 14, "2026-12-12");
    expect(asOf).toBe("2026-12-18");
    const plan = planDuesRun(ORG, rows, units, links, funds, asOf);
    expect(plan.periods.map((p) => p.due)).toEqual(["2027-01-01"]);
    const sorted = (list: any[]) => list.map((c) => JSON.stringify(plain(c))).sort();
    expect(sorted(plan.periods[0]!.charges)).toEqual(sorted(workerRun(rows, asOf)));
    expect(plan.periods[0]!.totalCents).toBe(workerRun(rows, asOf).reduce((t, c) => t + c.cents, 0));
  });

  it("is the function the worker generates with", () => {
    expect(readFileSync(resolve(__dirname, "../../scripts/billing-worker.ts"), "utf8")).toMatch(/scheduleDrafts\(\{/);
  });

  it("splits each unit's rate between the funds and names the homes left out", () => {
    const plan = planDuesRun(ORG, rowsOf(group({ split_method: "unit_rate", funds: [{ fundId: "op", bps: 5000 }, { fundId: "res", bps: 5000 }] })), units, links, funds, "2026-12-18");
    // $400.01 in halves: the odd cent goes to the first fund line.
    expect(plan.periods[0]!.charges.filter((c) => c.unitId === "u1").map((c) => [c.fundId, c.cents])).toEqual([["op", 20001], ["res", 20000]]);
    expect(plan.skipped).toEqual(
      expect.arrayContaining([
        { reason: "no_rate", unitIds: ["u3"] },
        { reason: "no_owner", unitIds: ["u4"] },
      ]),
    );
  });

  it("refuses the whole run when a billed home has no percentage interest", () => {
    const bare = unitFactsOf(unitRows.map((u) => (u.id === "u3" ? { ...u, voting_weight: null } : u)));
    const plan = planDuesRun(ORG, rowsOf(group({ split_method: "percent_interest", funds: [{ fundId: "op", amount: 1000 }] })), bare, links, funds, "2026-12-18");
    expect(plan.refused).toEqual({ reason: "no_weight", unitIds: ["u3"] });
    expect(plan.periods).toEqual([]);
  });

  it("posts every month already due when the start is past", () => {
    const plan = planDuesRun(ORG, rowsOf(group({ start_date: "2026-11-01" })), units, links, funds, "2026-12-12");
    expect(plan.periods.map((p) => p.due)).toEqual(["2026-11-01", "2026-12-01"]);
  });
});

describe("held credit on the first run", () => {
  const plan = planDuesRun(ORG, rowsOf(group()), units, links, funds, "2026-12-18");

  it("covers the new bills after older open ones, and reports credit still waiting", () => {
    const credit = creditFromRows({
      plan,
      // Ann owes $50 from December: the credit pays that first.
      open: [{ id: "old", member: "ann", status: "active", amount: "50.00", amount_paid: "0", due_date: "2026-12-01", request_type: "monthly_dues", fund: "op" }],
      creditRows: [{ transaction: "t1", member: "ann", payment_request: null, amount: "230.00", date: "2027-01-01" }],
      waitingRows: [{ member: "dee", amount: "-250.00" }],
      funds,
      order: "due_date_then_type",
    });
    const annIds = plan.periods[0]!.charges.map((c, i) => [c.memberId, `2027-01:${i}`] as const).filter(([m]) => m === "ann").map(([, id]) => id);
    expect(annIds.reduce((t, id) => t + (credit.applied[id] ?? 0), 0)).toBe(18000);
    expect(credit.waiting).toEqual({ dee: 25000 });
  });
});

describe("the wizard's answers", () => {
  it("offers first-of-month dates, from the books start date when there is one", () => {
    const months = startMonths("2026-12-12", "2027-01-01");
    expect(months[0]).toBe("2027-01-01");
    expect(defaultStart(months, "2026-12-12")).toBe("2027-01-01");
    expect(startMonths("2026-12-12", null)[0]).toBe("2026-12-01");
    expect(defaultStart(startMonths("2026-12-12", null), "2026-12-12")).toBe("2027-01-01");
    // Books open since January: February's month can still be billed from January.
    expect(startMonths("2027-02-10", "2027-01-01")[0]).toBe("2027-01-01");
    expect(defaultStart(startMonths("2027-02-10", "2027-01-01"), "2027-02-10")).toBe("2027-03-01");
  });

  it("says what is left to place", () => {
    const lines = [{ fundId: "", value: "320" }, { fundId: "res", value: "60" }];
    expect(placement("equal", 40000, lines)).toEqual({ ok: false, words: "$20.00 not placed" });
    expect(placement("equal", 38000, lines)).toEqual({ ok: true, words: "$380.00 a home, all placed" });
    expect(placement("unit_rate", null, [{ fundId: "", value: "80" }, { fundId: "res", value: "20" }])).toEqual({ ok: true, words: "100% placed" });
    expect(placement("equal", 100, [{ fundId: "", value: "1" }, { fundId: "", value: "1" }]).ok).toBe(false);
    expect(centsOf("$1,200.50")).toBe(120050);
    expect(centsOf("")).toBeNull();
  });

  it("builds the group the routes take", () => {
    const g = groupInputOf({ title: " Dues ", who: { all: true }, method: "unit_rate", coOwner: "primary", cadence: "quarterly", start: "2027-01-01", end: "", daysAhead: 14, lines: [{ fundId: "", value: "80" }, { fundId: "res", value: "20" }] });
    expect(g).toMatchObject({ title: "Dues", end_date: null, funds: [{ fundId: null, bps: 8000 }, { fundId: "res", bps: 2000 }] });
  });

  it("folds the fund lines into a row per home, with the facts line and a safe CSV", () => {
    const preview: DuesPreview = {
      postsOn: "2026-12-18",
      firstDue: "2027-01-01",
      plan: planDuesRun(ORG, rowsOf(group()), units, links, funds, "2026-12-18"),
      credit: { applied: { "2027-01:0": 100 }, waiting: {} },
      units: { u1: "201", u2: "202", u3: "203", u4: "204" },
      members: { ann: "=HYPERLINK()", bob: "Bob", cam: "Cam", dee: "Dee" },
      funds: { op: "Operating", res: "Reserve savings" },
    };
    const rows = previewRows(preview);
    expect(rows.map((r) => r.unit)).toEqual(["Unit 201", "Unit 202", "Unit 203"]);
    expect(rows[0]).toMatchObject({ cents: 40000, funds: "Operating $320.00 · Reserve savings $80.00" });
    expect(previewFacts(preview, "monthly")).toBe("3 homes · $1,200.00 a month · Operating $960.00 · Reserve savings $240.00");
    expect(previewCsv(rows)).toContain("'=HYPERLINK()");
  });
});

describe("a line funds-off has paused (plan-payments-easy Decided 13)", () => {
  const rows = () => rowsOf(group({ start_date: "2027-01-01" }));
  /** The worker's `generate` for one schedule: post, or move a paused line past what fell due. */
  function run(schedule: any, all: any[], asOf: string, fundsOn: boolean) {
    const made = scheduleDrafts({ orgId: ORG, schedule, schedules: all, funds, units, links, asOf, fundsOn });
    if (made.ok === false) {
      const upTo = made.paused ? pausedWatermark(schedule, asOf) : null;
      if (upTo) schedule.last_generated_period = upTo;
      return [];
    }
    const periods = [...new Set(made.drafts.map((d) => d.period))].sort();
    if (periods.length) schedule.last_generated_period = periods.at(-1);
    return made.drafts;
  }

  it("at Collect the Reserve line posts nothing, Operating still bills, and the preview agrees", () => {
    const [op, res] = rows();
    const all = [op, res];
    const made = scheduleDrafts({ orgId: ORG, schedule: res, schedules: all, funds, units, links, asOf: "2027-01-01", fundsOn: false });
    expect(made).toMatchObject({ ok: false, paused: true });
    const posted = all.flatMap((s) => run({ ...s }, all, "2027-01-01", false));
    expect(new Set(posted.map((d) => d.source_id))).toEqual(new Set([op.id]));
    const plan = planDuesRun(ORG, all, units, links, funds, "2027-01-01", undefined, false);
    expect(plan.paused).toEqual(["res"]);
    expect(plan.periods[0]!.byFund).toEqual([{ fundId: "op", cents: posted.reduce((t, d) => t + Math.round(d.amount * 100), 0) }]);
    expect(planDuesRun(ORG, all, units, links, funds, "2027-01-01", undefined, true).periods[0]!.byFund).toHaveLength(2);
  });

  it("resumes from the next due date once funds are back, with no back-billing", () => {
    const [op, res] = rows();
    const all = [op, res];
    expect(run(res, all, "2026-12-18", true).map((d) => d.due_date)).toContain("2027-01-01");
    // Lowered to Collect: February, March and April fall due while it is paused.
    for (const asOf of ["2027-01-18", "2027-02-01", "2027-03-01", "2027-04-01"]) expect(run(res, all, asOf, false)).toEqual([]);
    expect(res.last_generated_period).toBe("2027-04");
    // Raised again: nothing for the paused months; May posts when its day comes.
    expect(run(res, all, "2027-04-02", true)).toEqual([]);
    expect([...new Set(run(res, all, "2027-04-17", true).map((d) => d.due_date))]).toEqual(["2027-05-01"]);
  });

  it("leaves a period that is not yet due to post if funds are back before its date", () => {
    const [op, res] = rows();
    const all = [op, res];
    res.last_generated_period = "2027-01";
    run(res, all, "2027-01-20", false); // February is within the 14 days, not yet due
    expect(res.last_generated_period).toBe("2027-01");
    expect([...new Set(run(res, all, "2027-01-25", true).map((d) => d.due_date))]).toEqual(["2027-02-01"]);
  });

  it("never pauses Operating, a line with no fund, or anything while funds are on", () => {
    const [op, res] = rows();
    for (const [s, fundsOn] of [[op, false], [{ ...res, fund: null }, false], [res, true], [res, undefined]] as const) {
      expect(scheduleDrafts({ orgId: ORG, schedule: s, schedules: rows(), funds, units, links, asOf: "2027-01-01", fundsOn }).ok).toBe(true);
    }
  });

  it("is not offered to pay ahead", () => {
    const all = rows();
    const input = { orgId: ORG, memberId: "ann", today: "2026-12-13", months: 3, schedules: all, funds, links, charges: [], units };
    expect(new Set(planPayAhead(input).map((m) => m.fundId))).toEqual(new Set(["op", "res"]));
    expect(new Set(planPayAhead({ ...input, fundsOn: false }).map((m) => m.fundId))).toEqual(new Set(["op"]));
  });

  it("the worker and the schedules note use the same rule", () => {
    const worker = readFileSync(resolve(__dirname, "../../scripts/billing-worker.ts"), "utf8");
    expect(worker).toMatch(/const fundsOn = featureOn\(org\.modules, "funds"\)/);
    expect(worker).toMatch(/target\.paused \? pausedWatermark\(s, AS_OF\)/);
    expect(pausedNote("Reserve savings", { finance_level: "collect" })).toContain("The Collect level doesn't include funds");
    expect(pausedNote("Reserve savings", { finance_level: "track", funds: false })).toContain("Funds are turned off");
  });
});
