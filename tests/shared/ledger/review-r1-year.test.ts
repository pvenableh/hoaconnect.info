/** R.1 review fixes: year-close reversal date, rebuild leaves the reversals, unpaired due-to/due-from refused. */
import { describe, expect, it } from "vitest";
import { checkAdjustingInput } from "../../../core/shared/ledger/close/adjusting";
import { planYearClose } from "../../../core/shared/ledger/close/year-close";
import { planRebuild } from "../../../core/shared/ledger/books/derive";
import { postL33Adjusting } from "../../../core/shared/ledger/rules";

const OP = "fund-op";
const RS = "fund-rs";
const year = { id: "y1", fiscal_year: 2026, starts_on: "2026-01-01", ends_on: "2026-12-31" };

describe("R.1 year close", () => {
  it("reverses an entry dated mid-year on the first day of next year, not the day after its own date", () => {
    const adj = postL33Adjusting({ approval: "a1", date: "2026-11-30", author: "u1", made_by: "board", lines: [{ fund: OP, account: "5000", amount_cents: 1000 }, { fund: OP, account: "2000", amount_cents: -1000 }], reverse_next_year: true } as never, { operatingFund: OP });
    const plan = planYearClose({ year, lines: [], reversible: [{ source_key: adj.source_key, rule: "L33", entry_date: "2026-11-30", made_by: "board", approval: "a1", author: "u1", lines: adj.lines }] });
    expect(plan.reversals[0]!.entry_date).toBe("2027-01-01");
  });

  it("rebuild keeps a stored reversal of an adjusting entry", () => {
    const line = { account: "2000" as const, fund: OP, amount_cents: -800 };
    const stored = [
      { id: "adj", source_key: "L37:money_approvals:a2", kind: "adjusting", period: "2026-12", lines: [line] },
      { id: "rev", source_key: "rev:L37:money_approvals:a2:1", kind: "reversal", reverses: "adj", period: "2027-01", lines: [{ ...line, amount_cents: 800 }] },
    ];
    const plan = planRebuild([], stored as never, new Set());
    expect(plan.remove).not.toContain("rev");
  });

  it("refuses an adjusting entry whose due-to/due-from pair is on one fund only", () => {
    const fy = { starts_on: year.starts_on, ends_on: year.ends_on, closed: false };
    const ctx = { fundIds: new Set([OP, RS]), fiscalYear: fy };
    const one = checkAdjustingInput({ date: "2026-12-31", lines: [{ fund: OP, account: "1200", counter_fund: RS, debit_cents: 100 }, { fund: OP, account: "5000", credit_cents: 100 }, { fund: RS, account: "5000", debit_cents: 100 }, { fund: RS, account: "3000", credit_cents: 100 }] }, ctx);
    expect(one.some((p) => /both funds/.test(p.message))).toBe(true);
    const both = checkAdjustingInput({ date: "2026-12-31", lines: [{ fund: OP, account: "1200", counter_fund: RS, debit_cents: 100 }, { fund: OP, account: "5000", credit_cents: 100 }, { fund: RS, account: "2200", counter_fund: OP, credit_cents: 100 }, { fund: RS, account: "5000", debit_cents: 100 }] }, ctx);
    expect(both).toEqual([]);
  });
});

describe("R.1 G9, writer gaps and L18 bank", async () => {
  const { deriveLedger, planPosting } = await import("../../../core/shared/ledger/books/derive");
  const baseIn = (): any => ({
    operatingFund: OP, today: "2026-06-20", mode: "test",
    bankAccounts: [{ id: "OPB", fund: OP, receives_payments: true }, { id: "RSB", fund: RS }],
    charges: [{ id: "c2", status: "open", member: "m1", unit: "u1", fund: OP, amount: 340, due_date: "2026-06-01", request_type: "monthly_dues" }],
    transactions: [], allocations: [], expenses: [], transfers: [], deposits: [],
  });
  const sum = (entries: any[], account: string) => entries.flatMap((e) => e.lines).filter((l: any) => l.account === account).reduce((s: number, l: any) => s + l.amount_cents, 0);

  it("G9 ignores a returned payment's fail: refund row", () => {
    const input = baseIn();
    input.transactions = [{ id: "t1", status: "failed", method: "ach", received_on: "2026-05-20" }];
    input.allocations = [{ id: "r1", kind: "refund", refund_ref: "fail:t1", amount: -340, date: "2026-05-25", transaction: "t1", payment_request: "c2", fund: OP, member: "m1" }];
    const { entries } = deriveLedger(input);
    expect(sum(entries, "1100")).toBe(34000);
    expect(sum(entries, "2100")).toBe(0);
  });

  it("G9 counts a credit memo given before the due day, so the June charge nets to 290", () => {
    const input = baseIn();
    input.transactions = [{ id: "m1t", status: "succeeded", method: "credit_memo", received_on: "2026-05-20", origin: "app" }];
    input.allocations = [{ id: "a1", kind: "payment", amount: 50, date: "2026-05-20", transaction: "m1t", payment_request: "c2", fund: OP, member: "m1" }];
    const { entries } = deriveLedger(input);
    expect(sum(entries, "1100")).toBe(29000);
    expect(sum(entries, "2100")).toBe(0);
  });

  it("an expense paid from another fund's bank carries the due-to/due-from pair", () => {
    const input = baseIn();
    input.expenses = [{ id: "e1", status: "paid", category: "insurance", fund: RS, amount: 5000, paid_date: "2026-06-02", paid_at_bank: "OPB" }];
    const { entries } = deriveLedger(input);
    const e = entries.find((x: any) => x.rule === "L18")!;
    expect(e.lines.some((l: any) => l.account === "1000" && l.bank_account === "OPB" && l.amount_cents === -500000)).toBe(true);
    expect(e.lines.some((l: any) => l.account === "1200" && l.fund === RS)).toBe(true);
  });

  it("a source that threw is not reversed as missing", () => {
    const input = baseIn();
    input.expenses = [{ id: "e1", status: "paid", category: "insurance", fund: OP, amount: 500, paid_date: "2026-06-02" }];
    const ok = deriveLedger(input).entries;
    const stored = ok.map((e: any, i: number) => ({ id: `s${i}`, source_key: e.source_key, kind: e.kind, period: e.period, lines: e.lines }));
    const gone = { ...input, bankAccounts: [] };
    const d = deriveLedger(gone);
    expect(d.gaps.length).toBeGreaterThan(0);
    expect(planPosting(d.entries, stored as never, { today: "2026-06-21", reverseMissing: true }).write.length).toBeGreaterThan(0);
    expect(planPosting(d.entries, stored as never, { today: "2026-06-21", reverseMissing: true, gapSources: d.gaps.map((g: any) => g.source) }).write).toEqual([]);
  });
});

