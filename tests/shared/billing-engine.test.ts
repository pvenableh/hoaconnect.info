import { describe, it, expect } from "vitest";
import {
  chargesDueForPeriod,
  lateFeesToApply,
  autopayRunsFor,
  planAutopay,
  periodsFor,
  periodLabel,
  existingScheduleKeys,
  nextDueDate,
  type BillableLink,
  type ScheduleLike,
  type ChargeLike,
  type LateFeePolicy,
  type MethodLike,
  type AutopayAttempt,
} from "#core/shared/billing/engine";
import { autopayNotices } from "#core/shared/billing/autopay";

const schedule = (over: Partial<ScheduleLike> = {}): ScheduleLike => ({
  id: "sch1",
  title: "Dues",
  amount: 300,
  frequency: "monthly",
  cadence: "monthly",
  amount_source: "fixed",
  audience: { all: true },
  generate_days_ahead: 14,
  start_date: "2026-01-01",
  end_date: null,
  last_generated_period: null,
  ...over,
});

const link = (over: Partial<BillableLink> = {}): BillableLink => ({
  member: "m1",
  unit: "u1",
  start_date: "2025-06-01",
  end_date: null,
  ownership_percentage: null,
  is_primary_unit: true,
  member_type: "owner",
  ...over,
});

const charge = (over: Partial<ChargeLike> = {}): ChargeLike => ({
  id: "c1",
  member: "m1",
  unit: "u1",
  request_type: "monthly_dues",
  status: "active",
  amount: 300,
  amount_remaining: 300,
  due_date: "2026-03-01",
  source: "schedule",
  source_id: "sch1",
  period_start: "2026-03-01",
  ...over,
});

const policy = (over: Partial<LateFeePolicy> = {}): LateFeePolicy => ({
  enabled: true,
  amount: 25,
  kind: "flat",
  repeat: "once",
  cap: null,
  grace_days: 10,
  ...over,
});

const AUTH = "2026-01-01T00:00:00.000Z";
const method = (over: Partial<MethodLike> = {}): MethodLike => ({
  id: "pm1",
  member: "m1",
  is_autopay: true,
  autopay_day: 5,
  status: "active",
  autopay_authorized_at: AUTH,
  ...over,
});

describe("periodsFor", () => {
  it("monthly periods are whole calendar months anchored on start_date", () => {
    const p = periodsFor(schedule(), "2026-02-20");
    expect(p.map((x) => x.key)).toEqual(["2026-01", "2026-02", "2026-03"]);
    expect(p[0]).toMatchObject({ start: "2026-01-01", end: "2026-01-31", due: "2026-01-01" });
  });

  it("semiannual cadence yields two periods a year, six months long", () => {
    const p = periodsFor(schedule({ cadence: "semiannual", start_date: "2026-01-01" }), "2027-01-01");
    expect(p.map((x) => x.key)).toEqual(["2026-01", "2026-07", "2027-01"]);
    expect(p[1]).toMatchObject({ start: "2026-07-01", end: "2026-12-31" });
  });

  it("falls back to legacy frequency when cadence is null", () => {
    const p = periodsFor(schedule({ cadence: null, frequency: "quarterly" }), "2026-12-01");
    expect(p.map((x) => x.key)).toEqual(["2026-01", "2026-04", "2026-07", "2026-10"]);
  });

  it("stops at end_date and honours generate_days_ahead", () => {
    // Apr 1 is due in 14 days on Mar 18; not on Mar 17.
    expect(periodsFor(schedule(), "2026-03-17").at(-1)?.key).toBe("2026-03");
    expect(periodsFor(schedule(), "2026-03-18").at(-1)?.key).toBe("2026-04");
    expect(periodsFor(schedule({ end_date: "2026-02-15" }), "2026-12-01").map((x) => x.key)).toEqual([
      "2026-01",
      "2026-02",
    ]);
  });
});

