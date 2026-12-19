/**
 * Balances on your first day (package 5.2, docs/spec-payments-onboarding.md
 * §3): the list is read, each line is netted per home per fund against what
 * any source already brought forward (§3.3's cases to the cent), the owner on
 * the start date owes it, funds are named or refused, and books rule 24
 * catches a debt brought forward twice.
 */
import { describe, expect, it } from "vitest";
import {
  alreadyBroughtForward, balancePlanKey, entriesFromImport, netBroughtForward, planBalances, readBalanceGrid, type BalanceEntry, openingBatchLines, reasonNote,
} from "#core/shared/money/opening-balances";
import { paidAheadHomes } from "#core/shared/money/paid-ahead";
import { broughtForwardProposals } from "#core/shared/bank/into-books";
import { openingBalancesRule } from "#core/shared/money/opening-balances-rule";
import type { AdjustmentRecord } from "#core/shared/money/opening";

const START = "2027-01-01";
const OP = "fund-op";
const ROOF = "fund-roof";
const OLD = "fund-old";
const FUNDS = [
  { id: OP, name: "Operating", kind: "operating", status: "active" },
  { id: ROOF, name: "Roof assessment", kind: "special_assessment", status: "active" },
  { id: OLD, name: "Pool 2019", kind: "special_assessment", status: "closed" },
];
const UNITS = [101, 204, 305, 307, 410].map((n) => ({ id: `u${n}`, unit_number: String(n) }));
const LINKS = [
  { member_id: "m101", unit_id: "u101", member_type: "owner", start_date: "2015-04-01" },
  { member_id: "m204", unit_id: "u204", member_type: "owner" },
  { member_id: "m307", unit_id: "u307", member_type: "owner" },
  // 410 was sold in March 2027: the seller owned it on the start date, the buyer did not.
  { member_id: "seller", unit_id: "u410", member_type: "owner", start_date: "2010-01-01", end_date: "2027-03-14" },
  { member_id: "buyer", unit_id: "u410", member_type: "owner", start_date: "2027-03-15", is_primary_unit: true },
  // 305's only owner bought in February.
  { member_id: "late", unit_id: "u305", member_type: "owner", start_date: "2027-02-01" },
];
const NAMES = new Map([["m101", "Ana Ruiz"], ["m204", "Kim Park"], ["m307", "Lee Chen"], ["seller", "Sol Seller"], ["buyer", "Bea Buyer"], ["late", "Lou Late"]]);
const HOMES = paidAheadHomes(LINKS, UNITS, NAMES, START);

let n = 0;
const adj = (o: Partial<AdjustmentRecord>): AdjustmentRecord => ({
  id: `a${++n}`, kind: "owner", fundId: null, amountCents: 0, feesCents: 0, memberId: null, unitId: null, year: 2026, reason: "", documentId: "doc",
  status: "posted", approvalId: "ap", requestedBy: null, postedAt: "2027-01-02T15:00:00Z", postedRows: null, clientKey: null, dateCreated: "2027-01-02T14:00:00Z", pastYearId: null, ...o,
});
const entry = (o: Partial<BalanceEntry>): BalanceEntry => ({ line: 1, home: "101", fund: null, owedCents: 0, feesCents: 0, note: null, source: "grid", ...o });
const plan = (entries: BalanceEntry[], adjustments: AdjustmentRecord[] = [], openCharges: Array<{ unitId: string; fundId: string | null; cents: number }> = []) =>
  planBalances(entries, { homes: HOMES, funds: FUNDS, adjustments, startDate: START, openCharges, units: UNITS.map((u) => ({ unitId: u.id, unitNumber: u.unit_number })) });

