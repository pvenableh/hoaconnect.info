import { describe, expect, it } from "vitest";
import { planPosting, type DeriveInput, type StoredEntry } from "#core/shared/ledger/books/derive";
import { deriveAll } from "#core/shared/ledger/books/derive-more";
import { openingCashByFund, type OpeningRows } from "#core/shared/ledger/books/derive-opening";
import type { DraftEntry } from "#core/shared/ledger/books/draft";
import { c, expectBalanced } from "./helpers";

const input = (over: Partial<DeriveInput> = {}): DeriveInput => ({
  operatingFund: "OP",
  today: "2026-06-20",
  mode: "test",
  bankAccounts: [
    { id: "OPB", fund: "OP", receives_payments: true },
    { id: "RSB", fund: "RS" },
  ],
  charges: [],
  transactions: [],
  allocations: [],
  expenses: [],
  transfers: [],
  deposits: [],
  ...over,
});

const store = (entries: DraftEntry[]): StoredEntry[] => entries.map((e, i) => ({ id: `s${i}`, source_key: e.source_key, kind: e.kind, period: e.period, reverses: null, lines: e.lines }));

/** Net lines by fund, account and charge: what the books say after the entries are written. */
const net = (entries: ReadonlyArray<{ lines: ReadonlyArray<{ fund: string; account: string; amount_cents: number; charge?: string | null; member?: string | null }> }>) => {
  const m = new Map<string, number>();
  for (const e of entries) for (const l of e.lines) m.set(`${l.fund}|${l.account}|${l.charge ?? ""}|${l.member ?? ""}`, (m.get(`${l.fund}|${l.account}|${l.charge ?? ""}|${l.member ?? ""}`) ?? 0) + l.amount_cents);
  return Object.fromEntries([...m].filter(([, v]) => v !== 0).sort(([a], [b]) => a.localeCompare(b)));
};

/** Before and after states through the writer: stored + what it writes must net to what the after state derives. */
function proves(before: { input: DeriveInput; rows: OpeningRows }, after: { input: DeriveInput; rows: OpeningRows }) {
  const b = deriveAll(before.input, { opening: before.rows });
  const a = deriveAll(after.input, { opening: after.rows });
  expect(b.gaps).toEqual([]);
  expect(a.gaps).toEqual([]);
  const stored = store(planPosting(b.entries, [], { today: "2026-06-20" }).write);
  const plan = planPosting(a.entries, stored, { today: "2026-06-20", reverseMissing: true });
  const written = [...stored.map((s) => ({ lines: s.lines })), ...plan.write];
  expect(net(written)).toEqual(net(a.entries));
  plan.write.forEach((e) => expectBalanced(e));
  return { before: b, after: a, plan };
}

const dues = (over: Record<string, unknown> = {}) => ({ id: "ch1", status: "open", member: "m1", unit: "u1", fund: "OP", amount: 340, due_date: "2026-05-01", request_type: "monthly_dues", ...over });

