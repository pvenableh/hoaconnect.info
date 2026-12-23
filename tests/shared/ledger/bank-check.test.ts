import { describe, expect, it } from "vitest";
import { bankCheck, pickBankBalance, type BankLedgerLine, type BankSideRow } from "../../../core/shared/ledger/close/bank-check";
import { describeSource } from "../../../core/shared/ledger/close/entry-words";

const END = "2026-11-30";
const line = (ref: string | null, date: string, cents: number, label = "Payment"): BankLedgerLine => ({ ref, date, cents, label });
const row = (id: string, date: string, cents: number, refs: string[] = [], extra: Partial<BankSideRow> = {}): BankSideRow => ({ id, date, cents, name: "Row " + id, refs, ...extra });

describe("bankCheck", () => {
  it("agrees when every ledger line has its bank row and the balances match", () => {
    const c = bankCheck({
      account: "a",
      monthEnd: END,
      ledgerLines: [line("payment_deposits:d1", "2026-11-05", 50000), line("payment_expenses:e1", "2026-11-10", -12000)],
      bankRows: [row("r1", "2026-11-06", 50000, ["payment_deposits:d1"]), row("r2", "2026-11-12", -12000, ["payment_expenses:e1"])],
      bank: { cents: 38000, source: "statement" },
    });
    expect(c.agrees).toBe(true);
    expect(c.toLookAt).toEqual([]);
    expect(c.onTheWay).toEqual({ count: 0, cents: 0 });
  });

  it("counts a recent deposit the bank has not credited as on the way, not a problem", () => {
    const c = bankCheck({
      account: "a",
      monthEnd: END,
      ledgerLines: [line("payment_deposits:d1", "2026-11-28", 30000)],
      bankRows: [],
      bank: { cents: 0, source: "typed" },
    });
    expect(c.agrees).toBe(true);
    expect(c.onTheWay).toEqual({ count: 1, cents: 30000 });
  });

  it("moves an on-the-way item older than 30 days to things to look at", () => {
    const c = bankCheck({ account: "a", monthEnd: END, ledgerLines: [line(null, "2026-10-01", 10000, "A check")], bankRows: [], bank: { cents: 0, source: "feed" } });
    expect(c.agrees).toBe(false);
    expect(c.toLookAt).toHaveLength(1);
    expect(c.toLookAt[0]!.suggestion.text).toBe("Check whether this reached the bank");
  });

  it("keeps a noted old item as explained", () => {
    const c = bankCheck({ account: "a", monthEnd: END, ledgerLines: [line("payment_expenses:e9", "2026-09-01", -5000)], bankRows: [], bank: { cents: 0, source: "typed" }, notedRefs: new Set(["payment_expenses:e9"]) });
    expect(c.agrees).toBe(true);
    expect(c.noted).toHaveLength(1);
  });

  it("lists a bank row with no ledger line, with one suggestion, and the account does not agree", () => {
    const c = bankCheck({
      account: "a",
      monthEnd: END,
      ledgerLines: [],
      bankRows: [row("r1", "2026-11-03", 25000), row("r2", "2026-11-04", -4000, [], { suggestion: { kind: "record_expense", text: "Record it as insurance", category: "insurance" } })],
      bank: { cents: 21000, source: "feed" },
    });
    expect(c.agrees).toBe(false);
    expect(c.toLookAt.map((i) => i.kind)).toEqual(["only_at_bank", "only_at_bank"]);
    expect(c.toLookAt[0]!.suggestion.kind).toBe("record_payment");
    expect(c.toLookAt[1]!.suggestion.text).toBe("Record it as insurance");
    expect(c.toLookAt.some((i) => i.kind === "not_explained")).toBe(false);
  });

  it("flags a differing amount with the corrected figure", () => {
    const c = bankCheck({
      account: "a",
      monthEnd: END,
      ledgerLines: [line("payment_expenses:e1", "2026-11-10", -12000, "Roofer")],
      bankRows: [row("r1", "2026-11-12", -12500, ["payment_expenses:e1"])],
      bank: { cents: -12500, source: "statement" },
    });
    expect(c.toLookAt).toHaveLength(1);
    expect(c.toLookAt[0]!.kind).toBe("amount_differs");
    expect(c.toLookAt[0]!.suggestion.text).toContain("$125.00");
  });

  it("names what is left over as not explained", () => {
    const c = bankCheck({ account: "a", monthEnd: END, ledgerLines: [line(null, "2026-11-20", 10000)], bankRows: [], bank: { cents: -2000, source: "feed" } });
    // 10000 on the way, bank is -2000, so 12000 less 10000 is unexplained... L-B-way = 10000+2000-10000 = 2000
    expect(c.toLookAt.at(-1)!.kind).toBe("not_explained");
    expect(c.toLookAt.at(-1)!.cents).toBe(2000);
    expect(c.toLookAt.at(-1)!.text).toBe("Your books are $20.00 more than the bank, and no row explains it");
  });

  it("with only a typed balance, a $0 balance does not agree with books that hold money (walk finding 2)", () => {
    const c = bankCheck({ account: "a", monthEnd: END, ledgerLines: [line(null, "2026-11-01", 6000000, "Opening balance")], bankRows: [], bank: { cents: 0, source: "typed" } });
    expect(c.agrees).toBe(false);
    expect(c.toLookAt).toHaveLength(1);
    expect(c.toLookAt[0]!.kind).toBe("not_explained");
    expect(c.toLookAt[0]!.text).toBe("Your books are $60,000.00 more than the bank, and no row explains it");
    expect(c.toLookAt[0]!.suggestion.text).toContain("balance you typed");
  });

  it("with only a typed balance, a deposit from the last week is still on the way", () => {
    const c = bankCheck({ account: "a", monthEnd: END, ledgerLines: [line(null, "2026-11-01", 100000, "Opening"), line("payment_deposits:d1", "2026-11-27", 30000)], bankRows: [], bank: { cents: 100000, source: "typed" } });
    expect(c.agrees).toBe(true);
    expect(c.onTheWay).toEqual({ count: 1, cents: 30000 });
  });

  it("asks for a balance when none exists, and never says it agrees", () => {
    const c = bankCheck({ account: "a", monthEnd: END, ledgerLines: [], bankRows: [], bank: null });
    expect(c.needsBalance).toBe(true);
    expect(c.agrees).toBe(false);
  });

  it("ignores rows and lines after the month end, and ignored rows", () => {
    const c = bankCheck({
      account: "a",
      monthEnd: END,
      ledgerLines: [line("x:1", "2026-12-02", 999)],
      bankRows: [row("r1", "2026-12-01", 999), row("r2", "2026-11-05", 500, [], { ignored: true })],
      bank: { cents: 0, source: "typed" },
    });
    expect(c.agrees).toBe(true);
  });

  it("uses no accounting words in what it says", () => {
    const c = bankCheck({ account: "a", monthEnd: END, ledgerLines: [line(null, "2026-09-01", 100)], bankRows: [row("r", "2026-11-02", 5)], bank: { cents: 7, source: "typed" } });
    const words = JSON.stringify(c.toLookAt).toLowerCase();
    for (const w of ["debit", "credit", "journal", "reconcil"]) expect(words).not.toContain(w);
  });
});