describe("chargesDueForPeriod", () => {
  it("bills the responsible owner the full fixed amount, keyed (schedule, unit, period)", () => {
    const drafts = chargesDueForPeriod(schedule({ last_generated_period: "2026-02" }), [link()], "2026-03-01");
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({
      key: "sch1:u1:2026-03",
      title: "Dues — March 2026",
      schedule: "sch1",
      unit: "u1",
      member: "m1",
      period: "2026-03",
      period_start: "2026-03-01",
      period_end: "2026-03-31",
      due_date: "2026-03-01",
      amount: 300,
      prorated: false,
      request_type: "monthly_dues",
      source: "schedule",
      source_id: "sch1",
    });
  });

  it("prorates daily on a link's first period only (month boundary)", () => {
    const l = link({ start_date: "2026-01-15" });
    const jan = chargesDueForPeriod(schedule(), [l], "2026-01-01");
    expect(jan).toHaveLength(1);
    // Jan 15..31 inclusive = 17 of 31 days.
    expect(jan[0].amount).toBe(Math.round((300 * 17) / 31 * 100) / 100);
    expect(jan[0].prorated).toBe(true);

    const feb = chargesDueForPeriod(schedule({ last_generated_period: "2026-01" }), [l], "2026-02-01");
    expect(feb[0]).toMatchObject({ period: "2026-02", amount: 300, prorated: false });
  });

  it("a link that starts on the period's first day is not prorated", () => {
    const d = chargesDueForPeriod(schedule(), [link({ start_date: "2026-01-01" })], "2026-01-01");
    expect(d[0]).toMatchObject({ amount: 300, prorated: false });
  });

  it("splits ownership_pct across active co-owners and the shares sum to the total", () => {
    const links = [
      link({ member: "a", ownership_percentage: 33.33 }),
      link({ member: "b", ownership_percentage: 33.33, is_primary_unit: false }),
      link({ member: "c", ownership_percentage: 33.34, is_primary_unit: false }),
    ];
    const d = chargesDueForPeriod(schedule({ amount_source: "ownership_pct", amount: 100 }), links, "2026-01-01");
    expect(d).toHaveLength(3);
    const total = d.reduce((s, x) => s + x.amount, 0);
    expect(Math.round(total * 100)).toBe(10000);
    expect(d.map((x) => x.key)).toEqual(["sch1:u1:2026-01:a", "sch1:u1:2026-01:b", "sch1:u1:2026-01:c"]);
  });

  it("splits equally when any co-owner is missing a percentage", () => {
    const links = [link({ member: "a" }), link({ member: "b", is_primary_unit: false, ownership_percentage: 60 })];
    const d = chargesDueForPeriod(schedule({ amount_source: "ownership_pct", amount: 301 }), links, "2026-01-01");
    expect(d.map((x) => x.amount).sort()).toEqual([150.5, 150.5]);
  });

  it("an old per_unit_rate row, not yet rewritten, bills the amount per unit", () => {
    const d = chargesDueForPeriod(schedule({ amount_source: "per_unit_rate", amount: 300 }), [link()], "2026-01-01");
    expect(d[0]!.amount).toBe(300);
  });

  const units = [
    { unitId: "u1", label: "1", duesRateCents: 32000, weight: 60 },
    { unitId: "u2", label: "2", duesRateCents: null, weight: 40 },
  ];
  const two = [link(), link({ member: "m2", unit: "u2" })];

  it("unit_rate bills each unit its rate for the months in the period, and reports the one with none", () => {
    const skipped: unknown[] = [];
    const d = chargesDueForPeriod(schedule({ split_method: "unit_rate", amount: 0, cadence: "quarterly" }), two, "2026-01-01", {
      units,
      onSkip: (r, period, refused) => skipped.push([r.reason, r.unitIds, period, refused]),
    });
    expect(d.map((x) => [x.unit, x.amount])).toEqual([["u1", 960]]);
    expect(skipped).toEqual([["no_rate", ["u2"], "2026-01", false]]);
  });

  it("a unit_rate group splits each unit's rate by the funds' shares, to the cent", () => {
    const group = [
      { scheduleId: "sch1", fundId: "op", bps: 6667 },
      { scheduleId: "sch2", fundId: "res", bps: 3333 },
    ];
    const run = (id: string) =>
      chargesDueForPeriod(schedule({ id, split_method: "unit_rate", amount: 0 }), [link()], "2026-01-01", { units, group })[0]!;
    expect(run("sch1").amount).toBe(213.34);
    expect(run("sch2").amount).toBe(106.66);
    expect(run("sch1").dueDate).toBe(run("sch2").dueDate);
  });

  it("percent_interest refuses the whole period while a billed unit has no interest", () => {
    const skipped: unknown[] = [];
    const d = chargesDueForPeriod(schedule({ split_method: "percent_interest", amount: 1000 }), two, "2026-01-01", {
      units: [units[0]!, { ...units[1]!, weight: null }],
      onSkip: (r, _p, refused) => skipped.push([r.reason, r.unitIds, refused]),
    });
    expect(d).toEqual([]);
    expect(skipped).toEqual([["no_weight", ["u2"], true]]);
  });

  it("is idempotent on re-run: existing keys and last_generated_period suppress drafts", () => {
    const first = chargesDueForPeriod(schedule(), [link()], "2026-03-01");
    expect(first.map((x) => x.period)).toEqual(["2026-01", "2026-02", "2026-03"]);
    const existingKeys = new Set(first.map((x) => x.key));
    expect(chargesDueForPeriod(schedule(), [link()], "2026-03-01", { existingKeys })).toEqual([]);
    expect(chargesDueForPeriod(schedule({ last_generated_period: "2026-03" }), [link()], "2026-03-01")).toEqual([]);
  });

  it("excludes an end-dated link, a not-yet-started link, and a tenant", () => {
    const links = [
      link({ member: "gone", end_date: "2026-02-28" }),
      link({ member: "future", start_date: "2026-04-01" }),
      link({ member: "renter", member_type: "tenant" }),
      link({ member: "here", is_primary_unit: false }),
    ];
    const d = chargesDueForPeriod(schedule({ last_generated_period: "2026-02" }), links, "2026-03-01");
    expect(d.map((x) => x.member)).toEqual(["here"]);
  });

  it("a link ending mid-period is still billed for that period", () => {
    const d = chargesDueForPeriod(
      schedule({ last_generated_period: "2026-02" }),
      [link({ end_date: "2026-03-10" })],
      "2026-03-01",
    );
    expect(d).toHaveLength(1);
  });

  it("audience { units } restricts which unit links are billed", () => {
    const links = [link({ unit: "u1" }), link({ unit: "u2", member: "m2" })];
    const d = chargesDueForPeriod(schedule({ audience: { units: ["u2"] } }), links, "2026-01-01");
    expect(d.map((x) => x.unit)).toEqual(["u2"]);
  });

  it("with co-owners under fixed, the primary-unit link is responsible, else the earliest start", () => {
    const links = [
      link({ member: "late", start_date: "2025-09-01", is_primary_unit: false }),
      link({ member: "early", start_date: "2025-01-01", is_primary_unit: false }),
    ];
    expect(chargesDueForPeriod(schedule(), links, "2026-01-01")[0].member).toBe("early");
    const withPrimary = [...links, link({ member: "prim", start_date: "2025-12-01", is_primary_unit: true })];
    expect(chargesDueForPeriod(schedule(), withPrimary, "2026-01-01")[0].member).toBe("prim");
  });

  it("returns nothing for a paused or canceled schedule", () => {
    expect(chargesDueForPeriod(schedule({ status: "paused" }), [link()], "2026-01-01")).toEqual([]);
  });
});

