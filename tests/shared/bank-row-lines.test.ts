/**
 * Lines of a past bank row (docs/spec-past-books.md §4.2–4.4, §5). Pure.
 */
import { describe, expect, it } from "vitest";
import { homesOf, isPastRow, lineRefusal, memoryReason, normaliseLine, rowState, singleHomeOf, suggestLines, type LineContext, type LineDraft } from "#core/shared/bank/row-lines";
import type { MemoryFact } from "#core/shared/bank/payee-memory";
import { INCOME_GROUPS, PAST_INCOME, PAST_INCOME_KEYS, pastIncomeGroupOf } from "#core/shared/finance/categories";

const ctx = (over: Partial<LineContext> = {}): LineContext => ({
  startDate: "2026-01-01",
  fundsOn: true,
  yearClosed: false,
  units: new Set(["u1", "u2"]),
  funds: new Set(["f-op", "f-sa"]),
  ...over,
});
const deposit = { amountCents: 50000, date: "2025-03-03", source: "upload" };
const debit = { amountCents: -12000, date: "2025-03-04", source: "upload" };
const pay = (amountCents: number, unitId = "u1", extra: Partial<LineDraft> = {}): LineDraft => ({ amountCents, kind: "owner_payment", unitId, ...extra });

describe("lines add up to the row", () => {
  it("a split that adds up passes", () => {
    expect(lineRefusal(deposit, [pay(38000, "u1", { fundId: "f-op" }), pay(12000, "u1", { fundId: "f-sa" })], ctx())).toBeNull();
  });

  it("a split that does not add up is refused with the difference", () => {
    expect(lineRefusal(deposit, [pay(38000), pay(11000)], ctx())).toEqual({ reason: "lines_do_not_add_up", gapCents: 1000 });
    expect(lineRefusal(deposit, [pay(38000), pay(13000)], ctx())).toEqual({ reason: "lines_do_not_add_up", gapCents: -1000 });
  });
});

describe("signs", () => {
  it("money in labelled as an expense is a refund on an uploaded row, and refused on a feed row", () => {
    const refund = [{ amountCents: 50000, kind: "expense" as const, category: "landscaping", fundId: "f-op" }];
    expect(lineRefusal({ ...deposit, source: "upload" }, refund, ctx())).toBeNull();
    expect(lineRefusal({ ...deposit, source: "plaid", date: "2025-03-01" }, refund, ctx())).toEqual({ reason: "sign", lineIndex: 0 });
  });

  it("a line against the row's sign is refused, even for a kind with no direction", () => {
    expect(lineRefusal(deposit, [pay(60000), { amountCents: -10000, kind: "not_ours", note: "x" }], ctx())).toEqual({ reason: "sign", lineIndex: 1 });
  });

  it("money out as an owner payment is refused; a transfer goes either way", () => {
    expect(lineRefusal(debit, [pay(-12000)], ctx())?.reason).toBe("sign");
    expect(lineRefusal(debit, [{ amountCents: -12000, kind: "transfer" }], ctx())).toBeNull();
    expect(lineRefusal(deposit, [{ amountCents: 50000, kind: "transfer" }], ctx())).toBeNull();
  });
});

