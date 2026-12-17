/**
 * Pay ahead, the pure rules (docs/spec-payments-owner.md §2.9, package 2.8).
 */
import { describe, it, expect } from "vitest";
import {
  aheadKeysOnTheirWay,
  aheadOffered,
  aheadQuoteCharges,
  aheadSpan,
  aheadWindow,
  payAheadFromMetadata,
  payAheadMetadata,
  planPayAhead,
  type AheadSchedule,
  type PlanPayAheadInput,
} from "#core/shared/billing/pay-ahead";
import { chargesDueForPeriod, existingScheduleKeys, scheduleLinks, type BillableLink } from "#core/shared/billing/engine";
import { chargesOnTheirWay } from "#core/shared/billing/pending-payments";
import { quote } from "#core/shared/billing/quote";
import { DEFAULT_FEE_SETTINGS } from "#core/shared/billing/fee-settings";

const ORG = "org1";
const OPS = "fund-ops";
const RES = "fund-res";

const sched = (over: Partial<AheadSchedule> = {}): AheadSchedule => ({
  id: "s-ops",
  title: "Monthly dues",
  amount: 250,
  frequency: "monthly",
  cadence: "monthly",
  amount_source: "fixed",
  audience: { all: true },
  generate_days_ahead: 14,
  start_date: "2026-01-01",
  end_date: null,
  last_generated_period: "2026-12",
  status: "active",
  fund: OPS,
  ...over,
});
const link = (over: Partial<BillableLink> = {}): BillableLink => ({
  member: "m1",
  unit: "u1",
  start_date: "2025-01-01",
  end_date: null,
  ownership_percentage: null,
  is_primary_unit: true,
  member_type: "owner",
  ...over,
});
const funds = [
  { id: OPS, organization: ORG, kind: "operating", status: "active" },
  { id: RES, organization: ORG, kind: "reserve", status: "active" },
];
const input = (over: Partial<PlanPayAheadInput> = {}): PlanPayAheadInput => ({
  orgId: ORG,
  memberId: "m1",
  today: "2026-12-12",
  months: 12,
  schedules: [sched(), sched({ id: "s-res", title: "Reserve savings", amount: 50, fund: RES })],
  funds,
  links: [link(), link({ member: "m2", unit: "u2" })],
  charges: [],
  ...over,
});

describe("aheadWindow", () => {
  it("starts next month and runs whole months", () => {
    expect(aheadWindow("2026-12-12", 3)).toEqual({ start: "2027-01-01", end: "2027-03-31" });
    expect(aheadWindow("2026-12-31", 12)).toEqual({ start: "2027-01-01", end: "2027-12-31" });
    expect(aheadWindow("2027-01-01", 6)).toEqual({ start: "2027-02-01", end: "2027-07-31" });
    expect(aheadWindow("2027-01-15", 1)).toEqual({ start: "2027-02-01", end: "2027-02-28" });
  });
});