describe("lateFeesToApply", () => {
  it("does nothing while disabled or inside the grace period", () => {
    expect(lateFeesToApply([charge()], policy({ enabled: false }), "2026-04-01")).toEqual([]);
    // due Mar 1 + 10 days grace = Mar 11; not late until Mar 12.
    expect(lateFeesToApply([charge()], policy(), "2026-03-11")).toEqual([]);
    expect(lateFeesToApply([charge()], policy(), "2026-03-12")).toHaveLength(1);
  });

  it("applies one flat fee per charge, keyed on the charge and period", () => {
    const fees = lateFeesToApply([charge()], policy(), "2026-03-20");
    expect(fees[0]).toMatchObject({
      key: "late_fee:c1:once",
      title: "Late fee — due Mar 1, 2026",
      charge: "c1",
      member: "m1",
      unit: "u1",
      amount: 25,
      period: "once",
      due_date: "2026-03-20",
      request_type: "late_fee",
      source: "late_fee",
      source_id: "c1",
    });
  });

  it("percent fees are a percentage of the remaining balance", () => {
    const fees = lateFeesToApply([charge({ amount_remaining: 120 })], policy({ kind: "percent", amount: 10 }), "2026-04-01");
    expect(fees[0].amount).toBe(12);
  });

  it("never duplicates a fee for a period already carrying one (once)", () => {
    const existing = charge({
      id: "f1",
      request_type: "late_fee",
      source: "late_fee",
      source_id: "c1",
      period_start: "2026-03-20",
      status: "paid",
      amount: 25,
      amount_remaining: 0,
    });
    expect(lateFeesToApply([charge(), existing], policy(), "2026-05-01")).toEqual([]);
  });

  it("monthly repeat adds one fee per calendar month, skipping months already fed", () => {
    const march = lateFeesToApply([charge()], policy({ repeat: "monthly" }), "2026-03-20");
    expect(march[0].key).toBe("late_fee:c1:2026-03");
    const marchFee = charge({
      id: "f1",
      request_type: "late_fee",
      source: "late_fee",
      source_id: "c1",
      period_start: "2026-03-20",
      amount: 25,
      amount_remaining: 25,
      status: "paid",
    });
    expect(lateFeesToApply([charge(), marchFee], policy({ repeat: "monthly" }), "2026-03-28")).toEqual([]);
    const april = lateFeesToApply([charge(), marchFee], policy({ repeat: "monthly" }), "2026-04-02");
    expect(april.map((f) => f.key)).toEqual(["late_fee:c1:2026-04"]);
  });

  it("caps the running total of fees on a charge", () => {
    const marchFee = charge({
      id: "f1",
      request_type: "late_fee",
      source: "late_fee",
      source_id: "c1",
      period_start: "2026-03-20",
      amount: 25,
      amount_remaining: 25,
    });
    const april = lateFeesToApply([charge(), marchFee], policy({ repeat: "monthly", cap: 40 }), "2026-04-02");
    expect(april[0].amount).toBe(15);
    const aprilFee = charge({ ...marchFee, id: "f2", period_start: "2026-04-02", amount: 15, amount_remaining: 15 });
    expect(lateFeesToApply([charge(), marchFee, aprilFee], policy({ repeat: "monthly", cap: 40 }), "2026-05-02")).toEqual([]);
  });

  it("skips paid, canceled, draft charges and late fees themselves", () => {
    const rows = [
      charge({ id: "paid", status: "paid", amount_remaining: 0 }),
      charge({ id: "canceled", status: "canceled" }),
      charge({ id: "draft", status: "draft" }),
      charge({ id: "fee", request_type: "late_fee", source: "late_fee", source_id: "x" }),
      charge({ id: "partial", status: "partially_paid", amount_remaining: 50 }),
    ];
    expect(lateFeesToApply(rows, policy(), "2026-05-01").map((f) => f.charge)).toEqual(["partial"]);
  });

  it("a charge with a bank payment on its way is not late while it clears (spec-payments-exact §3)", () => {
    const rows = [charge(), charge({ id: "c2" })];
    expect(lateFeesToApply(rows, policy(), "2026-05-01", new Set(["c1"])).map((f) => f.charge)).toEqual(["c2"]);
  });
});