describe("L28 — the opening entry", () => {
  const opening = (over: Record<string, unknown> = {}) => ({
    id: "bo1",
    state: "open",
    statement_lines: [
      { bankAccountId: "OPB", label: "OPB", endingCents: c(15000), unclearedCents: 0, inTransitCents: 0 },
      { bankAccountId: "RSB", label: "RSB", endingCents: c(40000), unclearedCents: 0, inTransitCents: 0 },
    ],
    fund_lines: [
      { fundId: "OP", cents: c(12000) },
      { fundId: "RS", cents: c(40000) },
      { fundId: "SA", cents: c(3000) },
    ],
    under_review_opening: 0,
    ...over,
  });
  const funds = ["OP", "RS", "SA"].map((id) => ({ id, status: "active", opening_balance_date: "2026-01-01", date_created: "2025-01-01" }));
  const owner = (id: string, over: Record<string, unknown> = {}) => ({
    id, kind: "owner", status: "posted", member: "m3", unit: "u3", amount: 1500, fees_amount: 0, posted_at: "2025-12-31T15:00:00Z", ...over,
  });
  const rows = (over: Partial<OpeningRows> = {}): OpeningRows => ({
    booksStartDate: "2026-01-01",
    timezone: "America/New_York",
    opening: opening(),
    funds,
    adjustments: [owner("oa1"), owner("oa2", { member: "m4", amount: -200 })],
    sourceCharges: [{ id: "ob1", source: "opening", source_id: "oa1", member: "m3", unit: "u3", fund: "OP", amount: 1500, due_date: "2025-12-31", request_type: "balance_forward", status: "active" }],
    ...over,
  });

  it("is the spec's example: banks, G3 for SA's cash in OPB, owners owe and credits, 3000 the rest", () => {
    const r = deriveAll(input(), { opening: rows() });
    expect(r.gaps).toEqual([]);
    const e = r.entries.find((x) => x.rule === "L28")!;
    expect(e).toMatchObject({ kind: "opening", entry_date: "2026-01-01", source_key: "L28:books_openings:bo1" });
    expect(net([e])).toEqual({
      "OP|1000||": c(15000),
      "OP|1100|ob1|m3": c(1500),
      "OP|2100||m4": -c(200),
      "OP|2200||": -c(3000),
      "OP|3000||": -c(13300),
      "RS|1000||": c(40000),
      "RS|3000||": -c(40000),
      "SA|1200||": c(3000),
      "SA|3000||": -c(3000),
    });
    expectBalanced(e);
  });

  it("gives R-L7 each fund's cash, equal to its entered opening", () => {
    const e = deriveAll(input(), { opening: rows() }).entries;
    expect([...openingCashByFund(e)].sort()).toEqual([["OP", c(12000)], ["RS", c(40000)], ["SA", c(3000)]]);
  });

  it("is a gap, not a guess, while the opening under review is not zero", () => {
    const r = deriveAll(input(), { opening: rows({ opening: opening({ fund_lines: [{ fundId: "OP", cents: c(10000) }, { fundId: "RS", cents: c(40000) }] }) }) });
    expect(r.entries.some((x) => x.rule === "L28")).toBe(false);
    expect(r.gaps).toEqual([expect.objectContaining({ rule: "L28", message: expect.stringContaining("under review") })]);
  });

  it("posts nothing before the books are open or before the start day", () => {
    expect(deriveAll(input(), { opening: rows({ opening: opening({ state: "draft" }) }) }).entries).toEqual([]);
    expect(deriveAll(input({ today: "2025-12-01" }), { opening: rows() }).entries).toEqual([]);
  });
});

