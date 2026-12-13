/**
 * Books rule 23: Past Years stays out of the books (docs/spec-past-books.md §9,
 * PB.7; the spec's "rule 21"). Pure.
 */
import { describe, expect, it } from "vitest";
import { pastBooksRule, type PastBooksRuleInput } from "#core/shared/money/past-books-rule";
import { booksReadSpecs, booksRowsFrom, checkBooks } from "#core/shared/money/books-check";
import { batchAmount, batchPhrase, openingBatchOf, paidAheadBatchOf } from "#core/shared/money/paid-ahead";

const clean = (): PastBooksRuleInput => ({
  startDate: "2027-01-01",
  pastBooks: {
    years: [{ id: "py26", year: 2026 }],
    rows: [
      { id: "up1", date: "2026-03-03", amount: "1280.00", source: "upload", match_kind: "none" },
      { id: "pl1", date: "2026-12-30", amount: "500.00", source: "plaid", match_kind: "deposit", deposit: "dep-old" },
    ],
    lines: [
      { id: "l1", amount: "800.00", row: { id: "up1", amount: "1280.00" } },
      { id: "l2", amount: "480.00", row: { id: "up1", amount: "1280.00" } },
    ],
    imports: [{ id: "imp1", state: "imported", adds_up: true, gap: "0.00", period_start: "2026-01-01", period_end: "2026-12-31" }],
  },
  transactions: [{ id: "t1", dedupe_key: "bank_row:feed-row:1" }],
  allocations: [{ id: "a1", transaction: "t1" }],
  charges: [],
  deposits: [{ id: "dep-old", deposit_date: "2026-12-30" }],
  adjustments: [
    { id: "adj1", kind: "fund", fund: "f-sa", amount: "8000.00", status: "posted", past_year: "py26", worksheet_snapshot: { amountCents: 800_000 } },
    { id: "adj2", kind: "fund", fund: "f-op", amount: "100.00", status: "posted", past_year: null },
  ],
});