describe("S16 the close records its tier", () => {
  const rows = [
    { id: "r-tiers", jurisdiction: "US-FL", community_kind: "any", rule: "report_tiers", effective_from: "2000-01-01", data: { tiers: [{ code: "cash_report", name: "Cash", from: 0, to: 15000000, basis: "cash" }, { code: "compiled", name: "Compiled", from: 15000000, basis: "accrual_fund" }] } },
    { id: "r-measure", jurisdiction: "US-FL", community_kind: "any", rule: "revenue_measure", effective_from: "2000-01-01", data: { accounts_from: "4000", accounts_to: "4300", less: ["4900"] } },
  ];
  it("keeps the rule row, the tier code and the revenue", async () => {
    const { tierRecordFor } = await import("../../../core/shared/ledger/close/year-close");
    const small = tierRecordFor({ rows: rows as never, governingLaw: "fl_720", yearEnd: "2025-12-31", lines: [{ account: "4000", amount_cents: -3_800_000 }, { account: "5000", amount_cents: 100 }] });
    expect(small).toEqual({ tier_rule: "r-tiers", tier: "cash_report", revenue_cents: 3_800_000 });
    const large = tierRecordFor({ rows: rows as never, governingLaw: "fl_718", yearEnd: "2025-12-31", lines: [{ account: "4000", amount_cents: -19_000_000 }] });
    expect(large.tier).toBe("compiled");
  });
  it("records nothing when no rules cover the community", async () => {
    const { tierRecordFor } = await import("../../../core/shared/ledger/close/year-close");
    expect(tierRecordFor({ rows: [] as never, governingLaw: "fl_720", yearEnd: "2025-12-31", lines: [] })).toEqual({ tier_rule: null, tier: null, revenue_cents: null });
    expect(tierRecordFor({ rows: rows as never, governingLaw: null, yearEnd: "2025-12-31", lines: [] }).tier).toBeNull();
  });
});

describe("S16 closing a year takes two people", async () => {
  const { yearCloseRefusal } = await import("../../../core/shared/ledger/close/year-close");
  const treasurer = { userId: "t", officerOrBoard: true };
  const accountant = { userId: "a", officerOrBoard: false };
  const president = { userId: "p", officerOrBoard: true };
  it("needs someone to have marked it ready first", () => {
    expect(yearCloseRefusal({ ask: null, closer: president })).toMatch(/ready for review first/);
  });
  it("never lets the one who marked it ready close it", () => {
    expect(yearCloseRefusal({ ask: treasurer, closer: treasurer })).toMatch(/second person/);
    expect(yearCloseRefusal({ ask: accountant, closer: accountant })).toMatch(/second person/);
  });
  it("needs a board member among the two", () => {
    expect(yearCloseRefusal({ ask: accountant, closer: { userId: "m", officerOrBoard: false } })).toMatch(/board member/);
    expect(yearCloseRefusal({ ask: accountant, closer: president })).toBeNull();
    expect(yearCloseRefusal({ ask: treasurer, closer: accountant })).toBeNull();
  });
});

describe("S16b the ready mark lapses when the year-end entries change", async () => {
  const { readyFingerprint } = await import("../../../core/shared/ledger/close/year-close");
  it("is the same for the same entries in any order, and differs when one is added, decided or the answer changes", () => {
    const a = [{ id: "1", state: "approved" }, { id: "2", state: "pending" }];
    expect(readyFingerprint(a, "entered")).toBe(readyFingerprint([...a].reverse(), "entered"));
    expect(readyFingerprint(a, "entered")).not.toBe(readyFingerprint([...a, { id: "3", state: "pending" }], "entered"));
    expect(readyFingerprint(a, "entered")).not.toBe(readyFingerprint([{ id: "1", state: "approved" }, { id: "2", state: "approved" }], "entered"));
    expect(readyFingerprint(a, "entered")).not.toBe(readyFingerprint(a, "none"));
  });
});
