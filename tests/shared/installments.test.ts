/**
 * PB.9a: a quarter's or a year's amount billed as monthly installments that
 * add up exactly, the extra cents in the cycle's last month (1033 Lenox:
 * $1,600.00 a quarter → $533.33, $533.33, $533.34). Past rates (the worksheet)
 * and live dues (the worker, the wizard's preview), fund lines per
 * installment, a mid-year switch, and a late fee on one installment.
 */
import { describe, expect, it } from "vitest";
import { installmentSlices, installmentsOf } from "#core/shared/billing/split";
import { monthsBetween, owedTable, rateRefusal, type PastRate } from "#core/shared/bank/past-rates";
import { chargeKey, lateFeesToApply, nextDueDate, periodsFor, type ChargeLike, type ChargeDraft } from "#core/shared/billing/engine";
import { billableLinksOf, planDuesRun, previewAsOf, scheduleDrafts, unitFactsOf } from "#core/shared/billing/dues-plan";
import { groupInputOf, installmentWords, previewFacts, previewRows, type DuesPreview } from "#core/shared/billing/dues-form";
import { scheduleRows, type GroupInput } from "#core/shared/billing/schedule-group";
import type { UnitFacts } from "#core/shared/billing/engine";

const sum = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0);

describe("installmentsOf", () => {
  it.each([
    [160_000, 3, [53_333, 53_333, 53_334]],
    [120_000, 3, [40_000, 40_000, 40_000]],
    [160_000, 12, [...Array(11).fill(13_333), 13_337]],
    [120_000, 12, Array(12).fill(10_000)],
  ])("%i cents in %i → exact", (total, n, want) => {
    expect(installmentsOf(total, n)).toEqual(want);
    expect(sum(installmentsOf(total, n))).toBe(total);
  });

  it("splits each installment across funds so every fund adds up to its period share", () => {
    const period = [128_000, 32_000];
    const slices = [0, 1, 2].map((k) => installmentSlices(period, 3, k));
    expect(slices.map(sum)).toEqual([53_333, 53_333, 53_334]);
    expect([0, 1].map((f) => sum(slices.map((s) => s[f]!)))).toEqual(period);
    for (const s of slices) for (const c of s) expect(c).toBeGreaterThanOrEqual(0);
  });
});

// ── Past rates ──────────────────────────────────────────────────────────────

const homes: UnitFacts[] = [
  { unitId: "u1", label: "1", duesRateCents: null, weight: 50 },
  { unitId: "u2", label: "2", duesRateCents: null, weight: 50 },
];
const rate = (over: Partial<PastRate>): PastRate => ({
  id: "r1",
  fromMonth: "2026-01",
  scope: "all",
  unitIds: [],
  method: "equal",
  amountCents: 160_000,
  unitAmounts: null,
  frequency: "quarterly_monthly",
  dueDate: null,
  title: "Dues",
  fundLines: [],
  stream: "dues",
  basis: "record",
  ...over,
});
const YEAR = monthsBetween("2026-01", "2026-12");
const owed = (rates: PastRate[], unit = "u1") => owedTable(rates, homes, YEAR, {}).get(unit)!;
const monthCents = (rates: PastRate[]) => owed(rates).map((m) => sum(m.lines.map((l) => l.cents)));