describe("autopayRunsFor", () => {
  const open = [
    charge({ id: "c2", due_date: "2026-04-01", amount_remaining: 300 }),
    charge({ id: "c1", due_date: "2026-03-01", amount_remaining: 120.5, status: "partially_paid" }),
    charge({ id: "other", member: "m2", amount_remaining: 10 }),
  ];
  /** A prior run of the same amount: no changed-amount notice stands in the way. */
  const known = (amountCents: number, over: Partial<AutopayAttempt> = {}): AutopayAttempt => ({
    member: "m1",
    date: "2026-03-01",
    status: "succeeded",
    amountCents,
    charges: ["old"],
    authorizedAt: AUTH,
    ...over,
  });
  const steady = { attempts: [known(42050)] };

  it("runs on the due date, oldest charge first, with the member's total", () => {
    const runs = autopayRunsFor("2026-04-01", [method()], open, [], [], steady);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ member: "m1", method: "pm1", charges: ["c1", "c2"], total: 420.5, totalCents: 42050, runOn: "2026-04-01", retryOf: null });
  });

  it("is not early: a charge not yet due is left alone", () => {
    const future = [charge({ id: "c3", due_date: "2026-04-01", amount_remaining: 300 })];
    expect(autopayRunsFor("2026-03-31", [method()], future, [], [], { attempts: [known(30000)] })).toEqual([]);
    expect(autopayRunsFor("2026-04-01", [method()], future, [], [], { attempts: [known(30000)] })).toHaveLength(1);
  });

  it("takes only what is due: a later charge waits for its own day", () => {
    const rows = [charge({ id: "a", due_date: "2026-04-01" }), charge({ id: "b", due_date: "2026-05-01" })];
    expect(autopayRunsFor("2026-04-01", [method()], rows, [], [], { attempts: [known(30000)] })[0]).toMatchObject({ charges: ["a"], total: 300 });
  });

  it("catches a charge due yesterday (a missed pass) today", () => {
    const rows = [charge({ id: "a", due_date: "2026-03-31" })];
    expect(autopayRunsFor("2026-04-01", [method()], rows, [], [], { attempts: [known(30000)] })).toHaveLength(1);
  });

  it("does not run for disabled methods, autopay off, or without a signed authorization", () => {
    expect(autopayRunsFor("2026-04-05", [method({ status: "disabled" })], open, [], [], steady)).toEqual([]);
    expect(autopayRunsFor("2026-04-05", [method({ is_autopay: false })], open, [], [], steady)).toEqual([]);
    expect(autopayRunsFor("2026-04-05", [method({ autopay_authorized_at: null })], open, [], [], steady)).toEqual([]);
  });

  it("ignores autopay_day", () => {
    expect(autopayRunsFor("2026-04-05", [method({ autopay_day: 20 })], open, [], [], steady)).toHaveLength(1);
  });

  it("skips members already charged today and members with nothing open", () => {
    expect(autopayRunsFor("2026-04-05", [method()], open, new Set(["m1"]), [], steady)).toEqual([]);
    expect(autopayRunsFor("2026-04-05", [method({ member: "m3" })], open)).toEqual([]);
    expect(autopayRunsFor("2026-04-05", [method()], [charge({ status: "paid", amount_remaining: 0 })])).toEqual([]);
  });

  it("leaves out a charge with a bank payment on its way; nothing else on its way, no run", () => {
    expect(autopayRunsFor("2026-04-05", [method()], open, [], ["c1"], { attempts: [known(30000)] })[0]).toMatchObject({ charges: ["c2"], total: 300 });
    expect(autopayRunsFor("2026-04-05", [method()], open, [], ["c1", "c2"], steady)).toEqual([]);
  });

  it("uses one method per member, preferring the first listed", () => {
    const runs = autopayRunsFor("2026-04-05", [method({ id: "pmA" }), method({ id: "pmB" })], open, [], [], steady);
    expect(runs.map((r) => r.method)).toEqual(["pmA"]);
  });

  describe("scope", () => {
    const rows = [
      charge({ id: "dues", due_date: "2026-04-01", amount_remaining: 300 }),
      charge({ id: "fee", request_type: "late_fee", source: "late_fee", source_id: "dues", due_date: "2026-04-01", amount_remaining: 25 }),
      charge({ id: "assess", request_type: "assessment", due_date: "2026-04-01", amount_remaining: 1000 }),
    ];
    it("dues (the default) is monthly dues and their late fees", () => {
      const runs = autopayRunsFor("2026-04-01", [method()], rows, [], [], { attempts: [known(32500)] });
      expect(runs[0]).toMatchObject({ charges: ["dues", "fee"], total: 325 });
    });
    it("all includes an assessment", () => {
      const runs = autopayRunsFor("2026-04-01", [method({ autopay_scope: "all" })], rows, [], [], { attempts: [known(132500)] });
      expect(runs[0]).toMatchObject({ charges: ["assess", "dues", "fee"], total: 1325 });
    });
  });

  describe("ceiling", () => {
    const rows = [charge({ id: "a", due_date: "2026-04-01", amount_remaining: 300 })];
    it("a run over the ceiling charges nothing", () => {
      expect(autopayRunsFor("2026-04-01", [method({ autopay_ceiling: 250 })], rows, [], [], { attempts: [known(30000)] })).toEqual([]);
    });
    it("at the ceiling it runs", () => {
      expect(autopayRunsFor("2026-04-01", [method({ autopay_ceiling: 300 })], rows, [], [], { attempts: [known(30000)] })).toHaveLength(1);
    });
    it("is a calendar-month total: what autopay already took this month counts", () => {
      const assess = [charge({ id: "b", due_date: "2026-04-20", amount_remaining: 150, request_type: "assessment" })];
      const m = method({ autopay_ceiling: 400, autopay_scope: "all" });
      const april = { attempts: [known(30000), known(30000, { date: "2026-04-01", charges: ["a"] })] };
      expect(autopayRunsFor("2026-04-20", [m], assess, [], [], april)).toEqual([]);
      // A failed attempt took nothing, and last month's run doesn't count: it is not over the ceiling.
      const failedApril = { attempts: [known(30000), known(30000, { date: "2026-04-01", status: "failed", charges: ["a"] })], notices: [] };
      expect(autopayNotices([m], assess, failedApril, "2026-04-20").some((n) => n.kind === "over_ceiling")).toBe(false);
    });
  });

  describe("failure: one retry, three days later, then stop", () => {
    const rows = [charge({ id: "a", due_date: "2026-04-01", amount_remaining: 300 })];
    const failed = known(30000, { date: "2026-04-01", status: "failed", charges: ["a"] });

    it("the day after a failure the charge, due yesterday, is not run again", () => {
      expect(autopayRunsFor("2026-04-02", [method()], rows, [], [], { attempts: [failed] })).toEqual([]);
      expect(autopayRunsFor("2026-04-03", [method()], rows, [], [], { attempts: [failed] })).toEqual([]);
    });
    it("three days after, it retries the failed charges", () => {
      const runs = autopayRunsFor("2026-04-04", [method()], rows, [], [], { attempts: [failed] });
      expect(runs).toEqual([expect.objectContaining({ charges: ["a"], runOn: "2026-04-04", retryOf: "2026-04-01" })]);
    });
    it("after the retry fails it stops: no third run, whatever the day", () => {
      const retry = known(30000, { date: "2026-04-04", retryOf: "2026-04-01", status: "failed", charges: ["a"] });
      expect(autopayRunsFor("2026-04-05", [method()], rows, [], [], { attempts: [failed, retry] })).toEqual([]);
      expect(autopayRunsFor("2026-05-01", [method()], rows, [], [], { attempts: [failed, retry] })).toEqual([]);
    });
    it("a charge posted later still runs on its own due date", () => {
      const more = [...rows, charge({ id: "b", due_date: "2026-05-01", amount_remaining: 300 })];
      const retry = known(30000, { date: "2026-04-04", retryOf: "2026-04-01", status: "failed", charges: ["a"] });
      expect(autopayRunsFor("2026-05-01", [method()], more, [], [], { attempts: [failed, retry] })[0]).toMatchObject({ charges: ["b"] });
    });
    it("a new authorization starts clean", () => {
      const m = method({ autopay_authorized_at: "2026-04-02T00:00:00.000Z" });
      expect(autopayRunsFor("2026-04-02", [m], rows, [], [], { attempts: [failed] })).toEqual([]); // first run of the new authorization: notice first
    });
  });

  it("a charge held by an autopay notice is reported held, so it accrues no late fee", () => {
    const rows = [charge({ id: "a", due_date: "2026-04-01", amount_remaining: 300 })];
    const plan = planAutopay("2026-04-01", [method()], rows, {});
    expect(plan.runs).toEqual([]);
    expect(plan.held).toEqual(["a"]);
    expect(plan.notices).toEqual([expect.objectContaining({ kind: "ten_day", runOn: "2026-04-11" })]);
  });
});