describe("L29 — an opening balance corrected later", () => {
  const base: OpeningRows = {
    booksStartDate: "2026-01-01",
    opening: { id: "bo1", state: "open", statement_lines: [], fund_lines: [], under_review_opening: 0 },
    funds: [{ id: "OP", status: "active", opening_balance_date: "2026-01-01", date_created: "2025-01-01" }],
    approvals: [{ id: "ap1", kind: "opening", state: "approved", decided_at: "2026-03-10T15:00:00Z" }],
    adjustments: [
      { id: "oa1", kind: "owner", status: "posted", member: "m3", unit: "u3", amount: 500, fees_amount: 25, approval: "ap1", posted_at: "2026-03-10T15:00:01Z" },
      { id: "oa2", kind: "owner", status: "posted", member: "m4", unit: "u4", amount: -40, fees_amount: 0, approval: "ap1", posted_at: "2026-03-10T15:00:01Z" },
      { id: "oa3", kind: "fund", status: "posted", fund: "OP", amount: 100, approval: "ap1", posted_at: "2026-03-10T15:00:01Z" },
    ],
    sourceCharges: [
      { id: "ob1", source: "opening", source_id: "oa1", member: "m3", unit: "u3", fund: "OP", amount: 500, due_date: "2026-03-10", request_type: "balance_forward", status: "active", metadata: { part: "assessments" } },
      { id: "ob2", source: "opening", source_id: "oa1", member: "m3", unit: "u3", fund: "OP", amount: 25, due_date: "2026-03-10", request_type: "balance_forward", status: "active", metadata: { part: "fees" } },
    ],
    memos: [{ id: "tx1", member: "m4", amount: 40, status: "succeeded", stripe_payment_intent_id: "opening_oa2", received_on: "2026-03-10" }],
  };

  it("owes and credits go against 3000 on the decision day; fund adjustments are listed as gaps", () => {
    const inp = input({
      transactions: [{ id: "tx1", status: "succeeded", method: "credit_memo", received_on: "2026-03-10", origin: "app" }],
      allocations: [{ id: "a1", kind: "credit", amount: 40, date: "2026-03-10", transaction: "tx1", fund: "OP", member: "m4" }],
    });
    const r = deriveAll(inp, { opening: base });
    const l29 = r.entries.filter((e) => e.rule === "L29");
    expect(l29.map((e) => [e.source_key, e.entry_date])).toEqual([["L29:opening_adjustments:oa1", "2026-03-10"], ["L29:opening_adjustments:oa2", "2026-03-10"]]);
    expect(net([l29[0]!])).toEqual({ "OP|1100|ob1|m3": c(500), "OP|1100|ob2|m3": c(25), "OP|3000||": -c(525) });
    expect(net([l29[1]!])).toEqual({ "OP|2100||m4": -c(40), "OP|3000||": c(40) });
    // The core pass's L14 for the opening credit (a waiver, 4900) is gone.
    expect(r.entries.some((e) => e.rule === "L14")).toBe(false);
    expect(r.gaps).toEqual([expect.objectContaining({ rule: "L29", source: "opening_adjustments/oa3" })]);
    l29.forEach((e) => expectBalanced(e));
  });
});

describe("L15 — a charge waived", () => {
  const rows = (over: Partial<OpeningRows> = {}): OpeningRows => ({ approvals: [], ...over });

  it("a part of it: L1 posts the gross, L15 takes the cut, the net is what is still owed", () => {
    const before = { input: input({ charges: [dues()] }), rows: rows() };
    const after = {
      input: input({ charges: [dues({ amount: 315 })] }),
      rows: rows({ approvals: [{ id: "ap2", kind: "waive", state: "approved", charge: "ch1", amount: 25, decided_at: "2026-05-20T15:00:00Z" }] }),
    };
    const r = proves(before, after);
    const l1 = r.after.entries.find((e) => e.rule === "L1")!;
    expect(net([l1])).toEqual({ "OP|1100|ch1|m1": c(340), "OP|4000||": -c(340) });
    expect(net(r.after.entries.filter((e) => e.rule === "L15"))).toEqual({ "OP|4900||": c(25), "OP|1100|ch1|m1": -c(25) });
    expect(r.after.entries.find((e) => e.rule === "L15")!.entry_date).toBe("2026-05-20");
    expect(r.plan.write.filter((e) => e.kind === "reversal")).toEqual([]);
  });

  it("the whole of it (the charge is cancelled): its L1 and the L15 both post, nothing is left owed", () => {
    const r = proves(
      { input: input({ charges: [dues()] }), rows: rows() },
      { input: input({ charges: [dues({ status: "canceled" })] }), rows: rows({ approvals: [{ id: "ap3", kind: "waive", state: "approved", charge: "ch1", decided_at: "2026-05-20T15:00:00Z" }] }) },
    );
    expect(net(r.after.entries)).toEqual({ "OP|4000||": -c(340), "OP|4900||": c(340) });
    expect(r.after.entries.map((e) => e.rule).sort()).toEqual(["L1", "L15"]);
  });

  it("a waiver decided before the charge falls due is dated its due day, and posts nothing while it is in the future", () => {
    const w = { id: "ap4", kind: "waive", state: "approved", charge: "ch1", amount: 25, decided_at: "2026-04-01T15:00:00Z" };
    const ch = dues({ amount: 315, due_date: "2026-05-16", request_type: "late_fee" });
    expect(deriveAll(input({ charges: [ch] }), { opening: rows({ approvals: [w] }) }).entries.find((e) => e.rule === "L15")!.entry_date).toBe("2026-05-16");
    const future = deriveAll(input({ charges: [{ ...ch, due_date: "2026-07-01" }] }), { opening: rows({ approvals: [w] }) });
    expect(future.entries).toEqual([]);
  });

  it("a pending or rejected waiver changes nothing", () => {
    const r = deriveAll(input({ charges: [dues()] }), { opening: rows({ approvals: [{ id: "ap5", kind: "waive", state: "rejected", charge: "ch1", amount: 25, decided_at: "2026-05-20T15:00:00Z" }] }) });
    expect(r.entries.map((e) => e.rule)).toEqual(["L1"]);
  });
});

