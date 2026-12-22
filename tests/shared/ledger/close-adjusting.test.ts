import { describe, expect, it } from "vitest";
import { adjustingApprovalRefusal, checkAdjustingInput, parseAdjustingCsv, signedLines } from "../../../core/shared/ledger/close/adjusting";
import { checkUnpaidBills, suggestUnpaidBills, unpaidBillsState } from "../../../core/shared/ledger/close/unpaid-bills";
import { balanceSheetOnly, periodsOfYear, planYearClose, yearCloseReadiness, type YearLine } from "../../../core/shared/ledger/close/year-close";
import { postL33Adjusting, postL37UnpaidBills, validateEntry } from "../../../core/shared/ledger/rules";

const OP = "fund-op";
const RS = "fund-rs";
const year = { id: "y1", fiscal_year: 2026, starts_on: "2026-01-01", ends_on: "2026-12-31" };
const fy = { starts_on: year.starts_on, ends_on: year.ends_on, closed: false };
const ctx = { fundIds: new Set([OP, RS]), fiscalYear: fy };
const funds = new Map([["operating", OP], ["reserve", RS]]);

describe("adjusting entries", () => {
  const good = { date: "2026-12-31", lines: [{ fund: OP, account: "1300", debit_cents: 500000 }, { fund: OP, account: "5000", credit_cents: 500000 }] };
  it("accepts a balanced entry in the open year and builds a valid L33", () => {
    expect(checkAdjustingInput(good, ctx)).toEqual([]);
    const d = postL33Adjusting({ approval: "a1", date: good.date, author: "u1", made_by: "board", lines: signedLines(good) }, { operatingFund: OP });
    expect(validateEntry(d)).toEqual([]);
    expect(d.kind).toBe("adjusting");
  });
  it("refuses bank, receivable and paid-ahead accounts, in plain words", () => {
    for (const account of ["1000", "1050", "1060", "1100", "2100"]) {
      const p = checkAdjustingInput({ ...good, lines: [{ fund: OP, account, debit_cents: 100 }, { fund: OP, account: "5000", credit_cents: 100 }] }, ctx);
      expect(p.some((x) => /own records/.test(x.message))).toBe(true);
    }
  });
  it("refuses a fund that does not add up, a date outside the year and a closed year", () => {
    expect(checkAdjustingInput({ ...good, lines: [good.lines[0]!] }, ctx).some((x) => /off by \$5000\.00/.test(x.message))).toBe(true);
    expect(checkAdjustingInput({ ...good, date: "2025-12-31" }, ctx).length).toBe(1);
    expect(checkAdjustingInput(good, { ...ctx, fiscalYear: { ...fy, closed: true } })[0]!.message).toMatch(/closed/);
  });
  it("loads a CSV, one entry per reference, and reports every failing row while writing nothing", () => {
    const csv = ["date,fund,account,debit,credit,memo,reference", "2026-12-31,Operating,1300,5000.00,,Prepaid,A1", "2026-12-31,Operating,5000,,5000.00,Prepaid,A1", "2026-12-31,Reserve,5090,300.00,,Roof,B1", "2026-12-31,Reserve,2000,,300.00,Roof,B1"].join("\n");
    const ok = parseAdjustingCsv(csv, funds, ctx);
    expect(ok.problems).toEqual([]);
    expect(ok.entries.map((e) => e.reference)).toEqual(["A1", "B1"]);
    const bad = parseAdjustingCsv(csv.replace("1300,5000.00", "1100,5000.00").replace("Reserve,2000,,300.00", "Reserve,2000,,250.00"), funds, ctx);
    expect(bad.entries).toEqual([]);
    expect(bad.problems.length).toBeGreaterThanOrEqual(2);
  });
  it("never lets the author approve, and asks for an officer when only two can", () => {
    const base = { author: "u1", approver: "u2", approverHoldsGrant: true, holders: new Set(["u1", "u2", "u3"]), approverIsOfficerOrBoard: false };
    expect(adjustingApprovalRefusal(base)).toBeNull();
    expect(adjustingApprovalRefusal({ ...base, approver: "u1" })).toMatch(/different person/);
    expect(adjustingApprovalRefusal({ ...base, holders: new Set(["u1", "u2"]) })).toMatch(/officer or board/);
    expect(adjustingApprovalRefusal({ ...base, holders: new Set(["u1", "u2"]), approverIsOfficerOrBoard: true })).toBeNull();
    expect(adjustingApprovalRefusal({ ...base, approverHoldsGrant: false })).toMatch(/do not hold/);
  });
});

