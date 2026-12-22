/**
 * The lock at every write site (docs/spec-month-close.md §3.2; spec-fund-ledger §1 rule 6, §2 invariants;
 * plan calls 15 and 21; package C.2). Made-up ids only.
 *
 * Every money write site posts through ONE funnel: `postLedger` (core/server/utils/ledger-writer.ts) →
 * `deriveAll` → `planPosting(place: applyLockedMonths)` → `saveDrafts`, which refuses any draft dated in a
 * signed-off month (or a month of a closed fiscal year) except an adjusting entry, or the closing entry, in a
 * year that is not closed. Nothing else creates `ledger_entries` or `ledger_lines` (grep of createItem/createItems
 * across core, scripts and tests, 2026-12-22): only `saveDrafts`; `scripts/ledger-rebuild.ts` deletes open-month
 * rows and then calls `saveDrafts`, and now refuses before deleting (assertDraftsMaySave).
 *
 * Sites that call the funnel (grep `postLedgerFor(` / `postLedger(`, 2026-12-22):
 *   core/server/api/org/bank/matches/{deposit,transfer}.{post,delete}.ts; org/expenses/[id].{patch,delete}.ts,
 *   [id]/pay.post.ts, [id]/void.post.ts; org/funds/assessments/index.post.ts, sweep/moved.post.ts,
 *   transfers/[id]/{done,void}.post.ts; org/money/approvals/[id]/decide.post.ts; org/money/charges/{index,bulk}.post.ts,
 *   [id].patch.ts, [id]/withdraw.post.ts; org/receivables/deposits/[id].patch.ts; core/server/utils/allocations.ts
 *   (allocateTransaction: Stripe and offline payments), bank-row-deposit.ts, bank-row-expense.ts,
 *   money-approvals.ts (resettleCommunity); scripts/billing-worker.ts (once per community per run).
 * Every other site that changes money the ledger reads now posts too, after its own money write, through
 * `postLedgerSafely(orgId)` (request code, core/server/utils/ledger-post.ts) or `postLedgerLogged(client, orgId)`
 * (scripts and crons, ledger-writer.ts): Stripe webhook refunds/returns/disputes/payouts/fee fill (one post per
 * event, before it is marked done), payments assign/edit/reverse/record (unidentified path too), interest charges
 * (interest-to-date.ts), money/setup/change, bank/matches/payout.{post,delete}, money/payouts/[id].get itemise,
 * route-payouts cron and script, restate-stripe-fee, sync-stripe-payouts, backfill-payment-allocations,
 * funds/{index.post,[id].patch,close-out.post}, the Plaid bank sync (bank/sync.ts), bank/transactions/[id].patch,
 * past-books same-as and row labels (past-lines.ts), money/opening/{open.post,index.put}, the approvals settle
 * cron, and money/fines/index.post. A failed post never loses the money write: it is logged and the next post
 * (which derives everything from the money rows) or a rebuild picks it up. The "wired" test below keeps the list honest.
 *
 * Each test below takes the events one survey group writes, dates them in a month that is then signed off,
 * and proves: (1) the funnel books each on the first day of the earliest open month with `corrects_period`
 * naming the locked month, never inside it; (2) a draft dated inside the locked month is refused by the save.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { planPosting, type DeriveInput, type StoredEntry } from "#core/shared/ledger/books/derive";
import { deriveAll, type MoreRows } from "#core/shared/ledger/books/derive-more";
import { applyLockedMonths, makeEntry, nextPeriod, type DraftEntry } from "#core/shared/ledger/books/draft";
import { ledgerScope } from "#core/shared/ledger/books/scope";
import { assertDraftsMaySave, fiscalYearOpenOn, lockedPeriodsOf, saveDrafts } from "#core/server/utils/ledger-writer";
import { c, expectBalanced } from "./helpers";

const input = (over: Partial<DeriveInput> = {}): DeriveInput => ({
  operatingFund: "OP",
  today: "2026-09-05",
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
const dues = (id: string, due: string, over: Record<string, unknown> = {}) => ({ id, status: "open", member: "m1", unit: "u1", fund: "OP", amount: 340, due_date: due, request_type: "monthly_dues", ...over });
const pay = (id: string, kind: string, amount: number, fund: string, charge: string | null, date: string, tx: string, over: Record<string, unknown> = {}) => ({
  id, kind, amount, date, transaction: tx, payment_request: charge, fund, member: "m1", ...over,
});
const online = (over: Record<string, unknown> = {}) => ({ id: "to", status: "succeeded", method: "online", received_on: "2026-06-05", convenience_fee: 3, stripe_fee: 2.3, ...over });
const onlineAllocs = [pay("ao1", "payment", 340, "OP", "cOP", "2026-06-05", "to")];
const cOP = dues("cOP", "2026-06-01");

/** The earliest open month after `p`. */
const firstOpenAfter = (p: string, locked: ReadonlySet<string>) => {
  let n = nextPeriod(p);
  while (locked.has(n)) n = nextPeriod(n);
  return n;
};

