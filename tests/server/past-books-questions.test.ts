/**
 * "Questions for you" (docs/plan-past-years-questions.md Q2), over the real
 * routes: read the year, ask, preview, label, clear. Made-up names.
 *
 * The books start on 2026-01-01. Dues are $400 a month and a "Roof" assessment
 * of $2,634.61 was billed in June 2025. Nothing says who pays for which home,
 * who is paid, or what the $8,200 deposits were.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { pastQuestions, planAnswer, rateDraftFor, type Question, type QuestionAnswer } from "#core/shared/bank/past-questions";
import { ORG, PERSONAS, seed, stubGlobals, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { ROLE, stubMoney } from "./__fixtures__/money-env";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());
vi.mock("#core/server/utils/directus-graphql", async (orig) => {
  const m = await orig<any>();
  return { ...m, readItemsBatch: m.readItemsBatchRest };
});

let n = 0;
const up = (amount: number, month: number, name: string) => {
  n += 1;
  return {
    id: `q${n}`, organization: ORG, account: "chk", source: "upload", external_id: `upload:imp:${n}`, date: `2025-${String(month).padStart(2, "0")}-${String((n % 27) + 1).padStart(2, "0")}`,
    amount, name, merchant: null, pending: false, removed_at: null, match_kind: "none", unit: null, vendor: null,
  };
};
const each = (count: number, amount: number, name: string) => Array.from({ length: count }, (_, i) => up(amount, (i % 12) + 1, name));

function db(): Db {
  n = 0;
  const base = seed();
  return {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG ? { ...o, is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track" }, books_start_date: "2026-01-01", fiscal_year_start_month: 1 } : o),
    hoa_members: base.hoa_members!.map((m) => (m.id === (PERSONAS.admin.memberId as string) ? { ...m, role: ROLE.admin } : m)),
    hoa_units: ["1A", "1B", "2A", "2B"].map((u) => ({ id: `u${u}`, organization: ORG, unit_number: u })),
    finance_funds: [{ id: "f-op", organization: ORG, kind: "operating", name: "Operating", status: "active" }],
    bank_accounts: [{ id: "chk", organization: ORG, connection: null, external_id: "manual:c", name: "Checking", mask: "1111", status: "statements", fund: null }],
    bank_transactions: [
      ...each(22, 2634.61, "DEPOSIT"),
      ...each(12, 400, "ZELLE FROM PAT EXAMPLE"),
      ...each(12, 400, "ZELLE FROM SAM SAMPLE"),
      ...each(14, -1500, "ACME CONTRACTING LLC"),
      ...each(10, -900, "SUNRISE LENDING"),
      ...each(12, 45, "WASHCO SERVICES"),
      ...each(6, 8200, "DEPOSIT"),
    ],
    bank_row_lines: [],
    past_years: [],
    past_rates: [
      { id: "r1", organization: ORG, from_month: "2025-01", stream: "dues", scope: "all", units: null, method: "equal", amount: 400, unit_amounts: null, frequency: "monthly", title: "Dues", fund_lines: null },
      { id: "r2", organization: ORG, from_month: "2025-06", stream: "assessment", scope: "all", units: null, method: "equal", amount: 2634.61, unit_amounts: null, frequency: "once", title: "Roof", fund_lines: null },
    ],
    payment_names: [],
  };
}

const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: db() };
let fake: ReturnType<typeof stubGlobals>;
const h: Record<string, (e: any) => Promise<any>> = {};

beforeAll(async () => {
  fake = stubGlobals(state);
  await stubMoney(state);
  h.year = (await import("#core/server/api/org/past-books/years/[year]/index.get")).default;
  h.bulk = (await import("#core/server/api/org/past-books/lines/bulk.post")).default;
  h.clear = (await import("#core/server/api/org/past-books/rows/[id]/lines.delete")).default;
});
beforeEach(() => {
  state.db = db();
  fake.reset();
});

async function read() {
  const year = await h.year!({ __query: { orgId: ORG }, __params: { year: "2025" } } as any);
  const facts = { rows: year.rows, charges: new Map(Object.entries(year.charges ?? {})) as never };
  return {
    year,
    questions: pastQuestions(facts),
    plan: (q: Question, a: QuestionAnswer) =>
      planAnswer(q, a, { ...facts, accounts: year.accounts, funds: year.funds, fundsOn: year.fundsOn, startDate: year.startDate, units: new Set<string>(year.units.map((u: any) => u.id)) }),
  };
}
const wire = (lines: ReturnType<typeof planAnswer>["rows"][number]["lines"]) =>
  lines.map(({ amountCents, unitId, fundId, vendorId, otherRowId, forMonths, ...rest }) => ({
    ...rest, amount: amountCents / 100, unit: unitId ?? null, fund: fundId ?? null, vendor: vendorId ?? null, otherRow: otherRowId ?? null,
    forMonths: forMonths?.map((m) => ({ month: m.month, amount: m.cents / 100 })) ?? null,
  }));
const find = (list: Question[], kind: Question["kind"], who = "") => list.find((q) => q.kind === kind && q.who.toUpperCase().includes(who))!;

describe("the questions", () => {
  it("asks each kind, the most money first", async () => {
    const { questions } = await read();
    expect(questions.map((q) => [q.kind, q.rowIds.length, q.totalCents])).toEqual([
      ["assessment", 22, 5_796_142],
      ["amount", 6, 4_920_000],
      ["payee", 14, 2_100_000],
      ["payee", 10, 900_000],
      ["home", 12, 480_000],
      ["home", 12, 480_000],
      ["repeat", 12, 54_000],
    ]);
    expect(rateDraftFor(find(questions, "amount"), "assessment")).toEqual({ title: "Special assessment", stream: "assessment", frequency: "once", amount: "8200.00", fromMonth: "2025-01" });
    expect(find(questions, "home", "PAT").title).toMatch(/^Which home does .*PAT EXAMPLE.* pay for\? 12 deposits, \$4,800\.00$/i);
  });

  it("an amount stops being asked about once a rate has it, and its rows are offered", async () => {
    state.db.past_rates!.push({ id: "r3", organization: ORG, from_month: "2025-01", stream: "assessment", scope: "all", units: null, method: "equal", amount: 8200, unit_amounts: null, frequency: "once", title: "Paint", fund_lines: null });
    const { questions } = await read();
    expect(questions.some((q) => q.kind === "amount")).toBe(false);
    expect(questions.filter((q) => q.kind === "assessment").map((q) => q.amountCents)).toEqual([263_461, 820_000]);
  });

  it("answering five labels at least 60 rows, and every one can be cleared", async () => {
    const answers: Array<(list: Question[]) => [Question, QuestionAnswer]> = [
      (l) => [find(l, "assessment"), { type: "label" }],
      (l) => [find(l, "payee", "ACME"), { type: "vendor", vendor: null, category: "maintenance" }],
      (l) => [find(l, "payee", "SUNRISE"), { type: "loan", vendor: null }],
      (l) => [find(l, "home", "PAT"), { type: "home", unit: "u1A", unitLabel: "Unit 1A" }],
      (l) => [find(l, "home", "SAM"), { type: "home", unit: "u1B", unitLabel: "Unit 1B" }],
    ];
    const labelled: string[] = [];
    for (const answer of answers) {
      const now = await read();
      const [q, a] = answer(now.questions);
      const plan = now.plan(q, a);
      // The preview is every row of the question, and writes nothing.
      expect(plan.rows.length + plan.left.length).toBe(q.rowIds.length);
      expect(plan.left).toEqual([]);
      await h.bulk!({ __body: { orgId: ORG, rows: plan.rows.map((r) => ({ rowId: r.rowId, lines: wire(r.lines) })) } } as any);
      labelled.push(...plan.rows.map((r) => r.rowId));
      expect((await read()).questions.some((x) => x.id === q.id)).toBe(false);
    }
    expect(labelled.length).toBeGreaterThanOrEqual(60);
    const lines = state.db.bank_row_lines!;
    expect(lines.filter((l) => l.unit === "u1A").map((l) => [l.kind, l.category])).toEqual(Array(12).fill(["owner_payment", "dues"]));
    expect(lines.filter((l) => l.note === "Loan payment").map((l) => [l.kind, l.category])).toEqual(Array(10).fill(["expense", "other"]));
    expect(lines.filter((l) => l.kind === "owner_payment" && !l.unit)).toHaveLength(22);
    expect(state.db.payment_names!.length).toBe(2);

    for (const id of labelled) await h.clear!({ __params: { id }, __query: { orgId: ORG } } as any);
    expect(state.db.bank_row_lines).toEqual([]);
    expect(find((await read()).questions, "assessment").rowIds).toHaveLength(22);
  });

  it("an amount that is not the home's dues or an assessment is left out of a home answer", async () => {
    state.db.bank_transactions!.push(up(123.45, 3, "ZELLE FROM PAT EXAMPLE"));
    const now = await read();
    const q = find(now.questions, "home", "PAT");
    const plan = now.plan(q, { type: "home", unit: "u1A", unitLabel: "Unit 1A" });
    expect(plan.rows).toHaveLength(12);
    expect(plan.left.map((l) => l.why)).toEqual(["$123.45 is not this home's dues or an assessment. Check what it is."]);
  });

  it("money moved between accounts and the bank's own rows are never asked about", async () => {
    state.db.bank_transactions!.push(...each(4, -2000, "Transfer to Savings"), ...each(4, -30, "MONTHLY SERVICE FEE"));
    const { questions } = await read();
    expect(questions.filter((q) => q.kind === "payee")).toHaveLength(2);
  });
});