describe("L16 and L17 — cancelled and corrected charges are derived from their state", () => {
  it("L16: a charge cancelled after it fell due nets to nothing", () => {
    const r = proves({ input: input({ charges: [dues()] }), rows: {} }, { input: input({ charges: [dues({ status: "canceled" })] }), rows: {} });
    expect(net(r.before.entries)).not.toEqual({});
    expect(r.after.entries).toEqual([]);
    expect(r.plan.write).toHaveLength(1);
    expect(r.plan.write[0]).toMatchObject({ kind: "reversal" });
  });

  it("L17: a $340 OP charge moved to RS at $300 nets to the new L1 alone", () => {
    const r = proves({ input: input({ charges: [dues()] }), rows: {} }, { input: input({ charges: [dues({ fund: "RS", amount: 300 })] }), rows: {} });
    expect(net([...store(r.before.entries).map((s) => ({ lines: s.lines })), ...r.plan.write])).toEqual({ "RS|1100|ch1|m1": c(300), "RS|4000||": -c(300) });
    expect(r.plan.write.map((e) => e.source_key)).toEqual(["rev:L1:payment_requests:ch1:1", "L1:payment_requests:ch1~1"]);
  });

  it("L17 before the charge falls due posts nothing", () => {
    const r = proves({ input: input({ charges: [dues({ due_date: "2026-08-01" })] }), rows: {} }, { input: input({ charges: [dues({ due_date: "2026-08-01", amount: 300 })] }), rows: {} });
    expect(r.plan.write).toEqual([]);
  });
});