/**
 * Derive a group's events, sign off every month they fall in (plus `extraLocked`), post through the funnel's
 * planning step, and check each written entry: never in a locked month; re-dated to the 1st of the earliest
 * open month naming the month it corrects. Then prove the save itself refuses the same drafts undated.
 */
async function walk(rules: string[], i: DeriveInput, more: MoreRows = {}, extraLocked: string[] = []) {
  const derived = deriveAll(i, more);
  expect(derived.gaps).toEqual([]);
  const mine = derived.entries.filter((e) => rules.includes(e.rule));
  expect([...new Set(mine.map((e) => e.rule))].sort()).toEqual([...rules].sort());
  const locked = new Set([...mine.map((e) => e.period), ...extraLocked]);

  const plan = planPosting(derived.entries, [], { today: i.today, reverseMissing: true, place: (e) => applyLockedMonths(e, locked) });
  for (const d of mine) {
    const w = plan.write.find((x) => x.source_key === d.source_key)!;
    const open = firstOpenAfter(d.period, locked);
    expect({ key: w.source_key, entry_date: w.entry_date, period: w.period, corrects_period: w.corrects_period }).toEqual({
      key: d.source_key,
      entry_date: `${open}-01`,
      period: open,
      corrects_period: d.period,
    });
    expect(w.lines).toEqual(d.lines); // same money, only the day moves
    expectBalanced(w);
  }
  for (const w of plan.write) expect(locked.has(w.period)).toBe(false);
  // The whole plan saves; the natural-dated drafts are refused by the save, which writes nothing.
  expect(() => assertDraftsMaySave(plan.write, locked)).not.toThrow();
  const client = { request: vi.fn(async () => ({ id: "x" })) };
  for (const d of mine) {
    await expect(saveDrafts(client, "org-1", [d], { locked })).rejects.toThrow(/is signed off/);
  }
  expect(client.request).not.toHaveBeenCalled();
  return { derived, plan, locked };
}