describe("periodLabel", () => {
  it("names a period in words, not by its key", () => {
    expect(periodLabel("2026-12-01", "2026-12-31")).toBe("December 2026");
    expect(periodLabel("2026-10-01", "2026-12-31")).toBe("October–December 2026");
    expect(periodLabel("2026-11-01", "2027-04-30")).toBe("November 2026–April 2027");
  });

  it("titles a monthly late fee by the month it is charged in", () => {
    const fees = lateFeesToApply([charge()], policy({ repeat: "monthly" }), "2026-04-02");
    expect(fees[0]?.title).toBe("Late fee — April 2026");
  });
});

describe("nextDueDate", () => {
  it("is the start date before anything was charged", () => {
    expect(nextDueDate(schedule({ start_date: "2026-09-01", status: "active" }))).toBe("2026-09-01");
  });

  it("is the period after the last one charged, not the start date", () => {
    expect(nextDueDate(schedule({ start_date: "2026-09-01", last_generated_period: "2026-12" }))).toBe("2027-01-01");
  });

  it("steps by the cadence, legacy frequency included", () => {
    expect(nextDueDate(schedule({ cadence: "quarterly", last_generated_period: "2026-04" }))).toBe("2026-07-01");
    expect(nextDueDate(schedule({ cadence: null, frequency: "annually", last_generated_period: "2026-01" }))).toBe("2027-01-01");
  });

  it("is null once the schedule has ended or stopped", () => {
    expect(nextDueDate(schedule({ end_date: "2026-03-31", last_generated_period: "2026-03" }))).toBeNull();
    expect(nextDueDate(schedule({ status: "paused" }))).toBeNull();
    expect(nextDueDate(schedule({ status: "canceled" }))).toBeNull();
  });
});