describe("rule 23", () => {
  it("passes clean Past Years, and is not used without them", () => {
    expect(pastBooksRule(clean())).toMatchObject({ failures: [] });
    expect(pastBooksRule({ ...clean(), pastBooks: { years: [], rows: [], lines: [], imports: [] } })).toEqual({ checked: 0, failures: [] });
  });

  it("names a seeded allocation on an uploaded row", () => {
    const input = clean();
    input.transactions = [{ id: "t9", dedupe_key: "bank_row:up1:1" }];
    input.allocations = [{ id: "a9", transaction: "t9" }, { id: "a10", transaction: "other" }];
    const { failures } = pastBooksRule(input);
    expect(failures).toEqual([
      {
        message: "A payment was recorded from an uploaded statement row",
        rows: [
          { collection: "bank_transactions", id: "up1" },
          { collection: "payment_transactions", id: "t9" },
          { collection: "payment_allocations", id: "a9" },
        ],
      },
    ]);
  });

  it("names lines that do not add up, an import that does not, a charge from an uploaded row and a match on one", () => {
    const input = clean();
    input.pastBooks!.lines[1]!.amount = "400.00";
    input.pastBooks!.imports[0]!.adds_up = false;
    input.pastBooks!.imports[0]!.gap = "-30.00";
    input.pastBooks!.rows[0]!.match_kind = "deposit";
    input.charges = [{ id: "c1", title: "Dues", source_id: "up1" }];
    expect(pastBooksRule(input).failures.map((f) => f.message)).toEqual([
      "A bank row of $1,280.00 has lines adding up to $1,200.00",
      "The statement for 2026-01-01 to 2026-12-31 was imported but does not add up (out by −$30.00)",
      "Dues was made from an uploaded statement row",
      "An uploaded statement row (2026-03-03, $1,280.00) is matched in the feed",
    ]);
  });

  it("names an uploaded row after the start and a past row matched to a deposit after it", () => {
    const input = clean();
    input.pastBooks!.rows.push({ id: "up2", date: "2027-01-02", amount: "5.00", source: "upload", match_kind: "none" });
    input.deposits = [{ id: "dep-old", deposit_date: "2027-01-04" }];
    input.transactions = [{ id: "t2", deposit: "dep-old" }];
    input.allocations = [{ id: "a2", transaction: "t2" }];
    const f = pastBooksRule(input).failures;
    expect(f.map((x) => x.message)).toEqual([
      "An uploaded statement row is dated 2027-01-02, on or after the start date 2027-01-01",
      "A bank row from 2026-12-30, before the start, is matched to a deposit of 2027-01-04",
    ]);
    expect(f[1]!.rows).toEqual([
      { collection: "bank_transactions", id: "pl1" },
      { collection: "payment_transactions", id: "t2" },
      { collection: "payment_allocations", id: "a2" },
    ]);
  });

  it("names a posted adjustment from a past year whose figures say another amount, or none", () => {
    const input = clean();
    (input.adjustments[0]!.worksheet_snapshot as any).amountCents = 700_000;
    input.adjustments.push({ id: "adj3", kind: "owner", amount: "-380.00", fees_amount: "0.00", status: "posted", past_year: "py26", worksheet_snapshot: null });
    input.adjustments.push({ id: "adj4", kind: "owner", amount: "-380.00", status: "proposed", past_year: "py26" });
    expect(pastBooksRule(input).failures.map((f) => [f.message, f.rows[0]!.id])).toEqual([
      ["An adjustment of $8,000.00 from Past Years says $7,000.00 in its figures", "adj1"],
      ["An adjustment of −$380.00 from Past Years has no figures", "adj3"],
    ]);
  });

  it("runs as rule 23 of the books check from the script's reads", () => {
    const specs = booksReadSpecs("o");
    expect(specs.pastYears).toMatchObject({ collection: "past_years" });
    expect(specs.pastLines.fields).toEqual(expect.arrayContaining(["row.id", "row.amount"]));
    expect(specs.transactions.fields).toContain("dedupe_key");
    expect(specs.openingAdjustments.fields).toEqual(expect.arrayContaining(["past_year", "worksheet_snapshot"]));
    const c = clean();
    const read = {
      org: [{ id: "o", books_start_date: "2027-01-01" }],
      transactions: [{ id: "t9", status: "succeeded", member: "m", amount: "10.00", dedupe_key: "bank_row:up1:1", method: "zelle" }],
      allocations: [{ id: "a9", kind: "payment", member: "m", amount: "10.00", transaction: "t9", fund: "f" }],
      pastYears: c.pastBooks!.years,
      pastRows: c.pastBooks!.rows,
      pastLines: c.pastBooks!.lines,
      pastImports: c.pastBooks!.imports,
    } as Record<string, any[]>;
    const rule = checkBooks(booksRowsFrom(read), { mode: "test" }).rules.find((r) => r.rule === 23)!;
    expect(rule.ok).toBe(false);
    expect(rule.failures[0]!.rows).toContainEqual({ collection: "payment_allocations", id: "a9" });
  });
});

describe("the generalised batch (PB.7)", () => {
  const items = [{ adjustmentId: "a", memberId: "m", unitId: "u", cents: 30_000 }];
  it("reads PB.A's paid-ahead lists and PB.7's two kinds", () => {
    expect(openingBatchOf({ paidAhead: true, hold: true, items })).toMatchObject({ batch: "paid_ahead", hold: true });
    expect(openingBatchOf({ batch: "paid_ahead", hold: false, items })).toMatchObject({ batch: "paid_ahead", hold: false });
    expect(openingBatchOf({ batch: "brought_forward", hold: true, items })).toMatchObject({ batch: "brought_forward", hold: false });
    expect(openingBatchOf({ batch: "other", items })).toBeNull();
    expect(paidAheadBatchOf({ batch: "paid_ahead", items })).toMatchObject({ paidAhead: true, items });
    expect(paidAheadBatchOf({ batch: "brought_forward", items })).toBeNull();
  });
  it("signs the approval's amount by kind and names it", () => {
    expect(batchAmount(openingBatchOf({ paidAhead: true, items })!)).toBe(-30_000);
    expect(batchAmount(openingBatchOf({ batch: "brought_forward", items })!)).toBe(30_000);
    expect(batchPhrase(openingBatchOf({ batch: "brought_forward", items })!, "2027-01-01")).toBe("Bring forward balances for 1 home, $300.00 (owed before Jan 1, 2027)");
  });
});