describe("planPayAhead", () => {
  it("twelve months of two schedules: 24 charges by fund, at the worker's amounts and keys", () => {
    const made = planPayAhead(input());
    expect(made).toHaveLength(24);
    expect(made.every((c) => c.memberId === "m1" && c.unitId === "u1")).toBe(true);
    const byFund = new Map<string | null, number>();
    for (const c of made) byFund.set(c.fundId, (byFund.get(c.fundId) ?? 0) + c.cents);
    expect(byFund.get(OPS)).toBe(12 * 25000);
    expect(byFund.get(RES)).toBe(12 * 5000);
    expect(made[0]).toMatchObject({ periodStart: "2027-01-01", periodEnd: "2027-01-31", dueDate: "2027-01-01", title: "Monthly dues — January 2027", key: "s-ops:u1:2027-01" });
    expect(made.at(-1)!.periodStart).toBe("2027-12-01");
    // The worker's own drafts for the same periods carry the same keys and amounts.
    const worker = chargesDueForPeriod({ ...sched(), generate_days_ahead: 400 }, scheduleLinks(sched(), input().links), "2026-12-12").filter((d) => d.member === "m1");
    for (const c of made.filter((m) => m.scheduleId === "s-ops")) {
      const d = worker.find((w) => w.key === c.key)!;
      expect(Math.round(d.amount * 100)).toBe(c.cents);
    }
  });

  it("3 and 6 months", () => {
    expect(planPayAhead(input({ months: 3 }))).toHaveLength(6);
    expect(planPayAhead(input({ months: 6 }))).toHaveLength(12);
    expect(planPayAhead(input({ months: 5 }))).toEqual([]);
  });

  it("never past a schedule's end date", () => {
    const made = planPayAhead(input({ schedules: [sched({ end_date: "2027-03-31" })] }));
    expect(made.map((c) => c.periodStart)).toEqual(["2027-01-01", "2027-02-01", "2027-03-01"]);
  });

  it("a posted month (any member) and a month clearing are left out", () => {
    const made = planPayAhead(
      input({
        schedules: [sched()],
        months: 3,
        charges: [{ source: "schedule", source_id: "s-ops", unit: "u1", period_start: "2027-01-01", member: "m-old", status: "active" }],
        onTheirWayKeys: new Set(["s-ops:u1:2027-02:m1"]),
      }),
    );
    expect(made.map((c) => c.periodStart)).toEqual(["2027-03-01"]);
  });

  it("a canceled charge does not count as made", () => {
    const made = planPayAhead(input({ schedules: [sched()], months: 3, charges: [{ source: "schedule", source_id: "s-ops", unit: "u1", period_start: "2027-01-01", member: "m1", status: "canceled" }] }));
    expect(made).toHaveLength(3);
  });

  it("a paused schedule, a closed fund and another community's fund make none; recurring dues only", () => {
    expect(planPayAhead(input({ schedules: [sched({ status: "paused" })] }))).toEqual([]);
    expect(planPayAhead(input({ schedules: [sched()], funds: [{ id: OPS, organization: ORG, kind: "operating", status: "closed" }] }))).toEqual([]);
    expect(planPayAhead(input({ schedules: [sched({ fund: "elsewhere" })] }))).toEqual([]);
    expect(planPayAhead(input({ schedules: [] }))).toEqual([]);
  });

  it("an ownership split pays the member's share, keyed by member", () => {
    const made = planPayAhead(
      input({
        schedules: [sched({ amount_source: "ownership_pct", amount: 300 })],
        links: [link({ ownership_percentage: 50 }), link({ member: "m2", ownership_percentage: 50, is_primary_unit: false })],
        months: 3,
      }),
    );
    expect(made).toHaveLength(3);
    expect(made[0]).toMatchObject({ cents: 15000, key: "s-ops:u1:2027-01:m1" });
  });

  it("a tenant or another unit's owner is never billed through the member", () => {
    expect(planPayAhead(input({ memberId: "m9" }))).toEqual([]);
  });

  it("offers only the choices that make a month", () => {
    expect(aheadOffered(input())).toEqual([3, 6, 12]);
    const { months: _m, ...rest } = input({ schedules: [] });
    expect(aheadOffered(rest)).toEqual([]);
  });
});

describe("the next worker run makes none of them again", () => {
  it("chargesDueForPeriod over the posted months emits nothing for them, through the year", () => {
    const made = planPayAhead(input());
    // As the webhook posts them (core/server/utils/pay-ahead.ts).
    const rows = made.map((c) => ({ source: "schedule", source_id: c.scheduleId, unit: c.unitId, member: c.memberId, period_start: c.periodStart, status: "paid" }));
    for (const s of input().schedules) {
      const keys = existingScheduleKeys(rows, () => false);
      for (const asOf of ["2026-12-20", "2027-03-20", "2027-12-20"]) {
        const drafts = chargesDueForPeriod({ ...s, amount: Number(s.amount) }, scheduleLinks(s, input().links), asOf, { existingKeys: keys });
        expect(drafts.filter((d) => d.member === "m1" && d.period_start >= "2027-01-01" && d.period_start <= "2027-12-31")).toEqual([]);
        // Another unit's owner is still billed as usual.
        expect(drafts.some((d) => d.member === "m2")).toBe(true);
      }
    }
  });
});