describe("readBalanceGrid", () => {
  it("reads tabs and commas, money with thousands, brackets and minus signs; skips a header", () => {
    const tabs = readBalanceGrid("Home\tFund\tOwed\tFees\tNote\n101\tRoof assessment\t$1,073.34\t\tsecond half\n204\t\t533.33\t60\n", FUNDS);
    expect(tabs).toEqual([
      expect.objectContaining({ line: 2, home: "101", fund: "Roof assessment", owedCents: 107334, feesCents: 0, note: "second half" }),
      expect.objectContaining({ line: 3, home: "204", fund: null, owedCents: 53333, feesCents: 6000 }),
    ]);
    const commas = readBalanceGrid("101, $1,066.66, 25.00, missed Q4\n307, (400.00)\n410, -400\n412, −12.50\nUnit 9, roof assessment, 1,073.34", FUNDS);
    expect(commas.map((e) => [e.home, e.fund, e.owedCents, e.feesCents, e.note])).toEqual([
      ["101", null, 106666, 2500, "missed Q4"],
      ["307", null, -40000, 0, null],
      ["410", null, -40000, 0, null],
      ["412", null, -1250, 0, null],
      ["Unit 9", "Roof assessment", 107334, 0, null],
    ]);
  });

  it("marks an unreadable line", () => {
    const [a, b] = readBalanceGrid("101, Operating, lots\n, 12.00", FUNDS);
    expect(a!.unreadable).toMatch(/not an amount/);
    expect(b!.unreadable).toBe("Name the home.");
  });
});

describe("netBroughtForward (§3.3), to the cent", () => {
  it("equal, larger, smaller, fees apart", () => {
    expect(netBroughtForward({ cents: 53333 }, { cents: 53333 })).toMatchObject({ cents: 0, state: "already" });
    expect(netBroughtForward({ cents: 106666 }, { cents: 53333 })).toMatchObject({ cents: 53333, state: "ask" });
    expect(netBroughtForward({ cents: 40000 }, { cents: 53333 })).toMatchObject({ cents: 0, state: "smaller" });
    expect(netBroughtForward({ cents: 53333, feesCents: 8500 }, { cents: 53333, feesCents: 2500 })).toMatchObject({ cents: 0, feesCents: 6000, state: "ask" });
    expect(netBroughtForward({ cents: 0 }, { cents: 0 })).toMatchObject({ state: "nothing" });
  });

  it("counts every source, waiting or posted, per fund; withdrawn and credits do not count", () => {
    const list = [
      adj({ unitId: "u101", amountCents: 53333, pastYearId: "py" }),
      adj({ unitId: "u101", amountCents: 10000, status: "proposed" }),
      adj({ unitId: "u101", amountCents: 99999, status: "withdrawn" }),
      adj({ unitId: "u101", amountCents: -5000 }),
      adj({ unitId: "u101", amountCents: 107334, fundId: ROOF }),
      adj({ unitId: "u101", amountCents: 2000, fundId: OP }),
    ];
    expect(alreadyBroughtForward(list, { unitId: "u101", fundId: null, operatingFundId: OP })).toMatchObject({ cents: 65333, waiting: true });
    expect(alreadyBroughtForward(list, { unitId: "u101", fundId: ROOF, operatingFundId: OP }).cents).toBe(107334);
    expect(alreadyBroughtForward(list, { unitId: "u101", fundId: "any", operatingFundId: OP }).cents).toBe(172667);
  });
});

