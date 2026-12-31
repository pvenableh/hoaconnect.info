/**
 * The chart (docs/spec-fund-ledger.md §3), the general rules G3, G4, G6, G7,
 * G8, and the writer's invariants (§2).
 */
import { describe, expect, it } from "vitest";
import {
  ACCOUNT_CODES,
  CHART,
  EXPENSE_ACCOUNT_BY_CATEGORY,
  accountOf,
  expenseAccountFor,
  incomeAccountFor,
} from "#core/shared/ledger/chart";
import { EXPENSE_CATEGORY_KEYS } from "#core/shared/finance/categories";
import {
  RULES_VERSION,
  applyLockedMonths,
  crossFund,
  lockedPeriodProblem,
  makeEntry,
  placeInOpenMonth,
  postL7BankPayment,
  receivingAccount,
  reverseEntry,
  reversalKey,
  sourceKey,
  validateEntry,
  type DraftEntry,
  type DraftLine,
} from "#core/shared/ledger/rules";
import { c, ctx, expectBalanced, OPB } from "./helpers";

describe("chart of accounts", () => {
  it("has the 42 accounts of §3 and loan interest, each once", () => {
    expect(CHART).toHaveLength(43);
    expect(new Set(CHART.map((a) => a.code)).size).toBe(43);
    expect(CHART.map((a) => a.code)).toEqual([...ACCOUNT_CODES]);
  });

  it("maps each category key one to one to its account, the twelve old codes unchanged", () => {
    expect(EXPENSE_CATEGORY_KEYS).toHaveLength(13);
    const codes = EXPENSE_CATEGORY_KEYS.map((k) => EXPENSE_ACCOUNT_BY_CATEGORY[k]);
    expect(codes).toEqual(["5000", "5010", "5020", "5030", "5040", "5050", "5060", "5070", "5080", "5120", "5090", "5100", "5110"]);
    for (const k of EXPENSE_CATEGORY_KEYS) expect(accountOf(EXPENSE_ACCOUNT_BY_CATEGORY[k]).type).toBe("expense");
    expect(expenseAccountFor("insurance")).toBe("5000");
    expect(expenseAccountFor(null)).toBe("5110");
  });

  it("maps charge types to income; balance_forward is never income", () => {
    expect(incomeAccountFor("monthly_dues")).toBe("4000");
    expect(incomeAccountFor("assessment")).toBe("4010");
    expect(incomeAccountFor("late_fee")).toBe("4100");
    expect(incomeAccountFor("interest")).toBe("4110");
    expect(incomeAccountFor("fine")).toBe("4120");
    expect(incomeAccountFor("collection_cost")).toBe("4130");
    expect(incomeAccountFor("other")).toBe("4300");
    expect(() => incomeAccountFor("balance_forward")).toThrow();
  });

  it("marks references, adjusting-only accounts, cash classes and 1120-H tags", () => {
    expect(accountOf("1000").per).toEqual(["bank_account"]);
    expect(accountOf("1100").per).toEqual(["charge", "member"]);
    expect(accountOf("2100").per).toEqual(["member"]);
    expect(CHART.filter((a) => a.adjustingOnly).map((a) => a.code)).toEqual(["1190", "1300", "2000", "2010", "2300", "2400"]);
    expect(accountOf("1060").cashClass).toBe("cash");
    expect(accountOf("4200").tax1120H).toBe("investment");
    expect(accountOf("4900").type).toBe("contra-income");
  });
});

describe("general rules", () => {
  it("G3 — money of F in H's bank: F gets 1200 Due from H, H gets 2200 Due to F", () => {
    expect(crossFund("RS", "OP", c(60))).toEqual([
      { account: "1200", fund: "RS", amount_cents: c(60), counter_fund: "OP" },
      { account: "2200", fund: "OP", amount_cents: -c(60), counter_fund: "RS" },
    ]);
    expect(crossFund("OP", "OP", c(60))).toEqual([]);
  });

  it("G4 — receiving account by method", () => {
    expect(receivingAccount("online")).toEqual({ account: "1060" });
    for (const m of ["check", "cash", "money_order"] as const) expect(receivingAccount(m)).toEqual({ account: "1050" });
    expect(receivingAccount("zelle", { landedBank: OPB })).toEqual({ account: "1000", bank: OPB });
    expect(() => receivingAccount("ach")).toThrow();
    expect(receivingAccount("zelle", { unidentifiedBank: OPB })).toEqual({ account: "2110", bank: OPB });
    expect(() => receivingAccount("credit_memo")).toThrow(/L14/);
  });

  it("G6 — source keys", () => {
    expect(sourceKey("L7", "payment_transactions", "tx1")).toBe("L7:payment_transactions:tx1");
    expect(sourceKey("L13", "payment_transactions", "tx1", "lost")).toBe("L13:payment_transactions:tx1:lost");
    expect(reversalKey("L7:payment_transactions:tx1", 2)).toBe("rev:L7:payment_transactions:tx1:2");
  });

  it("G7 — a reversal negates every line, is dated the undoing day and names what it reverses", () => {
    const pay = postL7BankPayment({ id: "tx1", method: "zelle", received_on: "2026-05-03" }, [
      { kind: "payment", fund: "RS", amount_cents: c(60), member: "m1", charge: "ch-rs" },
    ], ctx, { landedBank: OPB });
    const rev = reverseEntry(pay, "2026-06-02", 1);
    expectBalanced(rev);
    expect(rev).toMatchObject({ kind: "reversal", entry_date: "2026-06-02", period: "2026-06", reverses_key: pay.source_key, source_key: `rev:${pay.source_key}:1`, rules_version: RULES_VERSION });
    expect(rev.lines.map((l) => l.amount_cents)).toEqual(pay.lines.map((l) => -l.amount_cents));
    expect(rev.lines.map((l) => [l.account, l.fund, l.counter_fund ?? null])).toEqual(pay.lines.map((l) => [l.account, l.fund, l.counter_fund ?? null]));
  });

  it("G8 — an entry dated in a signed-off month moves to the first day of the earliest open month", () => {
    expect(placeInOpenMonth("2026-11-28", new Set())).toEqual({ entry_date: "2026-11-28", period: "2026-11", corrects_period: null });
    expect(placeInOpenMonth("2026-11-28", new Set(["2026-10", "2026-11"]))).toEqual({ entry_date: "2026-12-01", period: "2026-12", corrects_period: "2026-11" });
    expect(placeInOpenMonth("2026-11-28", new Set(["2026-11", "2026-12"]))).toEqual({ entry_date: "2027-01-01", period: "2027-01", corrects_period: "2026-11" });
    const pay = postL7BankPayment({ id: "tx1", method: "zelle", received_on: "2026-11-28" }, [
      { kind: "payment", fund: "OP", amount_cents: c(60), member: "m1", charge: "ch" },
    ], ctx, { landedBank: OPB });
    expect(applyLockedMonths(pay, new Set(["2026-11"]))).toMatchObject({ entry_date: "2026-12-01", period: "2026-12", corrects_period: "2026-11" });
  });
});