describe("past rates billed in installments", () => {
  it.each([
    ["quarterly_monthly", 160_000, [53_333, 53_333, 53_334]],
    ["quarterly_monthly", 120_000, [40_000, 40_000, 40_000]],
  ] as const)("%s of %i bills every month, each quarter exact", (frequency, amountCents, pattern) => {
    const months = monthCents([rate({ frequency, amountCents })]);
    expect(months).toEqual([...pattern, ...pattern, ...pattern, ...pattern]);
    expect(sum(months)).toBe(amountCents * 4);
  });

  it.each([
    [160_000, [...Array(11).fill(13_333), 13_337]],
    [120_000, Array(12).fill(10_000)],
  ])("yearly_monthly of %i bills twelve installments that make the year", (amountCents, want) => {
    expect(monthCents([rate({ frequency: "yearly_monthly", amountCents })])).toEqual(want);
  });

  it("names the installment in the owed line", () => {
    expect(owed([rate({})]).slice(0, 3).map((m) => m.lines[0]!.title)).toEqual(["Dues (1 of 3)", "Dues (2 of 3)", "Dues (3 of 3)"]);
  });

  it.each([
    ["cents", [{ fundId: "op", cents: 128_000 }, { fundId: "res", cents: 32_000 }]],
    ["basis points", [{ fundId: "op", bps: 8_000 }, { fundId: "res", bps: 2_000 }]],
  ])("fund lines (%s) per installment add up per fund per quarter", (_kind, fundLines) => {
    const months = owed([rate({ fundLines })]);
    for (let q = 0; q < 4; q++) {
      const quarter = months.slice(q * 3, q * 3 + 3);
      expect(quarter.map((m) => sum(m.lines.map((l) => l.cents)))).toEqual([53_333, 53_333, 53_334]);
      const byFund = (f: string) => sum(quarter.flatMap((m) => m.lines.filter((l) => l.fundId === f).map((l) => l.cents)));
      expect([byFund("op"), byFund("res")]).toEqual([128_000, 32_000]);
    }
  });

  it("a switch from quarterly to installments at a quarter bills each month once", () => {
    const rates = [rate({ id: "q", frequency: "quarterly" }), rate({ id: "m", fromMonth: "2026-07" })];
    const months = owed(rates);
    expect(months.map((m) => m.lines.length)).toEqual([1, 0, 0, 1, 0, 0, 1, 1, 1, 1, 1, 1]);
    expect(monthCents(rates)).toEqual([160_000, 0, 0, 160_000, 0, 0, 53_333, 53_333, 53_334, 53_333, 53_333, 53_334]);
    expect(sum(monthCents(rates))).toBe(640_000);
  });

  it("a switch mid-quarter starts the installments once the quarter billed in April is over", () => {
    const rates = [rate({ id: "q", frequency: "quarterly" }), rate({ id: "m", fromMonth: "2026-05" })];
    const months = monthCents(rates);
    // April's $1,600 covers April–June: May and June are not billed again.
    expect(months.slice(3, 6)).toEqual([160_000, 0, 0]);
    for (const m of owed(rates)) expect(m.lines.length).toBeLessThanOrEqual(1);
    expect(months.slice(6).every((c) => c > 0)).toBe(true);
  });

  it("an installment rate saves like any other", () => {
    const ctx = { units: new Set(["u1", "u2"]), funds: new Set(["op", "res"]) };
    expect(rateRefusal(rate({}), ctx)).toBeNull();
    expect(rateRefusal(rate({ frequency: "yearly_monthly", fundLines: [{ fundId: "op", cents: 160_000 }] }), ctx)).toBeNull();
  });
});

// ── Live dues ───────────────────────────────────────────────────────────────

const ORG = "org";
const funds = [
  { id: "op", organization: ORG, name: "Operating", kind: "operating", status: "active" },
  { id: "res", organization: ORG, name: "Reserve savings", kind: "reserve", status: "active" },
];
const units = unitFactsOf([{ id: "u1", unit_number: "1033", voting_weight: "100", dues_rate: null }]);
const links = billableLinksOf([{ member_id: "peter", unit_id: "u1", member_type: "owner", status: "published" }], new Set(["peter"]));

const group = (over: Partial<GroupInput> = {}): GroupInput => ({
  title: "Quarterly dues",
  who: { all: true },
  split_method: "equal",
  co_owner_split: "primary",
  cadence: "quarterly",
  bill_monthly: true,
  start_date: "2027-04-01",
  generate_days_ahead: 14,
  funds: [{ fundId: "op", amount: 1600 }],
  ...over,
});
const rowsOf = (g: GroupInput) => scheduleRows(g, { orgId: ORG, userId: "me", groupId: "g1" }).map((r, i) => ({ ...r, id: `s${i}` })) as any[];

/**
 * The worker, run each day of a span: per schedule, `scheduleDrafts` with the
 * keys made so far, then `last_generated_period` moved to the newest period,
 * as `generate` does.
 */
