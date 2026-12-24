/**
 * Year-end adjustments and closing the year, the server half (docs/spec-month-close.md §5, §5.1, §6.1; package C.3).
 * An in-memory Directus stands in; made-up ids only.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query: any) => ({ op: "read", collection, query }),
  createItem: (collection: string, row: any) => ({ op: "create", collection, row }),
  createItems: (collection: string, rows: any[]) => ({ op: "createMany", collection, rows }),
  updateItem: (collection: string, id: string, patch: any) => ({ op: "update", collection, id, patch }),
}));

import { answerUnpaidBills, closeYear, decideAdjusting, markYearReady, withdrawYearReady, loadYearView, proposeAdjusting } from "#core/server/utils/year-close";
import { yearEndsInFuture } from "#core/shared/ledger/close/test-year-close";
import { CloseRefusal, loadCloseContext } from "#core/server/utils/month-close";
import { ACCOUNTING_WORDS } from "#core/shared/ledger/close/period";

type Db = Record<string, any[]>;
function directus(db: Db) {
  let n = 0;
  const ok = (row: any, filter: Record<string, any>): boolean =>
    Object.entries(filter).every(([k, v]) => {
      if (!v || typeof v !== "object") return true;
      const val = row[k] && typeof row[k] === "object" && "id" in row[k] ? row[k].id : row[k];
      if ("_eq" in v) return String(val) === String(v._eq);
      if ("_in" in v) return v._in.map(String).includes(String(val));
      if ("_null" in v) return v._null ? val == null : val != null;
      if ("_gte" in v || "_lte" in v) return (!("_gte" in v) || String(val) >= v._gte) && (!("_lte" in v) || String(val) <= v._lte);
      return true;
    });
  return {
    request: async (op: any) => {
      const rows = (db[op.collection] ??= []);
      if (op.op === "read") {
        const out = rows.filter((r) => ok(r, op.query.filter ?? {}));
        return op.query.limit > 0 ? out.slice(0, op.query.limit) : out;
      }
      if (op.op === "create") {
        const row = { id: `gen-${++n}`, ...op.row };
        rows.push(row);
        return row;
      }
      if (op.op === "update") {
        const row = rows.find((r) => r.id === op.id);
        Object.assign(row, op.patch);
        return row;
      }
      for (const r of op.rows) rows.push({ id: `gen-${++n}`, ...r });
      return [];
    },
  };
}

const ORG = "org-1";
const term = (title: string) => ({ title, status: "published", term_start: "2026-01-01", term_end: null });
const member = (id: string, titles: string[] = []) => ({ id, organization: ORG, user: `u-${id}`, status: "active", role: "r-owner", manager_permissions: null, board_member_terms: titles.map(term) });
const grant = (m: string, g: string) => ({ organization: ORG, holder_member: m, grant: g, ended_at: null });
const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);
const seed = (over: Partial<Db> = {}): Db => ({
  hoa_organizations: [{ id: ORG, slug: "test-condo", modules: { finance_level: "track" }, payment_setup: "hoa_connect", timezone: "America/New_York", books_start_date: "2026-01-01", fiscal_year_start_month: 1 }],
  hoa_members: [member("tre", ["treasurer"]), member("pres", ["president"]), member("dir", ["director"]), member("acct")],
  oversight_grants: [grant("tre", "adjust_approve"), grant("tre", "month_check"), grant("pres", "adjust_approve"), grant("pres", "month_signoff"), grant("dir", "adjust_approve"), grant("acct", "adjust_approve")],
  finance_funds: [{ id: "OP", organization: ORG, name: "Operating", kind: "operating" }, { id: "RS", organization: ORG, name: "Reserve", kind: "reserve" }],
  ledger_periods: months.slice(0, 11).map((p) => ({ id: `p-${p}`, organization: ORG, period: p, state: "signed_off", reopened: [] })),
  ledger_years: [],
  ledger_entries: [],
  ledger_lines: [],
  money_approvals: [],
  payment_expenses: [],
  ...over,
});
const NOW = new Date("2027-01-05T16:00:00Z");
const ctxFor = async (db: Db, user: string) => (await loadCloseContext(directus(db), ORG, `u-${user}`, { flag: "1", now: NOW }))!;
const refusal = async (p: Promise<unknown>) => {
  const e = await p.then(() => null, (x) => x);
  expect(e).toBeInstanceOf(CloseRefusal);
  expect(e.message).not.toMatch(ACCOUNTING_WORDS);
  return e as CloseRefusal;
};
const prepaid = { date: "2026-12-31", memo: "Insurance paid ahead", lines: [{ fund: "OP", account: "1300", debit_cents: 500000 }, { fund: "OP", account: "5000", credit_cents: 500000 }] };

describe("adjusting entries", () => {
  it("waits for a second person, never the author, then writes a balanced entry in a signed-off month, marked the board's", async () => {
    const db = seed();
    const c = directus(db);
    const { approval } = await proposeAdjusting(c, await ctxFor(db, "tre"), prepaid);
    expect(db.ledger_entries).toHaveLength(0);
    expect((await refusal(decideAdjusting(c, await ctxFor(db, "tre"), approval, "approve"))).message).toMatch(/different person/);
    expect((await decideAdjusting(c, await ctxFor(db, "pres"), approval, "approve")).state).toBe("approved");
    const [e] = db.ledger_entries!;
    expect(e).toMatchObject({ kind: "adjusting", rule: "L33", entry_date: "2026-12-31", made_by: "board", approval });
    expect(db.ledger_lines!.reduce((s, l) => s + l.amount_cents, 0)).toBe(0);
    expect(db.money_approvals![0]).toMatchObject({ state: "approved" });
    await refusal(decideAdjusting(c, await ctxFor(db, "dir"), approval, "approve")); // already settled
  });
  it("marks an outsider's entry as the accountant's", async () => {
    const db = seed();
    const c = directus(db);
    const { approval } = await proposeAdjusting(c, await ctxFor(db, "acct"), prepaid);
    await decideAdjusting(c, await ctxFor(db, "pres"), approval, "approve");
    expect(db.ledger_entries![0]!.made_by).toBe("accountant");
  });
  it("refuses a bank account, a member without the right, and a closed year", async () => {
    const db = seed();
    const c = directus(db);
    await refusal(proposeAdjusting(c, await ctxFor(db, "tre"), { ...prepaid, lines: [{ fund: "OP", account: "1000", debit_cents: 1 }, { fund: "OP", account: "5000", credit_cents: 1 }] }));
    expect((await refusal(proposeAdjusting(c, await ctxFor(db, "pres").then((x) => ({ ...x, actor: { ...x.actor!, grants: new Set<never>() } })), prepaid))).statusCode).toBe(403);
    db.ledger_years = [{ id: "y", organization: ORG, fiscal_year: 2026, starts_on: "2026-01-01", ends_on: "2026-12-31", state: "closed" }];
    await refusal(proposeAdjusting(c, await ctxFor(db, "tre"), prepaid));
  });
});

describe("what the Year End view offers a holder (S14)", () => {
  it("hides Approve from an outside accountant when only two people hold the right, and says why; the same rule the route applies", async () => {
    const db = seed({ oversight_grants: [grant("tre", "adjust_approve"), grant("acct", "adjust_approve")] });
    const c = directus(db);
    const { approval } = await proposeAdjusting(c, await ctxFor(db, "tre"), prepaid);
    const asAcct = (await loadYearView(c, await ctxFor(db, "acct"), "2026-12-31")).pending[0]!;
    expect(asAcct.decide.ok).toBe(false);
    expect(asAcct.decide.why).toMatch(/officer or board member/);
    expect((await refusal(decideAdjusting(c, await ctxFor(db, "acct"), approval, "approve"))).message).toBe(asAcct.decide.why);
    const asAuthor = (await loadYearView(c, await ctxFor(db, "tre"), "2026-12-31")).pending[0]!;
    expect(asAuthor).toMatchObject({ mine: true, decide: { ok: false } });
  });
  it("offers Approve to someone the route would let decide", async () => {
    const db = seed();
    const c = directus(db);
    await proposeAdjusting(c, await ctxFor(db, "tre"), prepaid);
    expect((await loadYearView(c, await ctxFor(db, "pres"), "2026-12-31")).pending[0]!.decide).toEqual({ ok: true, why: null });
  });
});

describe("a fiscal year that starts in July", () => {
  const julyDb = () => seed({
    hoa_organizations: [{ id: ORG, slug: "test-condo", modules: { finance_level: "track" }, payment_setup: "hoa_connect", timezone: "America/New_York", books_start_date: "2024-07-01", fiscal_year_start_month: 7 }],
    ledger_periods: ["2024-07", "2024-08", "2025-03", "2026-10"].map((p) => ({ id: `p-${p}`, organization: ORG, period: p, state: "signed_off", reopened: [] })),
  });
  it("names the year by the year it ends in, with its real dates, and lists fiscal years not calendar ones", async () => {
    const db = julyDb();
    const v = await loadYearView(directus(db), await ctxFor(db, "pres"), "2025-03-10");
    expect(v.fiscalStartMonth).toBe(7);
    expect(v.year).toMatchObject({ fiscal_year: 2025, starts_on: "2024-07-01", ends_on: "2025-06-30" });
    expect(v.months.map((m) => m.period)).toEqual(["2024-07", "2024-08", "2024-09", "2024-10", "2024-11", "2024-12", "2025-01", "2025-02", "2025-03", "2025-04", "2025-05", "2025-06"]);
    // books begin July 2024 (FY2025) and NOW is January 2027 (FY2027)
    expect(v.years).toEqual([2025, 2026, 2027]);
  });
  it("a year is not over until its own last day, not December 31", async () => {
    const db = julyDb();
    const v = await loadYearView(directus(db), await ctxFor(db, "pres"), "2026-12-31");
    expect(v.year).toMatchObject({ fiscal_year: 2027, ends_on: "2027-06-30" });
    expect(yearEndsInFuture(v.year.ends_on, "2027-01-05")).toBe(true);
    expect(yearEndsInFuture("2026-06-30", "2027-01-05")).toBe(false);
  });
});

describe("the board's unpaid bills", () => {
  it("records 'none' at once and lets the year close", async () => {
    const db = seed();
    await answerUnpaidBills(directus(db), await ctxFor(db, "tre"), "2026-12-31", { kind: "none" });
    expect((await loadYearView(directus(db), await ctxFor(db, "tre"), "2026-12-31")).unpaidBills).toBe("none");
  });
  it("books bills in the year they belong to once a second person approves, and marks them to reverse", async () => {
    const db = seed({ payment_expenses: [{ id: "x1", organization: ORG, status: "approved", category: "landscaping", fund: null, amount: 800, expense_date: "2026-12-20", paid_date: null }] });
    const c = directus(db);
    const view = await loadYearView(c, await ctxFor(db, "tre"), "2026-12-31");
    expect(view.suggestions.map((s) => s.source)).toEqual(["x1"]);
    const { approval } = await answerUnpaidBills(c, await ctxFor(db, "tre"), "2026-12-31", { kind: "bills", bills: [{ category: "landscaping", fund: null, amount_cents: 80000, bill_date: "2026-12-20" }] });
    await decideAdjusting(c, await ctxFor(db, "pres"), approval!, "approve");
    expect(db.ledger_entries![0]).toMatchObject({ rule: "L37", kind: "adjusting", made_by: "board", entry_date: "2026-12-31" });
    expect(db.ledger_lines!.map((l) => `${l.account}:${l.amount_cents}`).sort()).toEqual(["2000:-80000", "5010:80000"]);
    expect(db.ledger_years![0]!.unpaid_bills).toBe("entered");
  });
});

describe("closing the year", () => {
  it("is refused while a month is open, an adjustment waits or the bills question is unanswered", async () => {
    const db = seed();
    const c = directus(db);
    const e = await refusal(closeYear(c, await ctxFor(db, "pres"), "2026-12-31"));
    expect(e.message).toMatch(/not signed off/);
    expect(e.message).toMatch(/unpaid-bills/);
  });
  it("writes the closing entry and the next-year reversal, then closes; nothing more is accepted for that year", async () => {
    const db = seed({
      ledger_periods: months.map((p) => ({ id: `p-${p}`, organization: ORG, period: p, state: "signed_off", reopened: [] })),
      ledger_entries: [{ id: "e1", organization: ORG, kind: "event", source_key: "L1:x:1", entry_date: "2026-03-01", period: "2026-03" }],
      ledger_lines: [
        { entry: "e1", organization: ORG, entry_date: "2026-03-01", fund: "OP", account: "1100", amount_cents: 100000, charge: "c", member: "m" },
        { entry: "e1", organization: ORG, entry_date: "2026-03-01", fund: "OP", account: "4000", amount_cents: -100000 },
      ],
    });
    const c = directus(db);
    const { approval } = await answerUnpaidBills(c, await ctxFor(db, "tre"), "2026-12-31", { kind: "bills", bills: [{ category: "landscaping", fund: null, amount_cents: 80000, bill_date: "2026-12-20" }] });
    await decideAdjusting(c, await ctxFor(db, "pres"), approval!, "approve");
    // Two people: nobody marked it ready, so the president is refused; the treasurer marks it ready and cannot close it too.
    expect((await refusal(closeYear(c, await ctxFor(db, "pres"), "2026-12-31"))).message).toMatch(/ready for review first/);
    await markYearReady(c, await ctxFor(db, "tre"), "2026-12-31");
    expect((await refusal(markYearReady(c, await ctxFor(db, "pres"), "2026-12-31"))).message).toMatch(/already marked ready/);
    expect((await refusal(closeYear(c, await ctxFor(db, "tre"), "2026-12-31"))).message).toMatch(/second person/);
    expect(db.ledger_years![0]).toMatchObject({ state: "open" });
    // Taken back, then marked again; an entry added after the mark makes it lapse.
    await withdrawYearReady(c, await ctxFor(db, "pres"), "2026-12-31");
    expect((await refusal(closeYear(c, await ctxFor(db, "pres"), "2026-12-31"))).message).toMatch(/ready for review first/);
    await markYearReady(c, await ctxFor(db, "tre"), "2026-12-31");
    const { approval: extra } = await proposeAdjusting(c, await ctxFor(db, "tre"), prepaid);
    await decideAdjusting(c, await ctxFor(db, "pres"), extra, "approve");
    expect((await refusal(closeYear(c, await ctxFor(db, "pres"), "2026-12-31"))).message).toMatch(/Mark it ready again/);
    await markYearReady(c, await ctxFor(db, "tre"), "2026-12-31");
    const out = await closeYear(c, await ctxFor(db, "pres"), "2026-12-31");
    expect(db.money_approvals!.filter((a) => a.lines?.type === "close_request").map((a) => a.state)).toEqual(["rejected", "rejected", "approved"]);
    expect(out).toEqual({ closing: true, reversals: 1 });
    expect(db.ledger_years![0]).toMatchObject({ state: "closed", closed_by: "u-pres" });
    const closing = db.ledger_entries!.find((e) => e.kind === "closing")!;
    expect(closing.entry_date).toBe("2026-12-31");
    const rev = db.ledger_entries!.find((e) => e.kind === "reversal")!;
    expect(rev.entry_date).toBe("2027-01-01");
    // After the close, the year's trial balance carries only balance-sheet accounts.
    const inYear = db.ledger_lines!.filter((l) => l.entry_date >= "2026-01-01" && l.entry_date <= "2026-12-31");
    const bal = new Map<string, number>();
    for (const l of inYear) bal.set(l.account, (bal.get(l.account) ?? 0) + l.amount_cents);
    for (const [a, v] of bal) if (v) expect(Number(a) < 4000 && a !== "3100" && a !== "3200").toBe(true);
    await refusal(proposeAdjusting(c, await ctxFor(db, "tre"), prepaid));
    await refusal(closeYear(c, await ctxFor(db, "pres"), "2026-12-31"));
  });
});