const entry = (lines: DraftLine[], over: Partial<DraftEntry> = {}): DraftEntry => ({
  ...makeEntry({ rule: "L33", source_collection: null, source_id: null, source_key: "k", entry_date: "2026-05-01" }, []),
  lines,
  ...over,
});

describe("writer invariants (§2)", () => {
  it("a fund that does not sum to zero", () => {
    const p = validateEntry(entry([
      { account: "5000", fund: "OP", amount_cents: 100 },
      { account: "1300", fund: "RS", amount_cents: -100 },
    ]));
    expect(p.map((x) => x.code)).toEqual(["fund_unbalanced", "fund_unbalanced"]);
  });

  it("due to / due from that do not pair", () => {
    const p = validateEntry(entry([
      { account: "1200", fund: "RS", amount_cents: 60, counter_fund: "OP" },
      { account: "1300", fund: "RS", amount_cents: -60 },
      { account: "2200", fund: "OP", amount_cents: -50, counter_fund: "RS" },
      { account: "1300", fund: "OP", amount_cents: 50 },
    ]));
    expect(p.map((x) => x.code)).toEqual(["counter_fund_unpaired"]);
    const loans = validateEntry(entry([
      { account: "1210", fund: "RS", amount_cents: 60, counter_fund: "OP" },
      { account: "1300", fund: "RS", amount_cents: -60 },
    ]));
    expect(loans.map((x) => x.code)).toEqual(["counter_fund_unpaired"]);
  });

  it("missing references", () => {
    const codes = (l: DraftLine) =>
      validateEntry(entry([l, { account: "1300", fund: l.fund, amount_cents: -l.amount_cents }])).map((x) => x.code);
    expect(codes({ account: "1000", fund: "OP", amount_cents: 1 })).toEqual(["missing_bank_account"]);
    expect(codes({ account: "1100", fund: "OP", amount_cents: 1 })).toEqual(["missing_charge", "missing_member"]);
    expect(codes({ account: "2100", fund: "OP", amount_cents: 1 })).toEqual(["missing_member"]);
    expect(codes({ account: "2200", fund: "OP", amount_cents: 1 })).toEqual(["missing_counter_fund"]);
    expect(codes({ account: "1200", fund: "OP", amount_cents: 1, counter_fund: "OP" })).toContain("counter_fund_is_fund");
    expect(codes({ account: "5000", fund: "OP", amount_cents: 1, bank_account: "OPB" })).toEqual(["bank_account_off_cash"]);
    expect(codes({ account: "9999" as never, fund: "OP", amount_cents: 1 })).toEqual(["unknown_account"]);
    expect(codes({ account: "5000", fund: "OP", amount_cents: 0.5 })).toContain("not_cents");
    expect(validateEntry(entry([])).map((x) => x.code)).toEqual(["no_lines"]);
  });

  it("the lock: no entry in a signed-off month, unless adjusting in an open fiscal year", () => {
    const locked = new Set(["2026-11"]);
    const ev = entry([], { entry_date: "2026-11-30", period: "2026-11", kind: "event" });
    expect(lockedPeriodProblem(ev, locked)?.code).toBe("locked_period");
    expect(lockedPeriodProblem({ ...ev, entry_date: "2026-12-01", period: "2026-12" }, locked)).toBeNull();
    const adj = { ...ev, kind: "adjusting" as const };
    expect(lockedPeriodProblem(adj, locked, { fiscalYearOpen: true })).toBeNull();
    expect(lockedPeriodProblem(adj, locked, { fiscalYearOpen: false })?.code).toBe("locked_period");
    expect(lockedPeriodProblem(adj, locked)?.code).toBe("locked_period");
  });

  it("posting functions refuse an entry that breaks an invariant", () => {
    expect(() =>
      postL7BankPayment({ id: "t", method: "zelle", received_on: "2026-05-01" }, [{ kind: "payment", fund: "OP", amount_cents: 100, member: "m1", charge: null }], ctx, { landedBank: OPB }),
    ).toThrow();
  });
});