describe("planBalances", () => {
  it("entered equals already: listed, not asked again", () => {
    const p = plan([entry({ home: "204", owedCents: 53333 })], [adj({ unitId: "u204", amountCents: 53333, pastYearId: "py" })]);
    expect(p.broughtForward).toEqual([]);
    expect(p.listed).toEqual([{ line: 1, home: "Unit 204", words: "Already on the account: $533.33 Operating (from Past Years, posted Jan 2, 2027)." }]);
  });

  it("entered larger: the difference is asked, and the line says so", () => {
    const p = plan([entry({ owedCents: 106666 })], [adj({ unitId: "u101", amountCents: 53333, pastYearId: "py" })]);
    expect(p.broughtForward).toEqual([
      expect.objectContaining({ unitId: "u101", memberId: "m101", owner: "Ana Ruiz", fundId: null, fundName: "Operating", cents: 53333, enteredCents: 106666, already: 53333, words: "$1,066.66 owed; $533.33 already brought forward from Past Years; asking for $533.33" }),
    ]);
    expect(p.totals).toMatchObject({ broughtForwardCents: 53333, homes: 1 });
  });

  it("entered smaller: nothing asked, listed for a person", () => {
    const p = plan([entry({ owedCents: 40000 })], [adj({ unitId: "u101", amountCents: 53333 })]);
    expect(p.broughtForward).toEqual([]);
    expect(p.listed[0]!.words).toBe("The list says $400.00; $533.33 is already on the account. A balance is never taken back here: answer it with a credit.");
  });

  it("carries the list's own note on the line and the credit, as typed", () => {
    const p = plan([entry({ owedCents: 12550, note: "Missed Q4 dues" }), entry({ line: 2, home: "307", owedCents: -4000, note: "Paid January early" })], []);
    expect(p.broughtForward[0]).toMatchObject({ note: "Missed Q4 dues", words: null });
    expect(p.credits[0]).toMatchObject({ note: "Paid January early" });
  });

  it("fees are netted on their own", () => {
    const p = plan([entry({ owedCents: 53333, feesCents: 8500 })], [adj({ unitId: "u101", amountCents: 53333, feesCents: 2500 })]);
    expect(p.broughtForward).toEqual([expect.objectContaining({ cents: 0, feesCents: 6000, alreadyFees: 2500 })]);
    expect(p.totals).toMatchObject({ broughtForwardCents: 0, feesCents: 6000 });
  });

  it("a credit is a paid-ahead line, netted against credits already there; a credit with a fund is refused", () => {
    const p = plan(
      [entry({ home: "307", owedCents: -40000 }), entry({ line: 2, home: "204", owedCents: -10000, fund: "Roof assessment" }), entry({ line: 3, home: "101", owedCents: -30000 })],
      [adj({ unitId: "u101", amountCents: -10000, status: "proposed" })],
    );
    expect(p.credits.map((c) => [c.unitNumber, c.cents, c.already])).toEqual([["307", 40000, 0], ["101", 20000, 10000]]);
    expect(p.problems).toEqual([{ line: 2, words: "Unit 204: a credit is held in Operating. Put the $100.00 on an Operating line." }]);
    expect(p.totals.creditCents).toBe(60000);
  });

  it("a Past Years home is netted on its total across funds (Decided, Peter 2026-12-14)", () => {
    // Past Years put Unit 101's whole $1,000.00 in Operating; the file splits it $600 Operating + $400 Roof.
    const py = adj({ unitId: "u101", memberId: "m101", amountCents: 100000, pastYearId: "py" });
    const split = [entry({ line: 1, owedCents: 60000 }), entry({ line: 2, fund: "Roof assessment", owedCents: 40000 })];
    const same = plan(split, [py]);
    expect(same.broughtForward).toEqual([]);
    expect(same.totals.broughtForwardCents).toBe(0);
    expect(same.listed).toEqual([
      { line: 1, home: "Unit 101", words: "Already on the account: $600.00 Operating (from Past Years, posted Jan 2, 2027)." },
      { line: 2, home: "Unit 101", words: "Already on the account: $400.00 (from Past Years, posted Jan 2, 2027). The $400.00 from Past Years is held in Operating: move it to Roof assessment with a transfer." },
    ]);
    // The file says more in all: only the difference is asked, in the fund the pool ran out in.
    const more = plan([entry({ line: 1, owedCents: 60000 }), entry({ line: 2, fund: "Roof assessment", owedCents: 60000 })], [py]);
    expect(more.broughtForward).toEqual([
      expect.objectContaining({ line: 2, fundId: ROOF, cents: 20000, enteredCents: 60000, already: 40000, homeEnteredCents: 120000, words: "$600.00 owed; $400.00 already brought forward from Past Years; asking for $200.00. The $400.00 from Past Years is held in Operating: move it to Roof assessment with a transfer." }),
    ]);
    expect(more.totals.broughtForwardCents).toBe(20000);
    // The file says less in all: nothing asked, the home listed once for a person.
    const less = plan([entry({ line: 1, owedCents: 50000 }), entry({ line: 2, fund: "Roof assessment", owedCents: 30000 })], [py]);
    expect(less.broughtForward).toEqual([]);
    expect(less.listed.at(-1)).toEqual({ line: 2, home: "Unit 101", words: "The list adds up to $800.00; $1,000.00 is already on the account. A balance is never taken back here: answer it with a credit." });
    // Past Years already split it by fund: each line uses its own fund first, and nothing is to move.
    const pySplit = [adj({ unitId: "u101", memberId: "m101", amountCents: 60000, pastYearId: "py" }), adj({ unitId: "u101", memberId: "m101", amountCents: 40000, fundId: ROOF, pastYearId: "py" })];
    const splitPlan = plan([entry({ line: 1, fund: "Roof assessment", owedCents: 40000 }), entry({ line: 2, owedCents: 60000 })], pySplit);
    expect(splitPlan.broughtForward).toEqual([]);
    expect(splitPlan.listed.map((l) => l.words)).toEqual([
      "Already on the account: $400.00 Roof assessment (from Past Years, posted Jan 2, 2027).",
      "Already on the account: $600.00 Operating (from Past Years, posted Jan 2, 2027).",
    ]);
    // Without a Past Years line the rule stays per fund.
    const single = adj({ unitId: "u101", memberId: "m101", amountCents: 100000 });
    expect(plan(split, [single]).broughtForward).toEqual([expect.objectContaining({ fundId: ROOF, cents: 40000, already: 0 })]);
  });

  it("a home brought forward in Past Years and then in an import is asked once", () => {
    const pb7 = adj({ unitId: "u204", memberId: "m204", amountCents: 53333, pastYearId: "py" });
    const imported = entriesFromImport([{ line: 4, unitNumber: "204", fundId: null, fundName: "Operating", cents: 53333, feesCents: 0 }]);
    expect(plan(imported, [pb7]).broughtForward).toEqual([]);
    // And the other way round: the import's line posted first, PB.7's grid nets it.
    const fromImport = adj({ unitId: "u204", memberId: "m204", amountCents: 53333, clientKey: "bal:k:bf:1" });
    const pb7Grid = broughtForwardProposals({ grid: [{ unitId: "u204", label: "Unit 204", differenceCents: 53333, behind: [] } as any], homes: HOMES, adjustments: [fromImport] });
    expect(pb7Grid[0]).toMatchObject({ proposedCents: 0, state: "brought" });
  });

  it("a home sold after the start date charges the owner on the start date; a home with no owner then is a problem", () => {
    const p = plan([entry({ home: "410", owedCents: 120000 }), entry({ line: 2, home: "305", owedCents: 5000 }), entry({ line: 3, home: "999", owedCents: 5000 })]);
    expect(p.broughtForward.map((l) => [l.unitNumber, l.memberId, l.owner])).toEqual([["410", "seller", "Sol Seller"]]);
    expect(p.problems).toEqual([
      { line: 2, words: "Unit 305 had no owner on Jan 1, 2027." },
      { line: 3, words: "No home 999." },
    ]);
  });

  it("a fund named in a column (the grid by name, an import by id); a closed or unknown fund is refused", () => {
    const p = plan([
      entry({ owedCents: 53333 }),
      entry({ line: 2, fund: "roof ASSESSMENT", owedCents: 107334 }),
      entry({ line: 3, home: "204", fund: "Pool 2019", owedCents: 100 }),
      entry({ line: 4, home: "204", fund: "Gym", owedCents: 100 }),
      ...entriesFromImport([{ line: 5, unitNumber: "307", fundId: ROOF, fundName: "Roof assessment", cents: 50000, feesCents: 0 }]),
    ]);
    expect(p.broughtForward.map((l) => [l.unitNumber, l.fundId, l.fundName, l.cents])).toEqual([
      ["101", null, "Operating", 53333],
      ["101", ROOF, "Roof assessment", 107334],
      ["307", ROOF, "Roof assessment", 50000],
    ]);
    expect(p.problems.map((x) => x.words)).toEqual(["The Pool 2019 fund is closed.", "No fund called Gym."]);
    expect(p.totals.byFund).toEqual([{ fundId: null, name: "Operating", cents: 53333 }, { fundId: ROOF, name: "Roof assessment", cents: 157334 }]);
  });

  it("the same home and fund twice is a problem; January's bill entered as a balance is warned about", () => {
    const p = plan([entry({ owedCents: 53333 }), entry({ line: 2, owedCents: 100 })], [], [{ unitId: "u101", fundId: OP, cents: 53333 }]);
    expect(p.problems).toEqual([{ line: 2, words: "Unit 101 Operating is already on line 1." }]);
    expect(p.warnings).toEqual([{ line: 1, words: "Unit 101 already has its January bill ($533.33). Is the $533.33 here January's? Then leave it out." }]);
  });

  it("the plan key changes when what is asked changes", () => {
    const a = plan([entry({ owedCents: 53333 })]);
    const b = plan([entry({ owedCents: 53333 })], [adj({ unitId: "u101", amountCents: 100 })]);
    expect(balancePlanKey(a)).toBe(balancePlanKey(plan([entry({ owedCents: 53333 })])));
    expect(balancePlanKey(a)).not.toBe(balancePlanKey(b));
  });
});