describe("the lock at every survey group of write sites", () => {
  it("Charges (survey 1–39: billing run, charges index/bulk/patch/withdraw, assessments, fines): L1, L2, L3 and L15 waivers", async () => {
    await walk(
      ["L1", "L2", "L3", "L15"],
      input({
        charges: [
          dues("ch1", "2026-06-01", { amount: 315 }),
          dues("ch2", "2026-06-15", { request_type: "assessment" }),
          dues("ch3", "2026-06-16", { request_type: "late_fee", amount: 25 }),
        ],
      }),
      { opening: { approvals: [{ id: "ap2", kind: "waive", state: "approved", charge: "ch1", amount: 25, decided_at: "2026-06-20T15:00:00Z" }] } },
    );
  });

  it("Payments and allocations (survey 40–75: allocateTransaction for online, check, Zelle; credit held and applied): L4, L5, L7, L9", async () => {
    await walk(
      ["L4", "L5", "L7", "L9"],
      input({
        charges: [cOP, dues("cRS", "2026-06-01", { fund: "RS", amount: 60 }), dues("c3", "2026-06-01", { amount: 100 })],
        transactions: [online(), { id: "tz", status: "succeeded", method: "zelle", received_on: "2026-06-10" }, { id: "tc", status: "succeeded", method: "check", received_on: "2026-06-11" }],
        allocations: [
          ...onlineAllocs,
          pay("az", "payment", 60, "RS", "cRS", "2026-06-10", "tz"),
          pay("ac", "credit", 100, "OP", null, "2026-06-11", "tc"),
          pay("u1", "credit_applied", 100, "OP", "c3", "2026-06-12", "tc"),
          pay("u2", "credit_applied", -100, "OP", null, "2026-06-12", "tc"),
        ],
      }),
      { payments: {} },
    );
  });

  it("Refunds, returns, disputes (survey 76–90: Stripe refunds, in-app refunds, dispute opened): L11, L13", async () => {
    const refund = (id: string, amount: number, date: string, ref: string) => ({ ...pay(id, "refund", -amount, "OP", "cOP", date, "to"), refund_ref: ref });
    await walk(["L11"], input({ charges: [cOP], transactions: [online()], allocations: [...onlineAllocs, refund("r1", 340, "2026-06-12", "re_1")] }), {
      payments: { transactions: [{ id: "to", fee_refunded: 3 }] },
    });
    await walk(["L13"], input({ charges: [cOP], transactions: [online({ convenience_fee: 0, stripe_fee: 0 })], allocations: onlineAllocs }), {
      payments: { transactions: [{ id: "to", disputed: "open" }], disputes: [{ transaction: "to", opened_on: "2026-06-15", closed_on: null, fee_cents: 1500 }] },
    });
  });

  it("Stripe payouts and fees (survey 91–105: payout paid, itemised, routed): L10", async () => {
    await walk(["L10"], input({ charges: [cOP], transactions: [online()], allocations: onlineAllocs }), {
      payments: { transactions: [{ id: "to", payout: "p1" }], payouts: [{ id: "p1", status: "paid", arrival_date: "2026-06-08", bank_account: "OPB", amount: 340.7, livemode: false }] },
    });
  });

  it("Expenses (survey 106–119: pay, patch, void, bank-row expense): L18", async () => {
    await walk(["L18"], input({ expenses: [{ id: "e1", status: "paid", category: "insurance", fund: "OP", amount: 500, paid_date: "2026-06-02" }] }));
  });

  it("Transfers and loans (survey 120–143: transfer done, sweep moved, bank move, loan): L20, L21, L22", async () => {
    await walk(
      ["L20", "L21", "L22"],
      input({
        transfers: [
          { id: "x1", status: "done", kind: "fund_move", from_fund: "OP", to_fund: "RS", amount: 200, date: "2026-06-12" },
          { id: "x2", status: "done", kind: "bank_move", from_fund: "RS", to_fund: "RS", amount: 50, date: "2026-06-13", from_account: "OPB", to_account: "RSB" },
          { id: "x3", status: "done", kind: "fund_move", from_fund: "RS", to_fund: "OP", amount: 2000, date: "2026-06-05", is_loan: true, from_account: "RSB", to_account: "OPB" },
        ],
      }),
      { bank: {} },
    );
  });

  it("Bank matching and rows (survey 144–168: deposit closed, unidentified money, interest from the feed): L6, L23, L24", async () => {
    await walk(
      ["L6", "L23", "L24"],
      input({
        charges: [cOP],
        transactions: [
          { id: "tk", status: "succeeded", method: "check", received_on: "2026-06-08", deposit: "d1" },
          { id: "tu", status: "succeeded", method: "other", received_on: "2026-06-03", unidentified: true },
        ],
        allocations: [pay("ak", "payment", 340, "OP", "cOP", "2026-06-08", "tk")],
        deposits: [{ id: "d1", status: "closed", deposit_date: "2026-06-09", bank_account: "OPB" }],
      }),
      {
        payments: { transactions: [{ id: "tu", amount: 250, dedupe_key: "bank_row:br1" }], bankRows: [{ id: "br1", account: "OPB", date: "2026-06-03" }] },
        bank: { rows: [{ id: "r9", account: "RSB", amount: 18, date: "2026-06-30", match_kind: "none", source: "plaid" }], lines: [{ id: "l9", row: "r9", kind: "bank_interest", amount: 18 }] },
      },
    );
  });

  it("Opening balances and past books (survey 169–194: opening approved later, payment plans): L29, L27", async () => {
    await walk(
      ["L29"],
      input(),
      {
        opening: {
          booksStartDate: "2026-01-01",
          opening: { id: "bo1", state: "open", statement_lines: [], fund_lines: [], under_review_opening: 0 },
          funds: [{ id: "OP", status: "active", opening_balance_date: "2026-01-01", date_created: "2025-01-01" }],
          approvals: [{ id: "ap1", kind: "opening", state: "approved", decided_at: "2026-06-10T15:00:00Z" }],
          adjustments: [{ id: "oa1", kind: "owner", status: "posted", member: "m3", unit: "u3", amount: 500, fees_amount: 0, approval: "ap1", posted_at: "2026-06-10T15:00:01Z" }],
          sourceCharges: [{ id: "ob1", source: "opening", source_id: "oa1", member: "m3", unit: "u3", fund: "OP", amount: 500, due_date: "2026-06-10", request_type: "balance_forward", status: "active" }],
        },
      },
    );
  });

  it("Scripts and crons (survey 206–215: billing worker charges and late fees, route payouts, bank sync): two months locked in a row skip to the next open one", async () => {
    const { plan } = await walk(
      ["L1", "L3", "L24"],
      input({ charges: [dues("w1", "2026-06-01"), dues("w2", "2026-06-16", { request_type: "late_fee", amount: 25 })] }),
      { bank: { rows: [{ id: "r1", account: "OPB", amount: 4, date: "2026-06-30", match_kind: "none", source: "plaid" }], lines: [{ id: "l1", row: "r1", kind: "bank_interest", amount: 4 }] } },
      ["2026-07"],
    );
    expect(plan.write.every((w) => w.entry_date === "2026-08-01" && w.corrects_period === "2026-06")).toBe(true);
  });

  it("Stripe webhook (survey 40–105 via webhook.post.ts: payment settled, refund, payout): outside writes are never refused, only re-dated", async () => {
    const refund = { ...pay("r1", "refund", -340, "OP", "cOP", "2026-06-12", "to"), refund_ref: "re_1" };
    await walk(["L4", "L10", "L11"], input({ charges: [cOP], transactions: [online()], allocations: [...onlineAllocs, refund] }), {
      payments: {
        transactions: [{ id: "to", fee_refunded: 3, payout: "p1" }],
        payouts: [{ id: "p1", status: "paid", arrival_date: "2026-06-08", bank_account: "OPB", amount: 340.7, livemode: false }],
      },
    });
  });

  it("QuickBooks mirror (survey 195–205): a community whose books are kept elsewhere keeps no ledger, so nothing is written", () => {
    for (const payment_setup of ["quickbooks", "quickbooks_push", "other_system"]) expect(ledgerScope({ slug: "x", payment_setup }, "1").on).toBe(false);
    expect(ledgerScope({ slug: "605-lincoln" }, "1").on).toBe(false);
    expect(ledgerScope({ slug: "x", payment_setup: "hoa_connect" }, "1").on).toBe(true);
  });
});