describe("what each kind needs", () => {
  it("a home for owner payments, paid ahead and refunds, of this community", () => {
    expect(lineRefusal(deposit, [{ amountCents: 50000, kind: "owner_payment" }], ctx())?.reason).toBe("needs_unit");
    expect(lineRefusal(deposit, [pay(50000, "u9")], ctx())?.reason).toBe("needs_unit");
    // An assessment alone may wait for its home; a home that is named must still be real.
    expect(lineRefusal(deposit, [{ amountCents: 50000, kind: "owner_payment", category: "assessment" }], ctx())).toBeNull();
    expect(lineRefusal(deposit, [{ amountCents: 50000, kind: "owner_payment", category: "dues" }], ctx())?.reason).toBe("needs_unit");
    expect(lineRefusal(deposit, [{ amountCents: 50000, kind: "owner_payment", category: "assessment", unitId: "u9" }], ctx())?.reason).toBe("needs_unit");
    expect(lineRefusal(debit, [{ amountCents: -12000, kind: "owner_refund" }], ctx())?.reason).toBe("needs_unit");
  });

  it("an expense needs one of the twelve categories, and a fund when funds are on", () => {
    const e = (over: Partial<LineDraft>): LineDraft => ({ amountCents: -12000, kind: "expense", category: "landscaping", fundId: "f-op", ...over });
    expect(lineRefusal(debit, [e({ category: null })], ctx())?.reason).toBe("needs_category");
    expect(lineRefusal(debit, [e({ category: "dues" })], ctx())?.reason).toBe("needs_category");
    expect(lineRefusal(debit, [e({ fundId: null })], ctx())?.reason).toBe("needs_fund");
    expect(lineRefusal(debit, [e({ fundId: null })], ctx({ fundsOn: false }))).toBeNull();
    expect(lineRefusal(debit, [e({ fundId: "elsewhere" })], ctx())?.reason).toBe("needs_fund");
  });

  it("an owner payment's category is an owner income key", () => {
    expect(lineRefusal(deposit, [pay(50000, "u1", { category: "assessment" })], ctx())).toBeNull();
    expect(lineRefusal(deposit, [pay(50000, "u1", { category: "bank_interest" })], ctx())?.reason).toBe("needs_category");
  });

  it("other income and Not ours need a note", () => {
    expect(lineRefusal(deposit, [{ amountCents: 50000, kind: "other_income", fundId: "f-op" }], ctx())?.reason).toBe("needs_note");
    expect(lineRefusal(deposit, [{ amountCents: 50000, kind: "not_ours", note: "  " }], ctx())?.reason).toBe("needs_note");
    expect(lineRefusal(deposit, [{ amountCents: 50000, kind: "not_ours", note: "Owner's own account" }], ctx())).toBeNull();
  });

  it("months: owner payments before the start, paid ahead on or after; they add to the line", () => {
    const m = (month: string, cents: number) => ({ month, cents });
    expect(lineRefusal(deposit, [pay(50000, "u1", { forMonths: [m("2025-03", 25000), m("2025-04", 25000)] })], ctx())).toBeNull();
    expect(lineRefusal(deposit, [pay(50000, "u1", { forMonths: [m("2025-12", 25000), m("2026-01", 25000)] })], ctx())?.reason).toBe("months_after_start");
    expect(lineRefusal(deposit, [pay(50000, "u1", { forMonths: [m("2025-03", 20000)] })], ctx())?.reason).toBe("bad_line");
    expect(lineRefusal(deposit, [{ amountCents: 50000, kind: "paid_ahead", unitId: "u1" }], ctx())?.reason).toBe("needs_months");
    expect(lineRefusal(deposit, [{ amountCents: 50000, kind: "paid_ahead", unitId: "u1", forMonths: [m("2025-12", 50000)] }], ctx())?.reason).toBe("paid_ahead_before_start");
    expect(lineRefusal(deposit, [{ amountCents: 50000, kind: "paid_ahead", unitId: "u1", forMonths: [m("2026-01", 50000)] }], ctx())).toBeNull();
  });

  it("a zero line or an unknown kind is refused", () => {
    expect(lineRefusal(deposit, [pay(50000), pay(0)], ctx())).toEqual({ reason: "bad_line", lineIndex: 1 });
    expect(lineRefusal(deposit, [{ amountCents: 50000, kind: "gift" as any }], ctx())?.reason).toBe("bad_line");
    expect(lineRefusal(deposit, [], ctx())?.reason).toBe("bad_line");
  });
});

describe("which rows and years take lines", () => {
  it("a closed year refuses", () => {
    expect(lineRefusal(deposit, [pay(50000)], ctx({ yearClosed: true }))).toEqual({ reason: "year_closed" });
  });

  it("a feed row on or after the start is refused; before it, it is past", () => {
    const feed = (date: string) => ({ amountCents: 50000, date, source: "plaid" });
    expect(lineRefusal(feed("2026-01-01"), [pay(50000)], ctx())).toEqual({ reason: "after_start" });
    expect(lineRefusal(feed("2025-12-31"), [pay(50000)], ctx())).toBeNull();
    expect(lineRefusal(feed("2025-12-31"), [pay(50000)], ctx({ startDate: null }))).toEqual({ reason: "after_start" });
    expect(isPastRow({ date: "2027-05-01", source: "upload" }, "2026-01-01")).toBe(true);
  });
});

describe("normaliseLine", () => {
  it("fixes what a kind fixes", () => {
    expect(normaliseLine({ amountCents: 120, kind: "bank_interest", category: "dues", unitId: "u1" }, { accountFundId: "f-sa" })).toMatchObject({ category: "bank_interest", fundId: "f-sa", unitId: null });
    expect(normaliseLine({ amountCents: -500, kind: "bank_fee" }, { accountFundId: null })).toMatchObject({ category: "bank_fees", fundId: null });
    expect(normaliseLine({ amountCents: 500, kind: "transfer", fundId: "f-op", category: "x", otherRowId: "r2" }, {})).toMatchObject({ fundId: null, category: null, otherRowId: "r2" });
    expect(normaliseLine({ amountCents: 500, kind: "not_ours", note: " mine " }, {}).note).toBe("mine");
  });
});

describe("rowState", () => {
  const l = (amountCents: number, confirmed: boolean, kind = "owner_payment") => ({ amountCents, confirmed, kind });
  it("unlabelled, suggested, partly, labelled", () => {
    expect(rowState([], 500)).toBe("unlabelled");
    expect(rowState([l(500, false)], 500)).toBe("suggested");
    expect(rowState([l(300, true), l(200, false)], 500)).toBe("partly");
    expect(rowState([l(300, true), l(200, true, "unexplained")], 500)).toBe("partly");
    expect(rowState([l(300, true), l(200, true)], 500)).toBe("labelled");
  });
});