describe("pickBankBalance", () => {
  const base = { monthEnd: END, statements: [], feed: null, typed: null };
  it("prefers a statement that adds up and ends at month end", () => {
    const r = pickBankBalance({ ...base, statements: [{ id: "s", period_end: "2026-11-30", closing_cents: 100, adds_up: true }], feed: { balanceCents: 5, balanceAt: null, rowsAfterCents: 0, coversToToday: true }, typed: { cents: 9 } });
    expect(r).toEqual({ cents: 100, source: "statement", statement: "s" });
  });
  it("skips a statement that does not add up", () => {
    const r = pickBankBalance({ ...base, statements: [{ id: "s", period_end: "2026-11-30", closing_cents: 100, adds_up: false }], typed: { cents: 9 } });
    expect(r?.source).toBe("typed");
  });
  it("takes the feed balance less rows after the month end", () => {
    expect(pickBankBalance({ ...base, feed: { balanceCents: 1000, balanceAt: null, rowsAfterCents: 300, coversToToday: true } })).toEqual({ cents: 700, source: "feed" });
  });
  it("is null with nothing to go on", () => expect(pickBankBalance(base)).toBeNull());
});

describe("to-look-at words (walk #3)", () => {
  it("names a stale bill by what, who, amount and date", () => {
    const c = bankCheck({
      account: "a",
      monthEnd: END,
      ledgerLines: [{ ref: "payment_expenses:e1", date: "2026-10-01", cents: -45000, label: "An entry", describe: describeSource({ collection: "payment_expenses", row: { title: "Mowing", vendor: "Acme Landscaping", category: "landscaping" } }) }],
      bankRows: [],
      bank: { cents: 0, source: "feed" },
    });
    expect(c.toLookAt[0]!.text).toBe("Bill from Acme Landscaping (Mowing), −$450.00, from Oct 1, 2026, has not reached the bank");
  });

  it("names a payment by who paid and how, and never says just an entry", () => {
    expect(describeSource({ collection: "payment_transactions", row: { method: "check", member: { first_name: "Ana", last_name: "Diaz" } } })).toBe("Payment from Ana Diaz by check");
    expect(describeSource({ collection: "fund_transfers", row: { reason: "Roof reserve" } })).toBe("Move between funds (Roof reserve)");
    expect(describeSource({ collection: "unknown" })).toBe("A payment or bill");
  });
});