describe("a unit sold mid-month (spec-payments-desk §17.6)", () => {
  const seller = link({ member: "jane", end_date: "2026-12-14" });
  const buyer = link({ member: "sam", start_date: "2026-12-15" });
  const december = charge({ id: "dec", member: "jane", schedule: "sch1", due_date: "2026-12-01", period_start: "2026-12-01" });

  it("leaves this month's charge the seller's and bills the next to the buyer", () => {
    const before = structuredClone(december);
    const existingKeys = existingScheduleKeys([december], () => false);
    const run = (asOf: string, floor: string) =>
      chargesDueForPeriod(schedule({ last_generated_period: floor }), [seller, buyer], asOf, { existingKeys });
    expect(run("2026-12-15", "2026-12")).toEqual([]);
    const january = run("2027-01-01", "2026-12");
    expect(january.map((c) => [c.member, c.unit, c.period_start, c.amount])).toEqual([["sam", "u1", "2027-01-01", 300]]);
    expect(december).toEqual(before);
  });
});

describe("late fees: the greater of (desk spec §19.2)", () => {
  const due = (id: string, amount: number, over: Partial<ChargeLike> = {}): ChargeLike => ({
    id, member: "m1", unit: "u1", request_type: "monthly_dues", status: "active", amount, amount_remaining: amount, due_date: "2026-12-01", ...over,
  });
  const policy: LateFeePolicy = { enabled: true, amount: 25, kind: "greater_of", percent: 5, repeat: "once", cap: null, grace_days: 15 };
  const AS_OF = "2026-12-20";

  it("$25 vs 5% of $400 is $25; of $1,000 is $50", () => {
    const fees = lateFeesToApply([due("a", 400), due("b", 1000)], policy, AS_OF);
    expect(fees.map((f) => [f.charge, f.amount])).toEqual([["a", 25], ["b", 50]]);
  });

  it("takes the percent of the installment, not of what is left", () => {
    const fees = lateFeesToApply([due("b", 1000, { amount_remaining: 100, status: "partially_paid" })], policy, AS_OF);
    expect(fees[0]!.amount).toBe(50);
  });

  it("honours the cap", () => {
    const fees = lateFeesToApply([due("b", 1000)], { ...policy, cap: 30 }, AS_OF);
    expect(fees[0]!.amount).toBe(30);
  });

  it("never charges a late fee on interest, collection costs or a late fee", () => {
    const fees = lateFeesToApply(
      [due("i", 400, { request_type: "interest" }), due("c", 400, { request_type: "collection_cost" }), due("f", 400, { request_type: "late_fee" })],
      policy,
      AS_OF,
    );
    expect(fees).toEqual([]);
  });

  it("posts nothing for a period the board skipped", () => {
    const skipped = due("a", 400, { metadata: { fee_skips: [{ kind: "late_fee", period: "once", by: "u", at: "2026-12-19" }] } });
    expect(lateFeesToApply([skipped], policy, AS_OF)).toEqual([]);
    const otherKind = due("a", 400, { metadata: { fee_skips: [{ kind: "interest", period: "2026-12" }] } });
    expect(lateFeesToApply([otherKind], policy, AS_OF)).toHaveLength(1);
  });
});