describe("L27 — charges moved into a payment plan", () => {
  const plan = { id: "pl1", member: "m1", unit: "u1", approval: null, approved_at: "2026-06-10T04:00:00Z", moved: [{ charge: "old1", fund: "OP", cents: c(600), amount_before: 600 }] };
  const instalment = (n: number, over: Record<string, unknown> = {}) => ({
    id: `in${n}`, source: "plan", source_id: "pl1", member: "m1", unit: "u1", fund: "OP", amount: 100, due_date: `2026-0${6 + Math.floor(n / 2)}-04`, request_type: "assessment", status: "active", ...over,
  });
  const six = [1, 2, 3, 4, 5, 6].map((n) => instalment(n));
  const old = { id: "old1", status: "canceled", member: "m1", unit: "u1", fund: "OP", amount: 600, due_date: "2026-03-01", request_type: "assessment" };

  it("the old charge's L1 at gross, then Dr the instalments and Cr the old charge, no income", () => {
    const r = deriveAll(input({ charges: [old, ...six.map((s) => ({ ...s, source: "plan" }))] }), { opening: { plans: [plan], sourceCharges: six } });
    expect(r.gaps).toEqual([]);
    const l27 = r.entries.find((e) => e.rule === "L27")!;
    expect(l27).toMatchObject({ entry_date: "2026-06-10", source_key: "L27:money_approvals:pl1" });
    expect(l27.lines.filter((l) => l.amount_cents > 0)).toHaveLength(6);
    expect(net([l27])).toEqual({ "OP|1100|in1|m1": c(100), "OP|1100|in2|m1": c(100), "OP|1100|in3|m1": c(100), "OP|1100|in4|m1": c(100), "OP|1100|in5|m1": c(100), "OP|1100|in6|m1": c(100), "OP|1100|old1|m1": -c(600) });
    expect(net(r.entries.filter((e) => e.rule === "L2"))).toEqual({ "OP|1100|old1|m1": c(600), "OP|4010||": -c(600) });
    // Nothing is owed on the old charge, 600 on the instalments, income unchanged.
    expect(net(r.entries)["OP|1100|old1|m1"]).toBeUndefined();
    expectBalanced(l27);
  });

  it("an old charge part paid is lowered, not cancelled: the gross is still what L1 posts", () => {
    const lowered = { ...old, status: "paid", amount: 200 };
    const p = { ...plan, moved: [{ charge: "old1", fund: "OP", cents: c(400), amount_before: 600 }] };
    const rows = six.slice(0, 4);
    const r = deriveAll(input({ charges: [lowered] }), { opening: { plans: [p], sourceCharges: rows } });
    expect(net(r.entries.filter((e) => e.rule === "L2"))).toEqual({ "OP|1100|old1|m1": c(600), "OP|4010||": -c(600) });
    expect(net(r.entries.filter((e) => e.rule === "L27"))["OP|1100|old1|m1"]).toBe(-c(400));
  });

  it("is a gap when the instalment charges are not made yet, and is skipped when the plan was never approved", () => {
    expect(deriveAll(input({ charges: [old] }), { opening: { plans: [plan], sourceCharges: [] } }).gaps).toEqual([expect.objectContaining({ rule: "L27" })]);
    expect(deriveAll(input({ charges: [old] }), { opening: { plans: [{ ...plan, approved_at: null }] } }).entries).toEqual([]);
  });

  it("an instalment waived later is an L15, not a second L27", () => {
    const w = { id: "ap9", kind: "waive", state: "approved", charge: "in1", decided_at: "2026-06-18T15:00:00Z" };
    const r = deriveAll(input({ charges: [old] }), { opening: { plans: [plan], sourceCharges: [{ ...six[0]!, status: "canceled" }, ...six.slice(1)], approvals: [w] } });
    expect(r.gaps).toEqual([]);
    expect(net(r.entries.filter((e) => e.rule === "L15"))).toEqual({ "OP|4900||": c(100), "OP|1100|in1|m1": -c(100) });
  });
});

describe("L35 — interest taken back from an owner", () => {
  const memoTx = { id: "tx7", status: "succeeded", method: "credit_memo", received_on: "2026-05-22", origin: "app" };
  const alloc = { id: "a7", kind: "credit", amount: 6, date: "2026-05-22", transaction: "tx7", fund: "OP", member: "m1" };
  const memo = (status: string) => ({ id: "tx7", member: "m1", amount: 6, status, stripe_payment_intent_id: "interest_back_tx6", received_on: "2026-05-22" });

  it("Dr 4900, Cr 2100 in Operating, and the core pass's L14 for the memo is gone", () => {
    const r = deriveAll(input({ transactions: [memoTx], allocations: [alloc] }), { opening: { memos: [memo("succeeded")] } });
    expect(r.entries.map((e) => e.rule)).toEqual(["L35"]);
    expect(net(r.entries)).toEqual({ "OP|4900||": c(6), "OP|2100||m1": -c(6) });
    expect(r.entries[0]!.entry_date).toBe("2026-05-22");
  });

  it("undone (the memo is refunded): its entry goes and the writer reverses it", () => {
    const after = { input: input({ transactions: [{ ...memoTx, status: "refunded" }], allocations: [alloc] }), rows: { memos: [memo("refunded")] } };
    const r = proves({ input: input({ transactions: [memoTx], allocations: [alloc] }), rows: { memos: [memo("succeeded")] } }, after);
    expect(r.after.entries).toEqual([]);
    expect(r.plan.write).toHaveLength(1);
  });
});