describe("corrections to a source already posted in a month since signed off", () => {
  it("the reversal and the re-post land on the first day of the open month, naming the month they correct; the stored entry is untouched", () => {
    const before = deriveAll(input({ expenses: [{ id: "e1", status: "paid", category: "insurance", fund: "OP", amount: 500, paid_date: "2026-06-02" }] }));
    const stored: StoredEntry[] = before.entries.map((e, n) => ({ id: `s${n}`, source_key: e.source_key, kind: e.kind, period: e.period, lines: e.lines }));
    const after = deriveAll(input({ expenses: [{ id: "e1", status: "paid", category: "insurance", fund: "OP", amount: 450, paid_date: "2026-06-02" }] }));
    const locked = new Set(["2026-06"]);
    const plan = planPosting(after.entries, stored, { today: "2026-07-03", reverseMissing: true, place: (e) => applyLockedMonths(e, locked) });
    expect(plan.write.map((w) => [w.source_key, w.entry_date, w.corrects_period ?? null])).toEqual([
      ["rev:L18:payment_expenses:e1:1", "2026-07-01", "2026-06"],
      ["L18:payment_expenses:e1~1", "2026-07-01", "2026-06"],
    ]);
    expect(() => assertDraftsMaySave(plan.write, locked)).not.toThrow();
  });
});