describe("unpaid bills (L37)", () => {
  it("suggests unpaid and just-paid bills, to be confirmed", () => {
    const s = suggestUnpaidBills({
      yearStart: year.starts_on,
      yearEnd: year.ends_on,
      expenses: [
        { id: "e1", status: "approved", category: "landscaping", fund: null, amount_cents: 80000, date: "2026-12-20", vendor_id: "v1" },
        { id: "e2", status: "paid", category: "landscaping", fund: null, amount_cents: 1, date: "2026-12-01", paid_date: "2026-12-05", vendor_id: "v1" },
        { id: "e3", status: "paid", category: "landscaping", fund: null, amount_cents: 80000, date: "2026-12-28", paid_date: "2027-01-05", vendor_id: "v1" },
        { id: "e4", status: "paid", category: "insurance", fund: null, amount_cents: 5, date: "2026-12-28", paid_date: "2027-01-05", vendor_id: "v2" },
      ],
    });
    expect(s.map((x) => x.source)).toEqual(["e1", "e3"]);
  });
  it("posts Dr expense, Cr 2000 per fund, marked the board's and reversed next year; the spec example sums to zero per fund", () => {
    const d = postL37UnpaidBills({ approval: "a2", year_end: year.ends_on, author: "u1", bills: [{ category: "landscaping", fund: null, amount_cents: 80000 }, { category: "reserve_projects", fund: RS, amount_cents: 300000 }] }, { operatingFund: OP });
    expect(validateEntry(d)).toEqual([]);
    expect(d.made_by).toBe("board");
    expect(d.reverse_next_year).toBe(true);
    expect(d.lines.filter((l) => l.account === "2000").map((l) => l.amount_cents).sort()).toEqual([-300000, -80000]);
  });
  it("checks bills in plain words and names the year's state", () => {
    expect(checkUnpaidBills({ kind: "none" }, year.ends_on, new Set([OP]), OP)).toEqual([]);
    expect(checkUnpaidBills({ kind: "bills", bills: [{ category: "nope", fund: null, amount_cents: 0, bill_date: "2027-01-02" }] }, year.ends_on, new Set([OP]), OP)).toHaveLength(3);
    expect(unpaidBillsState({ answer: null, accountantEntered: false })).toBe("not_answered");
    expect(unpaidBillsState({ answer: null, accountantEntered: true })).toBe("left_to_accountant");
    expect(unpaidBillsState({ answer: { kind: "none" }, accountantEntered: false })).toBe("none");
  });
});

describe("year close", () => {
  const L = (fund: string, account: string, amount_cents: number, date = "2026-06-15", kind = "event"): YearLine => ({ fund, account, amount_cents, date, kind });
  const lines: YearLine[] = [
    L(OP, "1000", 5000000), L(OP, "4000", -5000000),
    L(OP, "5000", 4500000), L(OP, "1000", -4500000),
    L(OP, "5010", 80000, "2026-12-31", "adjusting"), L(OP, "2000", -80000, "2026-12-31", "adjusting"),
    L(OP, "3100", 100000), L(OP, "1200", -100000),
    L(RS, "3100", -100000), L(RS, "2200", 100000),
    L(OP, "3000", -1000000, "2026-01-01", "opening"), L(OP, "1000", 1000000, "2026-01-01", "opening"),
  ];
  it("lists the twelve months of a fiscal year, including one that starts mid-year", () => {
    expect(periodsOfYear(year)[0]).toBe("2026-01");
    expect(periodsOfYear({ starts_on: "2026-07-01" })[11]).toBe("2027-06");
  });
  it("is ready only when every month is signed off, nothing waits and the bills question is answered", () => {
    const all = new Set(periodsOfYear(year));
    expect(yearCloseReadiness({ year, signedOff: all, pendingAdjustments: 0, unpaidBills: "none", alreadyClosed: false }).ok).toBe(true);
    const r = yearCloseReadiness({ year, signedOff: new Set([...all].slice(1)), pendingAdjustments: 2, unpaidBills: "not_answered", alreadyClosed: false });
    expect(r.problems).toHaveLength(3);
    expect(yearCloseReadiness({ year, signedOff: all, pendingAdjustments: 0, unpaidBills: "left_to_accountant", alreadyClosed: false }).ok).toBe(true);
  });
  it("closes income, expense and transfers into fund balance, and the trial balance then carries only balance-sheet accounts", () => {
    const plan = planYearClose({ year, lines, reversible: [] });
    expect(plan.closing!.kind).toBe("closing");
    expect(plan.closing!.entry_date).toBe("2026-12-31");
    expect(validateEntry(plan.closing!)).toEqual([]);
    expect(balanceSheetOnly(lines).ok).toBe(false);
    const after = [...lines, ...plan.closing!.lines.map((l) => ({ ...l, date: "2026-12-31", kind: "closing" }))];
    const res = balanceSheetOnly(after);
    expect(res).toEqual({ ok: true, offenders: [] });
    // OP's fund balance: opening 1,000,000 + (5,000,000 − 4,500,000 − 80,000 − 100,000) = 1,320,000 credit.
    const op3000 = after.filter((l) => l.fund === OP && l.account === "3000").reduce((s, l) => s + l.amount_cents, 0);
    expect(op3000).toBe(-1320000);
  });
  it("writes the reversal of an adjustment marked to reverse, dated the first day of the next year", () => {
    const adj = postL37UnpaidBills({ approval: "a2", year_end: year.ends_on, author: "u1", bills: [{ category: "landscaping", fund: null, amount_cents: 80000 }] }, { operatingFund: OP });
    const plan = planYearClose({ year, lines, reversible: [{ source_key: adj.source_key, rule: "L37", entry_date: adj.entry_date, made_by: "board", approval: "a2", author: "u1", lines: adj.lines }] });
    expect(plan.reversals).toHaveLength(1);
    expect(plan.reversals[0]!.entry_date).toBe("2027-01-01");
    expect(plan.reversals[0]!.lines.reduce((s, l) => s + (l.account === "2000" ? l.amount_cents : 0), 0)).toBe(80000);
    expect(plan.reversals[0]!.reverses_key).toBe(adj.source_key);
  });
  it("closing a year with nothing to close writes no entry", () => {
    expect(planYearClose({ year, lines: [L(OP, "1000", 100), L(OP, "3000", -100)], reversible: [] }).closing).toBeNull();
  });
});
