/**
 * Record for a Loan (docs/plan-loan-tracking.md §4.5, LN.7): the entry, its
 * expenses and the match are one write, a replay makes nothing, undo leaves no
 * live expense, and a row before the start or already matched is refused.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EXPENSE_CATEGORY_KEYS } from "#core/shared/finance/categories";

vi.mock("@directus/sdk", async (original) => ({
  ...(await original<object>()),
  createItem: (collection: string, data: any) => ({ op: "create", collection, data }),
  updateItem: (collection: string, id: string, data: any) => ({ op: "update", collection, id, data }),
  deleteItem: (collection: string, id: string) => ({ op: "delete", collection, id }),
  readFile: (id: string) => ({ op: "file", id }),
}));
let store: Record<string, any[]>;
let writes: string[] = [];
const NESTED: Record<string, string> = { interest_expense: "payment_expenses", fee_expense: "payment_expenses", direct_expense: "payment_expenses", bank_row: "bank_transactions" };
vi.mock("#core/server/utils/bank", async (original) => ({ ...(await original<object>()), bankGate: async () => ({ userId: "u-1" }) }));
const matches = (row: any, filter: Record<string, any> = {}): boolean =>
  Object.entries(filter).every(([field, test]) => {
    if (field === "_or") return (test as any[]).some((f) => matches(row, f));
    if (field === "_and") return (test as any[]).every((f) => matches(row, f));
    const value = row[field] && typeof row[field] === "object" ? row[field].id : (row[field] ?? null);
    if ("_eq" in test) return String(value) === String(test._eq);
    if ("_null" in test) return (value == null) === test._null;
    if ("_neq" in test) return value !== test._neq;
    if ("_in" in test) return test._in.includes(value);
    if ("_between" in test) return value >= test._between[0] && value <= test._between[1];
    throw new Error(`filter ${Object.keys(test)}`);
  });
vi.mock("#core/server/utils/directus-graphql", () => ({
  readItemsBatch: async (specs: Record<string, any>) =>
    Object.fromEntries(Object.entries(specs).map(([k, s]) => [k, (store[s.collection] ?? []).filter((r) => matches(r, s.filter))])),
}));
vi.mock("#core/server/utils/asset-stream", () => ({ streamDirectusFile: (_e: unknown, file: { id: string }) => `bytes:${file.id}` }));
vi.mock("#core/server/utils/private-uploads", () => ({ storeRecordUpload: async () => ({ id: "f0000000-0000-4000-8000-000000000001", filename: "Agreement.pdf", type: "application/pdf" }) }));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(1);
const OTHER = id(2);
const seat = (title: string) => ({ board_member_terms: [{ title, status: "published", term_start: null, term_end: null }] });
const ROLES: Record<string, Record<string, unknown>> = {
  admin: { role: "role-admin" },
  treasurer: seat("treasurer"),
  director: seat("director"),
  bookkeeper: { role: "role-pm", manager_permissions: { bookkeeper: true } },
  manager: { role: "role-pm", manager_permissions: { projects: true } },
  owner: { member_type: "owner" },
  tenant: { member_type: "tenant" },
};
let n = 100;

function as(role: string) {
  store.hoa_members = [{ id: id(50), organization: ORG, user: "u-1", status: "active", role: null, manager_permissions: null, board_member_terms: [], member_type: null, units: [], ...ROLES[role] }];
}

beforeEach(async () => {
  store = {
    hoa_organizations: [{ id: ORG, timezone: "America/New_York", books_start_date: null, owners_see_finances: true }],
    hoa_vendors: [{ id: id(10), organization: ORG, company: "First Harbor Bank" }, { id: id(11), organization: OTHER }],
    finance_funds: [{ id: id(21), organization: OTHER }],
    bank_accounts: [{ id: id(31), organization: OTHER }],
  };
  as("admin");
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-07-31T16:00:00Z"));
  vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.message ?? o.statusMessage), o));
  vi.stubGlobal("requireUserSession", async () => ({ user: { id: "u-1" } }));
  vi.stubGlobal("orgGateOf", async () => ({ modules: {} }));
  vi.stubGlobal("gateOn", () => true);
  vi.stubGlobal("requireModule", async () => {});
  vi.stubGlobal("addOrgStorageUsage", async () => {});
  vi.stubGlobal("orgName", async () => "Palm Court");
  vi.stubGlobal("writeAuditEntry", async () => {});
  vi.stubGlobal("isAppAdminSession", () => false);
  vi.stubGlobal("isHoaAdminRole", (r: unknown) => r === "role-admin");
  vi.stubGlobal("isPropertyManagerRole", (r: unknown) => r === "role-pm");
  const access = await import("#core/server/utils/money-access");
  const approvals = await import("#core/server/utils/money-approvals");
  vi.stubGlobal("orgHatsFrom", access.orgHatsFrom);
  for (const k of ["orgMembersSpec", "seatsOfMembers"]) vi.stubGlobal(k, (approvals as any)[k]);
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      const rows = (store[op.collection] ??= []);
      writes.push(`${op.op}:${op.collection}`);
      // Directus writes nested objects with the row, in one transaction.
      const nested = (data: Record<string, any>) => {
        const out = { ...data };
        for (const [field, target] of Object.entries(NESTED)) {
          const value = out[field];
          if (!value || typeof value !== "object") continue;
          const list = (store[target] ??= []);
          const had = list.find((r) => r.id === value.id);
          if (had) Object.assign(had, value);
          else list.push({ ...value });
          out[field] = value.id;
        }
        return out;
      };
      if (op.op === "create") {
        const row = { id: id(++n), status: op.collection === "hoa_loans" ? "active" : undefined, ...nested(op.data) };
        rows.push(row);
        return row;
      }
      if (op.op === "update") return Object.assign(rows.find((r) => r.id === op.id), nested(op.data));
      if (op.op === "delete") return void rows.splice(rows.findIndex((r) => r.id === op.id), 1);
      return { id: op.id };
    },
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const loans = () => import("#core/server/utils/loans");
const event = {} as any;
const ACCOUNT = id(30);
const ROW = id(60);
const status = (p: Promise<unknown>) => p.then(() => 200, (e) => e.statusCode ?? e.message);
const live = () => (store.payment_expenses ?? []).filter((e) => e.status !== "void");

async function seeded(row: Record<string, unknown> = {}) {
  store.hoa_organizations![0]!.books_start_date = "2027-01-01";
  store.bank_accounts!.push({ id: ACCOUNT, organization: ORG, status: "active" });
  store.bank_transactions = [{ id: ROW, organization: ORG, account: ACCOUNT, date: "2027-02-01", amount: "-6245.14", name: "First Harbor", source: "plaid", pending: false, removed_at: null, match_kind: "none", ...row }];
  const l = await loans();
  const loan = await l.addLoan(event, { orgId: ORG, title: "Roof loan", start_date: "2026-03-01", lender: id(10), opening_owed: 550000, opening_owed_on: "2026-12-31" });
  writes = [];
  return { l, loan: loan.id as string };
}
const record = (s: Awaited<ReturnType<typeof seeded>>, more: Record<string, unknown> = {}) => s.l.recordRowForLoan(event, ROW, { orgId: ORG, loan: s.loan, interest: 2979.17, fee: 25, ...more });

describe("Record for a Loan", () => {
  it("writes the entry, its expenses and the match together, and a replay makes nothing", async () => {
    const s = await seeded();
    await record(s);
    expect(writes.filter((w) => w.startsWith("create"))).toEqual(["create:hoa_loan_entries"]);
    expect(store.hoa_loan_entries).toEqual([expect.objectContaining({ kind: "payment", principal: 3240.97, interest: 2979.17, fee: 25, bank_account: ACCOUNT, bank_row: ROW })]);
    expect(live().map((e) => [e.category, e.amount, e.paid_date, e.paid_at_bank])).toEqual([["loan_interest", 2979.17, "2027-02-01", true], ["bank_fees", 25, "2027-02-01", true]]);
    expect(store.bank_transactions![0]!.match_kind).toBe("loan");

    expect((await record(s) as any).replayed).toBe(true);
    expect(store.hoa_loan_entries).toHaveLength(1);
    expect(live()).toHaveLength(2);
  });

  it("never records a payment with no interest given as all principal", async () => {
    const s = await seeded();
    await expect(record(s, { interest: "" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(s.l.addEntry(event, s.loan, { orgId: ORG, kind: "payment", date: "2027-03-01", principal: 3000, bank_account: ACCOUNT })).rejects.toMatchObject({ statusCode: 400 });
    await record(s, { interest: 0 });
    expect(store.hoa_loan_entries).toHaveLength(1);
  });

  it("asks before counting a row the bank took back and sent again, and says so on the loan", async () => {
    const s = await seeded();
    await record(s);
    const first = store.bank_transactions![0]!;
    first.removed_at = "2027-02-03T12:00:00Z";
    store.hoa_loan_entries![0]!.bank_row = { id: ROW, removed_at: first.removed_at };
    const again = id(77);
    store.bank_transactions!.push({ ...first, id: again, date: "2027-02-02", removed_at: null, match_kind: "none" });
    const body = { orgId: ORG, loan: s.loan, interest: 2979.17, fee: 25 };
    await expect(s.l.recordRowForLoan(event, again, body)).rejects.toMatchObject({ statusCode: 409, data: { code: "maybe_on_loan" } });
    expect(store.hoa_loan_entries).toHaveLength(1);
    const [loan] = (await s.l.listLoans(event, ORG)).loans;
    expect(loan!.warnings.map((w) => w.kind)).toContain("row_taken_back");
    await s.l.unrecordRowForLoan(event, ROW, ORG);
    await s.l.recordRowForLoan(event, again, body);
    expect(live()).toHaveLength(2);
  });

  it("asks when the same payment was typed by hand", async () => {
    const s = await seeded();
    await s.l.addEntry(event, s.loan, { orgId: ORG, kind: "payment", date: "2027-02-01", principal: 3265.97, interest: 2979.17, bank_account: ACCOUNT, confirmed: true });
    await expect(record(s, { fee: 0 })).rejects.toMatchObject({ data: { code: "maybe_on_loan" } });
    await record(s, { fee: 0, confirmed: true });
    expect(store.hoa_loan_entries).toHaveLength(2);
  });

  it("undo voids the entry and its expenses, frees the row, and it can be recorded again", async () => {
    const s = await seeded();
    await record(s);
    expect(await s.l.unrecordRowForLoan(event, ROW, ORG)).toEqual({ undone: true });
    expect(live()).toEqual([]);
    expect(store.hoa_loan_entries![0]!.voided_at).toBeTruthy();
    expect(store.bank_transactions![0]!.match_kind).toBe("none");
    await record(s);
    expect(live()).toHaveLength(2);
    expect(store.hoa_loan_entries).toHaveLength(2);
  });

  it("makes money received a draw with no spending", async () => {
    const s = await seeded({ amount: "150000.00" });
    await record(s, { interest: 0, fee: 0 });
    expect(store.hoa_loan_entries![0]).toMatchObject({ kind: "draw", principal: 150000 });
    expect(live()).toEqual([]);
  });

  it.each([
    ["a row before the books start", { date: "2026-12-31" }, 409],
    ["an uploaded row", { source: "upload" }, 404],
    ["a matched row", { match_kind: "expense" }, 409],
    ["a pending row", { pending: true }, 409],
  ])("refuses %s and writes nothing", async (_name, row, code) => {
    const s = await seeded(row);
    expect(await status(record(s))).toBe(code);
    expect(writes).toEqual([]);
  });

  it("refuses parts larger than the payment, and a role that cannot change a loan", async () => {
    const s = await seeded();
    expect(await status(record(s, { interest: 7000 }))).toBe(400);
    as("director");
    expect(await status(record(s))).toBe(403);
    expect(writes).toEqual([]);
  });

  it("makes the same spending for a payment typed on the loan's page", async () => {
    const s = await seeded();
    await s.l.addEntry(event, s.loan, { orgId: ORG, kind: "payment", date: "2027-03-01", principal: 3000, interest: 100, bank_account: ACCOUNT });
    expect(live().map((e) => [e.category, e.amount])).toEqual([["loan_interest", 100]]);
    await s.l.voidEntry(event, s.loan, store.hoa_loan_entries![0]!.id, { orgId: ORG });
    expect(live()).toEqual([]);
  });
});

describe("the lender's list", () => {
  const CSV = "Date,Interest,Principal\n2027-02-01,2979.17,3265.97\n";

  it("is stored on the loan's terms, replaced by a new one, and leaves labelled payments alone", async () => {
    const s = await seeded();
    await s.l.addTerms(event, s.loan, { orgId: ORG, rate: 6.5, pays: "equal", payment: 6245.14, from_date: "2027-01-01", first_due: "2027-02-01" });
    store.bank_row_lines = [{ id: id(90), organization: ORG, loan: s.loan, amount: "-1.00" }];
    const lines = JSON.stringify(store.bank_row_lines);
    await s.l.addSchedule(event, s.loan, { orgId: ORG, csv: CSV });
    await s.l.addSchedule(event, s.loan, { orgId: ORG, csv: CSV.replace("2979.17", "2900.00") });
    expect(store.hoa_loan_terms![0]!.schedule).toEqual([{ due: "2027-02-01", interest: 290000, principal: 326597 }]);
    expect(JSON.stringify(store.bank_row_lines)).toBe(lines);
  });

  it("is refused with the row, with no terms, and from a director", async () => {
    const s = await seeded();
    expect(await status(s.l.addSchedule(event, s.loan, { orgId: ORG, csv: CSV }))).toBe(409);
    await expect(s.l.addSchedule(event, s.loan, { orgId: ORG, csv: "Date,Interest,Principal\nx,1,1" })).rejects.toThrow("Row 2");
    as("director");
    expect(await status(s.l.addSchedule(event, s.loan, { orgId: ORG, csv: CSV }))).toBe(403);
  });
});

describe("a draw paid straight to a contractor", () => {
  const draw = (s: Awaited<ReturnType<typeof seeded>>, date: string, contractor: Record<string, unknown> = { who: "first harbor bank", category: "repairs" }) =>
    s.l.addEntry(event, s.loan, { orgId: ORG, kind: "draw", date, principal: 40000, contractor });
  const category = EXPENSE_CATEGORY_KEYS.find((k) => k !== "loan_interest")!;

  it("after the books start makes the expense with the entry, needs no account, and undo voids both", async () => {
    const s = await seeded();
    await draw(s, "2027-03-01", { who: "First Harbor Bank", category });
    expect(writes.filter((w) => w.startsWith("create"))).toEqual(["create:hoa_loan_entries"]);
    expect(store.hoa_loan_entries![0]).toMatchObject({ kind: "draw", principal: 40000, bank_account: null, direct_expense: live()[0]!.id });
    expect(live()).toEqual([expect.objectContaining({ amount: 40000, category, paid_at_bank: false, vendor_ref: id(10) })]);
    await s.l.voidEntry(event, s.loan, store.hoa_loan_entries![0]!.id, { orgId: ORG });
    expect(live()).toEqual([]);
  });

  it("before the books start is on the loan only, saying who was paid", async () => {
    const s = await seeded();
    await draw(s, "2026-06-10", { who: "Acme Roofing", category });
    expect(live()).toEqual([]);
    expect(store.hoa_loan_entries![0]!.note).toContain("Paid Straight to a Contractor: Acme Roofing");
    await s.l.voidEntry(event, s.loan, store.hoa_loan_entries![0]!.id, { orgId: ORG });
    expect(store.hoa_loan_entries![0]!.voided_at).toBeTruthy();
  });

  it("is refused with no name or category", async () => {
    const s = await seeded();
    expect(await status(draw(s, "2027-03-01", { who: "", category }))).toBe(400);
    expect(await status(draw(s, "2027-03-01", { who: "Acme", category: "loan_interest" }))).toBe(400);
    expect(writes).toEqual([]);
  });
});