describe("one home or several (§4.1)", () => {
  it("names the one home every line names", () => {
    expect(singleHomeOf([pay(300, "u1"), pay(200, "u1", { category: "late_fee" })])).toBe("u1");
    expect(singleHomeOf([pay(300, "u1"), pay(200, "u2")])).toBeNull();
    expect(singleHomeOf([pay(300, "u1"), { amountCents: 200, kind: "not_ours", note: "x" }])).toBeNull();
    expect(homesOf([pay(300, "u1"), pay(200, "u2"), pay(1, "u1")])).toEqual(["u1", "u2"]);
  });
});

const mem = (o: Partial<MemoryFact & { label: string }> = {}): MemoryFact & { label?: string } => ({
  direction: "out",
  kind: "expense",
  category: "landscaping",
  vendorId: "v1",
  fundId: null,
  count: 1,
  total: 1,
  strength: "suggest",
  correctedOn: null,
  ...o,
});

describe("suggestLines", () => {
  it("the row's home, the same payee, a home's dues, a pairing; never the wrong sign", () => {
    expect(suggestLines({ amountCents: 38000 }, { rowUnitId: "u1" })).toEqual([expect.objectContaining({ kind: "owner_payment", unitId: "u1", suggestedFrom: "same_payee" })]);
    expect(suggestLines({ amountCents: 38000 }, { dues: [{ unitId: "u1", cents: 38000 }, { unitId: "u2", cents: 40000 }] })).toEqual([
      expect.objectContaining({ kind: "owner_payment", unitId: "u1", category: "dues", suggestedFrom: "dues_amount" }),
    ]);
    expect(suggestLines({ amountCents: 38000 }, { dues: [{ unitId: "u1", cents: 38000 }, { unitId: "u2", cents: 38000 }] })).toEqual([]);
    expect(suggestLines({ amountCents: -9000 }, { memory: mem(), pairRowId: "r9" }).map((s) => s.kind)).toEqual(["transfer", "expense"]);
    expect(suggestLines({ amountCents: 9000 }, { memory: mem({ direction: "in" }) })).toEqual([]);
  });

  it("memory, then the pack, then the assistant (spec §4); only memory is strong", () => {
    const got = suggestLines(
      { amountCents: -9000 },
      { memory: mem({ strength: "strong", count: 4, total: 4, label: "Landscaping · Greenleaf Lawn" }), pack: { category: "utilities" }, assistant: { kind: "expense", category: "insurance" } },
    );
    expect(got.map((s) => [s.suggestedFrom, s.category, s.strength])).toEqual([
      ["same_payee", "landscaping", "strong"],
      ["pack", "utilities", "suggest"],
      ["assistant", "insurance", "suggest"],
    ]);
    expect(got[0]!.suggestedReason).toBe("Labelled Landscaping · Greenleaf Lawn 4 of 4 times");
    expect(got[1]!.suggestedReason).toBe("Usually Utilities for communities");
    expect(got[2]!.suggestedReason).toBe("The assistant's guess for a payee not seen before");
  });

  it("memory of the other direction, and a pack on money in, are left out", () => {
    expect(suggestLines({ amountCents: -9000 }, { memory: mem({ direction: "in", kind: "not_ours", category: null }) })).toEqual([]);
    expect(suggestLines({ amountCents: 9000 }, { pack: { category: "utilities" } })).toEqual([]);
    expect(suggestLines({ amountCents: 9000 }, { memory: mem({ direction: "in", kind: "bank_interest", category: "bank_interest" }) }).map((s) => s.kind)).toEqual(["bank_interest"]);
  });

  it("reads memory's reason as a person would", () => {
    expect(memoryReason({ count: 1, total: 1, correctedOn: null })).toBe("Labelled this way once before");
    expect(memoryReason({ count: 3, total: 5, correctedOn: "2026-12-02" })).toBe("Labelled this way 3 of 5 times, changed on 2 Dec");
  });

  it("a paired transfer comes before a dues match", () => {
    expect(suggestLines({ amountCents: 38000 }, { pairRowId: "r9", dues: [{ unitId: "u1", cents: 38000 }] }).map((s) => s.suggestedFrom)).toEqual(["pairing", "dues_amount"]);
  });
});

describe("§5's income keys", () => {
  it("each maps to an income group", () => {
    expect(PAST_INCOME.map((k) => k.key)).toEqual([...PAST_INCOME_KEYS]);
    const groups = new Set(INCOME_GROUPS.map((g) => g.key));
    expect(PAST_INCOME.every((k) => groups.has(k.group))).toBe(true);
    expect(PAST_INCOME.map((k) => [k.key, k.label, k.group])).toEqual([
      ["dues", "Dues", "dues"],
      ["assessment", "Assessments", "assessments"],
      ["late_fee", "Late fees", "fees"],
      ["bank_interest", "Interest earned", "other"],
      ["other_income", "Other income", "other"],
    ]);
    expect(pastIncomeGroupOf("nope")).toBe("other");
  });
});