describe("books rule 24", () => {
  const raw = (o: Record<string, unknown>) => ({ kind: "owner", status: "posted", fund: null, fees_amount: "0.00", posted_at: "2027-01-02T15:00:00Z", ...o });
  const base = { links: LINKS, startDate: START, operatingFundId: OP };

  it("passes a home asked once across Past Years and an import", () => {
    const r = openingBalancesRule({
      ...base,
      adjustments: [
        raw({ id: "x1", unit: "u204", member: "m204", amount: "533.33", past_year: "py", worksheet_snapshot: { differenceCents: 53333, amountCents: 53333 } }),
        raw({ id: "x2", unit: "u204", member: "m204", amount: "533.33", client_key: "bal:k:bf:1", worksheet_snapshot: { source: "import", importId: "imp", line: 4, fundId: null, enteredCents: 106666, enteredFeesCents: 0, alreadyCents: 53333, alreadyFeesCents: 0, amountCents: 53333, feesCents: 0 } }),
      ],
      imports: [{ id: "imp", status: "imported", balances: [{ line: 4, unitNumber: "204", fundId: null, cents: 106666, feesCents: 0 }] }],
    });
    expect(r.failures).toEqual([]);
    expect(r.checked).toBeGreaterThan(0);
  });

  it("checks a Past Years home on its total across funds (Decided, Peter 2026-12-14)", () => {
    const py = raw({ id: "p1", unit: "u101", member: "m101", amount: "1000.00", past_year: "py", worksheet_snapshot: { differenceCents: 100000, amountCents: 100000 } });
    const roof = (amount: string, already: number, entered: number, home?: number) =>
      raw({ id: "r1", unit: "u101", member: "m101", fund: ROOF, amount, approval: "ap1", client_key: "bal:k:bf:2", worksheet_snapshot: { source: "grid", line: 2, fundId: ROOF, enteredCents: entered, enteredFeesCents: 0, alreadyCents: already, alreadyFeesCents: 0, amountCents: Math.round(Number(amount) * 100), feesCents: 0, ...(home ? { homeEnteredCents: home } : {}) } });
    // The old per-fund netting: the Reserve part asked again. Passes per fund, fails on the total.
    const twice = openingBalancesRule({ ...base, adjustments: [py, roof("400.00", 0, 40000)] });
    expect(twice.failures).toHaveLength(1);
    expect(twice.failures[0]!.message).toMatch(/\$1,400\.00 brought forward across its funds, more than the \$1,000\.00/);
    // Netted on the total: the file said $1,200 in all, $200 asked in Roof.
    const once = openingBalancesRule({ ...base, adjustments: [py, roof("200.00", 40000, 60000, 120000)] });
    expect(once.failures).toEqual([]);
  });

  it("fails on a seeded double, naming the home's adjustments", () => {
    const r = openingBalancesRule({
      ...base,
      adjustments: [
        raw({ id: "x1", unit: "u204", member: "m204", amount: "533.33", past_year: "py", worksheet_snapshot: { differenceCents: 53333, amountCents: 53333 } }),
        raw({ id: "x2", unit: "u204", member: "m204", amount: "533.33", client_key: "bal:k:bf:1", worksheet_snapshot: { source: "grid", line: 1, fundId: null, enteredCents: 53333, enteredFeesCents: 0, alreadyCents: 0, alreadyFeesCents: 0, amountCents: 53333, feesCents: 0 } }),
      ],
    });
    expect(r.failures).toHaveLength(1);
    expect(r.failures[0]!.message).toMatch(/\$1,066\.66, more than the \$533\.33 any source entered/);
    expect(r.failures[0]!.rows.map((x) => x.id)).toEqual(["x1", "x2"]);
  });

  it("fails a list line that is not its source less what was there, or not its import's line", () => {
    const snap = { source: "import", importId: "imp", line: 2, fundId: null, enteredCents: 50000, enteredFeesCents: 0, alreadyCents: 0, alreadyFeesCents: 0, amountCents: 50000, feesCents: 0 };
    const r = openingBalancesRule({
      ...base,
      adjustments: [
        raw({ id: "y1", unit: "u101", member: "m101", amount: "500.00", worksheet_snapshot: snap }),
        raw({ id: "y2", unit: "u307", member: "m307", amount: "450.00", worksheet_snapshot: { ...snap, line: 3, amountCents: 45000 } }),
      ],
      imports: [{ id: "imp", status: "imported", balances: [{ line: 2, unitNumber: "101", fundId: null, cents: 40000, feesCents: 0 }, { line: 3, unitNumber: "307", fundId: null, cents: 50000, feesCents: 0 }] }],
    });
    expect(r.failures.map((f) => f.rows[0]!.id).sort()).toEqual(["y1", "y2"]);
  });

  it("fails a balance owed by someone who did not own the home on the start date", () => {
    const r = openingBalancesRule({ ...base, adjustments: [raw({ id: "z1", unit: "u410", member: "buyer", amount: "1200.00" })] });
    expect(r.failures.map((f) => f.message)).toEqual([expect.stringMatching(/did not own the home on 2027-01-01/)]);
    expect(openingBalancesRule({ ...base, adjustments: [raw({ id: "z2", unit: "u410", member: "seller", amount: "1200.00" })] }).failures).toEqual([]);
  });

  it("fails an invitation made with an import; a later one is fine", () => {
    const rows = {
      ...base,
      adjustments: [],
      imports: [{ id: "imp", status: "imported", made: { members: ["m101"] }, date_created: "2027-01-05T10:00:00Z" }],
      people: [{ id: "m101", email: "Ana@x.test" }],
    };
    expect(openingBalancesRule({ ...rows, invitations: [{ id: "i1", email: "ana@x.test", date_created: "2027-01-05T10:00:03Z" }] }).failures).toHaveLength(1);
    expect(openingBalancesRule({ ...rows, invitations: [{ id: "i2", email: "ana@x.test", date_created: "2027-02-01T10:00:00Z" }] }).failures).toEqual([]);
  });
});