function workerYear(rows: any[], from: string, days: number): Array<ChargeDraft & { fund: string | null }> {
  const made: Array<ChargeDraft & { fund: string | null }> = [];
  const keys = new Set<string>();
  const start = Date.parse(`${from}T00:00:00Z`);
  for (let d = 0; d < days; d++) {
    const asOf = new Date(start + d * 86_400_000).toISOString().slice(0, 10);
    for (const s of rows) {
      const run = scheduleDrafts({ orgId: ORG, schedule: s, schedules: rows, funds, units, links, asOf, existingKeys: keys });
      if (!run.ok) continue;
      for (const draft of run.drafts) {
        keys.add(draft.key);
        made.push({ ...draft, fund: run.fund });
        if (draft.period > (s.last_generated_period ?? "")) s.last_generated_period = draft.period;
      }
    }
  }
  return made;
}

describe("live dues billed in installments", () => {
  it("writes bill_monthly only when asked, on a cadence longer than a month", () => {
    expect(rowsOf(group())[0]).toMatchObject({ cadence: "quarterly", bill_monthly: true });
    expect(rowsOf(group({ bill_monthly: false }))[0]).not.toHaveProperty("bill_monthly");
    expect(rowsOf(group({ cadence: "monthly" }))[0]).not.toHaveProperty("bill_monthly");
    const answers = { title: "Q", who: { all: true } as const, method: "equal" as const, coOwner: "primary" as const, start: "2027-04-01", end: null, daysAhead: 14, lines: [{ fundId: "op", value: "1600" }] };
    expect(groupInputOf({ ...answers, cadence: "quarterly", billMonthly: true }).bill_monthly).toBe(true);
    expect(groupInputOf({ ...answers, cadence: "monthly", billMonthly: true })).not.toHaveProperty("bill_monthly");
  });

  it("the worker posts $533.33, $533.33, $533.34 each quarter, every month once", () => {
    const made = workerYear(rowsOf(group()), "2027-03-01", 366);
    const amounts = made.filter((c) => c.due_date < "2028-04-01").map((c) => [c.due_date, Math.round(c.amount * 100)]);
    expect(amounts).toEqual(
      ["04", "05", "06", "07", "08", "09", "10", "11", "12"].map((m, i) => [`2027-${m}-01`, [53_333, 53_333, 53_334][i % 3]]).concat([
        ["2028-01-01", 53_333],
        ["2028-02-01", 53_333],
        ["2028-03-01", 53_334],
      ]),
    );
    expect(new Set(made.map((c) => c.key)).size).toBe(made.length);
    expect(made[0]).toMatchObject({
      title: "Quarterly dues — April 2027 (1 of 3 for April–June 2027)",
      period_start: "2027-04-01",
      period_end: "2027-04-30",
      installment: { n: 1, of: 3, periodStart: "2027-04-01", periodEnd: "2027-06-30" },
    });
    expect(made[2]!.title).toBe("Quarterly dues — June 2027 (3 of 3 for April–June 2027)");
  });

  it("a year's amount: twelve installments that make the year; an even amount stays even", () => {
    const yearly = workerYear(rowsOf(group({ cadence: "annual" })), "2027-03-01", 366).filter((c) => c.due_date < "2028-04-01");
    expect(yearly.map((c) => Math.round(c.amount * 100))).toEqual([...Array(11).fill(13_333), 13_337]);
    const even = workerYear(rowsOf(group({ funds: [{ fundId: "op", amount: 1200 }] })), "2027-03-01", 120).filter((c) => c.due_date < "2027-07-01");
    expect(even.map((c) => Math.round(c.amount * 100))).toEqual([40_000, 40_000, 40_000]);
  });

  it("two funds: each month's bills add up to the installment, each fund to its quarter", () => {
    const rows = rowsOf(group({ funds: [{ fundId: "op", amount: 1280 }, { fundId: "res", amount: 320 }] }));
    const made = workerYear(rows, "2027-03-01", 120).filter((c) => c.due_date < "2027-07-01");
    const months = ["2027-04-01", "2027-05-01", "2027-06-01"];
    expect(months.map((d) => sum(made.filter((c) => c.due_date === d).map((c) => Math.round(c.amount * 100))))).toEqual([53_333, 53_333, 53_334]);
    const fund = (f: string) => sum(made.filter((c) => c.fund === f).map((c) => Math.round(c.amount * 100)));
    expect([fund("op"), fund("res")]).toEqual([128_000, 32_000]);
  });

  it("unit rate: the home's quarter (3 × its monthly rate), each fund adding up to its share", () => {
    const rated = unitFactsOf([{ id: "u1", unit_number: "1033", voting_weight: "100", dues_rate: "533.33" }]);
    const rows = rowsOf(group({ split_method: "unit_rate", funds: [{ fundId: "op", bps: 8000 }, { fundId: "res", bps: 2000 }] }));
    const plan = planDuesRun(ORG, rows, rated, links, funds, previewAsOf("2027-04-01", 3, 14, "2027-03-18"));
    expect(plan.periods.map((p) => p.totalCents)).toEqual([53_333, 53_333, 53_333]);
    const fund = (f: string) => sum(plan.periods.flatMap((p) => p.byFund.filter((x) => x.fundId === f).map((x) => x.cents)));
    // 159,999 by 80/20: 127,999 and 32,000, as a quarterly bill would split it.
    expect([fund("op"), fund("res")]).toEqual([127_999, 32_000]);
  });

  it("the next due date and the periods follow the months", () => {
    const s = { ...rowsOf(group())[0], last_generated_period: "2027-04" };
    expect(nextDueDate(s)).toBe("2027-05-01");
    expect(periodsFor({ ...s, last_generated_period: null }, "2027-05-20").map((p) => p.key)).toEqual(["2027-04", "2027-05", "2027-06"]);
  });

  it("the preview shows the whole first quarter: $533.33, $533.33, $533.34", () => {
    const rows = rowsOf(group());
    const asOf = previewAsOf("2027-04-01", 3, 14, "2027-03-18");
    expect(asOf).toBe("2027-05-18");
    const plan = planDuesRun(ORG, rows, units, links, funds, asOf);
    const preview: DuesPreview = {
      postsOn: "2027-03-18",
      firstDue: "2027-04-01",
      plan,
      credit: { applied: {}, waiting: {} },
      units: { u1: "1033" },
      members: { peter: "Peter" },
      funds: { op: "Operating", res: "Reserve savings" },
    };
    const rows2 = previewRows(preview);
    expect(rows2.map((r) => [r.due, r.cents, r.part])).toEqual([
      ["2027-04-01", 53_333, "1 of 3 for April–June 2027"],
      ["2027-05-01", 53_333, "2 of 3 for April–June 2027"],
      ["2027-06-01", 53_334, "3 of 3 for April–June 2027"],
    ]);
    expect(previewFacts(preview, "quarterly")).toBe("1 home · $1,600.00 a quarter, billed monthly · Operating $1,600.00");
    expect(installmentWords(160_000, "quarterly")).toBe("$533.33 a month; $533.34 in the last month of each quarter");
    expect(installmentWords(120_000, "quarterly")).toBe("$400.00 a month");
    expect(installmentWords(120_000, "monthly")).toBe("");
  });

  it("a late fee treats each installment as its own charge", () => {
    const charge = (id: string, due: string, amount: number, status: ChargeLike["status"], remaining = amount): ChargeLike => ({
      id,
      member: "peter",
      unit: "u1",
      request_type: "monthly_dues",
      status,
      amount,
      amount_remaining: remaining,
      due_date: due,
      source: "schedule",
      source_id: "s0",
    });
    const charges = [charge("apr", "2027-04-01", 533.33, "paid", 0), charge("may", "2027-05-01", 533.33, "active"), charge("jun", "2027-06-01", 533.34, "active")];
    const fees = lateFeesToApply(charges, { enabled: true, kind: "greater_of", amount: 25, percent: 5, repeat: "once", grace_days: 15 }, "2027-05-20");
    expect(fees.map((f) => [f.charge, f.amount])).toEqual([["may", 26.67]]);
    expect(chargeKey("s0", "u1", "2027-05")).toBe("s0:u1:2027-05");
  });
});