describe("what the save refuses (spec-fund-ledger §2 invariants; plan call 21)", () => {
  const line = (fund: string, account: string, cents: number, extra = {}) => ({ fund, account, amount_cents: cents, ...extra }) as DraftEntry["lines"][number];
  const entry = (kind: DraftEntry["kind"], date: string) =>
    makeEntry({ rule: kind === "closing" ? "L34" : "L33", kind, source_collection: null, source_id: null, source_key: `${kind}:${date}`, entry_date: date, made_by: "board" }, [
      line("OP", "5000", c(10)),
      line("OP", "2000", -c(10)),
    ]);
  const locked = lockedPeriodsOf([{ period: "2026-06", state: "signed_off" }, { period: "2026-07", state: "checked" }]);
  const openYear = [{ fiscal_year: 2026, starts_on: "2026-01-01", ends_on: "2026-12-31", state: "open" }];
  const closedYear = [{ fiscal_year: 2026, starts_on: "2026-01-01", ends_on: "2026-12-31", state: "closed" }];

  it("only signed-off months are locked; a checked month still takes entries", () => {
    expect([...locked]).toEqual(["2026-06"]);
  });
  it("an adjusting entry may be dated in a signed-off month while its fiscal year is open, or no year is set up", () => {
    expect(() => assertDraftsMaySave([entry("adjusting", "2026-06-30")], locked, openYear)).not.toThrow();
    expect(() => assertDraftsMaySave([entry("adjusting", "2026-06-30")], locked, [])).not.toThrow();
  });
  it("once the fiscal year is closed (ledger_years.state), adjusting and closing entries are refused too", () => {
    expect(() => assertDraftsMaySave([entry("adjusting", "2026-06-30")], locked, closedYear)).toThrow(/is signed off/);
    expect(() => assertDraftsMaySave([entry("closing", "2026-06-30")], locked, closedYear)).toThrow(/is signed off/);
    expect(() => assertDraftsMaySave([entry("closing", "2026-06-30")], locked, openYear)).not.toThrow();
    expect(fiscalYearOpenOn("2026-06-30", closedYear)).toBe(false);
    expect(fiscalYearOpenOn("2027-01-02", closedYear)).toBe(true);
  });
  it("every month of a closed fiscal year is locked, signed off or not", () => {
    const all = lockedPeriodsOf([], closedYear);
    expect(all.size).toBe(12);
    expect(() => assertDraftsMaySave([entry("event", "2026-03-04")], all, closedYear)).toThrow(/2026-03 is signed off/);
    expect(applyLockedMonths(entry("event", "2026-03-04"), all)).toMatchObject({ entry_date: "2027-01-01", corrects_period: "2026-03" });
  });
  it("an event entry in a signed-off month is refused, even one whose stated period disagrees with its date", () => {
    expect(() => assertDraftsMaySave([entry("event", "2026-06-10")], locked)).toThrow(/2026-06 is signed off/);
    expect(() => assertDraftsMaySave([{ ...entry("event", "2026-06-10"), period: "2026-08" }], locked)).toThrow(/signed off|does not match/);
  });
});

describe("every money write site posts after its write, and a failed post never throws", () => {
  const SITES = [
    "core/server/api/stripe/webhook.post.ts",
    "core/server/api/org/payments/[id]/assign.post.ts",
    "core/server/api/org/payments/[id].patch.ts",
    "core/server/api/org/payments/[id]/reverse.post.ts",
    "core/server/api/org/payments/record.post.ts",
    "core/server/utils/interest-to-date.ts",
    "core/server/api/org/money/setup/change.post.ts",
    "core/server/api/org/bank/matches/payout.post.ts",
    "core/server/api/org/bank/matches/payout.delete.ts",
    "core/server/api/org/money/payouts/[id].get.ts",
    "core/server/api/money/route-payouts/run.ts",
    "core/server/api/org/funds/index.post.ts",
    "core/server/api/org/funds/[id].patch.ts",
    "core/server/api/org/funds/close-out.post.ts",
    "core/server/bank/sync.ts",
    "core/server/api/org/bank/transactions/[id].patch.ts",
    "core/server/utils/past-lines.ts",
    "core/server/api/org/past-books/accounts/[id]/same-as.post.ts",
    "core/server/api/org/money/opening/open.post.ts",
    "core/server/api/org/money/opening/index.put.ts",
    "core/server/api/money/approvals/settle.ts",
    "core/server/api/org/money/fines/index.post.ts",
    "scripts/route-payouts.ts",
    "scripts/restate-stripe-fee.ts",
    "scripts/sync-stripe-payouts.ts",
    "scripts/backfill-payment-allocations.ts",
  ];
  it.each(SITES)("%s posts the ledger", (file) => {
    const text = readFileSync(file, "utf8");
    expect(text).toMatch(/postLedger(Safely|Logged)\(/);
  });

  it("postLedgerLogged logs and returns null when the post fails, so the caller's money write stands", async () => {
    const { postLedgerLogged } = await import("#core/server/utils/ledger-writer");
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const prev = process.env.FUND_LEDGER;
    process.env.FUND_LEDGER = "1";
    try {
      const boom = { request: async () => { throw new Error("directus down"); } };
      await expect(postLedgerLogged(boom as never, "org-x")).resolves.toBeNull();
      expect(err).toHaveBeenCalledWith(expect.stringContaining("the next post or a rebuild will catch up"), expect.any(Error));
    } finally {
      if (prev === undefined) delete process.env.FUND_LEDGER;
      else process.env.FUND_LEDGER = prev;
      err.mockRestore();
    }
  });
});