describe("the board's card", () => {
  it("reads the list's note out of a line's reason", () => {
    expect(reasonNote("Balance on Jan 1, 2026, from the association's records before HOA Connect: Missed Q4 dues")).toBe("Missed Q4 dues");
    expect(reasonNote("Credit on Jan 1, 2026, from the association's records before HOA Connect")).toBeNull();
    expect(reasonNote("Settled with the accountant")).toBe("Settled with the accountant");
    expect(reasonNote(null)).toBeNull();
  });

  it("lists each home's line by home number, a credit with no fund", () => {
    const lines = openingBatchLines([
      { amount: "-40.00", fees_amount: "0", reason: "Credit on Jan 1, 2026, from the association's records before HOA Connect: Paid January early", fund: null, unit: { unit_number: "202" }, member: { first_name: "Cole", last_name: "Coowner" } },
      { amount: "125.50", fees_amount: "15.00", reason: "Balance on Jan 1, 2026, from the association's records before HOA Connect: Missed Q4 dues", fund: null, unit: { unit_number: "10" }, member: { first_name: "Olive", last_name: "Owner" } },
      { amount: "30", fees_amount: null, reason: "Balance on Jan 1, 2026, from the association's records before HOA Connect", fund: { name: "Reserve" }, unit: { unit_number: "9" }, member: null },
    ]);
    expect(lines).toEqual([
      { home: "9", owner: null, fund: "Reserve", cents: 3000, feesCents: 0, credit: false, note: null },
      { home: "10", owner: "Olive Owner", fund: "Operating", cents: 12550, feesCents: 1500, credit: false, note: "Missed Q4 dues" },
      { home: "202", owner: "Cole Coowner", fund: null, cents: 4000, feesCents: 0, credit: true, note: "Paid January early" },
    ]);
  });
});