describe("metadata", () => {
  it("round-trips 48 months over several chunks under Stripe's 500-character cap", () => {
    const made = planPayAhead(
      input({
        links: [link(), link({ unit: "u3", is_primary_unit: false })],
      }),
    );
    expect(made).toHaveLength(48);
    const md = payAheadMetadata(12, made);
    for (const v of Object.values(md)) expect(v.length).toBeLessThanOrEqual(500);
    expect(Object.keys(md).filter((k) => k.startsWith("ahead_p")).length).toBeGreaterThan(1);
    const back = payAheadFromMetadata(md)!;
    expect(back.months).toBe(12);
    expect(back.cents).toBe(made.reduce((s, c) => s + c.cents, 0));
    expect(Number(md.ahead_cents)).toBe(back.cents);
    expect(back.entries).toEqual(made.map((c) => ({ scheduleId: c.scheduleId, unitId: c.unitId, periodStart: c.periodStart, periodEnd: c.periodEnd, cents: c.cents })));
    expect(payAheadFromMetadata({ charge_ids: "x" })).toBeNull();
    expect(payAheadMetadata(3, [])).toEqual({});
  });

  it("a pending pay-ahead puts its posted months on their way", () => {
    const made = planPayAhead(input({ months: 3, schedules: [sched()] }));
    const tx = { status: "pending", metadata: { member_id: "m1", ...payAheadMetadata(3, made) } };
    expect([...aheadKeysOnTheirWay([tx])]).toEqual(["s-ops:u1:2027-01:m1", "s-ops:u1:2027-02:m1", "s-ops:u1:2027-03:m1"]);
    const workerMade = { id: "jan", source: "schedule", source_id: "s-ops", unit: "u1", member: "m1", period_start: "2027-01-01" };
    const other = { id: "apr", source: "schedule", source_id: "s-ops", unit: "u1", member: "m1", period_start: "2027-04-01" };
    expect([...chargesOnTheirWay([tx], [workerMade, other])]).toEqual(["jan"]);
    expect([...chargesOnTheirWay([{ ...tx, status: "succeeded" }], [workerMade])]).toEqual([]);
  });

  it("says the months", () => {
    const made = planPayAhead(input({ months: 3 }));
    expect(aheadSpan(made)).toBe("January–March 2027");
    expect(aheadSpan(planPayAhead(input({ today: "2027-06-01", schedules: [sched({ last_generated_period: "2027-06" })] })))).toBe("July 2027–June 2028");
  });
});

describe("the quote: one fee on the whole payment", () => {
  it("a 12-month bank payment of two funds carries one fee (Stripe's cost, at its $5.00 cap)", () => {
    const made = planPayAhead(input());
    const virtual = aheadQuoteCharges(made);
    const q = quote({
      charges: virtual,
      chargeIds: virtual.map((c) => c.id),
      heldCreditCents: 0,
      method: "us_bank_account",
      fee: DEFAULT_FEE_SETTINGS,
      order: "due_date_then_type",
      operatingFundId: OPS,
    });
    expect(q.subtotalCents).toBe(12 * 30000);
    expect(q.feeCents).toBe(500);
    expect(q.totalCents).toBe(12 * 30000 + 500);
    expect(q.lines).toHaveLength(24);
    expect(q.lines.filter((l) => l.fundId === RES).reduce((s, l) => s + l.cents, 0)).toBe(12 * 5000);
  });
});
