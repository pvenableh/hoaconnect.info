/**
 * Bank loan routes (docs/plan-loan-tracking.md LN.4): each role against each
 * action, another community's ids are 404, a double press makes one loan, a
 * loan with history cannot be deleted, a document opens for the board only,
 * and money on or after the books start is refused.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@directus/sdk", async (original) => ({
  ...(await original<object>()),
  createItem: (collection: string, data: any) => ({ op: "create", collection, data }),
  updateItem: (collection: string, id: string, data: any) => ({ op: "update", collection, id, data }),
  deleteItem: (collection: string, id: string) => ({ op: "delete", collection, id }),
  readFile: (id: string) => ({ op: "file", id }),
}));
let store: Record<string, any[]>;
const matches = (row: any, filter: Record<string, any> = {}): boolean =>
  Object.entries(filter).every(([field, test]) => {
    if (field === "_or") return test.some((f: any) => matches(row, f));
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
      if (op.op === "create") {
        const row = { id: id(++n), status: op.collection === "hoa_loans" ? "active" : undefined, ...op.data };
        rows.push(row);
        return row;
      }
      if (op.op === "update") return Object.assign(rows.find((r) => r.id === op.id), op.data);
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
const NEW = { orgId: ORG, title: "Roof loan", start_date: "2026-03-01", lender: id(10), clientKey: "press-1" };
const status = (p: Promise<unknown>) => p.then(() => 200, (e) => e.statusCode ?? e.message);

/** A loan with a draw, a document and one of everything to act on. */
async function seeded() {
  const l = await loans();
  const loan = await l.addLoan(event, { ...NEW, terms: { rate: 7, pays: "interest_only", from_date: "2026-03-03", first_due: "2026-04-01" }, draws: [{ date: "2026-03-03", principal: 400000 }] });
  const file = await l.addLoanFile(event, loan.id, { orgId: ORG, kind: "agreement" }, { data: Buffer.from("x") } as any);
  return { l, loan: loan.id, file: file.id, entry: store.hoa_loan_entries![0]!.id as string };
}

const actions = (s: Awaited<ReturnType<typeof seeded>>, orgId = ORG) => ({
  read: () => s.l.listLoans(event, orgId),
  open: () => s.l.streamLoanFile(event, orgId, s.loan, s.file),
  add: () => s.l.addLoan(event, { ...NEW, orgId, clientKey: "press-2", lender: null }),
  change: () => s.l.changeLoan(event, s.loan, { orgId, owner_visible: true }),
  terms: () => s.l.addTerms(event, s.loan, { orgId, rate: 6.5, pays: "equal", from_date: "2027-01-01" }),
  entry: () => s.l.addEntry(event, s.loan, { orgId, kind: "statement", date: "2027-07-01", lender_owed: 1 }),
  void: () => s.l.voidEntry(event, s.loan, s.entry, { orgId }),
  file: () => s.l.addLoanFile(event, s.loan, { orgId }, { data: Buffer.from("x") } as any),
  unfile: () => s.l.removeLoanFile(event, orgId, s.loan, s.file),
  remove: () => s.l.removeLoan(event, orgId, s.loan),
});
const READS = ["read", "open"];

describe("loan routes", () => {
  it.each(Object.keys(ROLES))("lets a %s do only what §6.2 allows", async (role) => {
    const s = await seeded();
    as(role);
    const reads = ["admin", "treasurer", "director", "bookkeeper"].includes(role);
    const writes = ["admin", "treasurer"].includes(role);
    for (const [name, act] of Object.entries(actions(s))) {
      const got = await status(act());
      if (READS.includes(name)) expect([name, got]).toEqual([name, reads ? 200 : 403]);
      // 409: a loan with a draw is not deleted, by anyone allowed to try.
      else expect([name, got]).toEqual([name, writes ? (name === "remove" ? 409 : 200) : 403]);
    }
  });

  it("is 404 for another community's loan, account, fund, lender or document", async () => {
    const s = await seeded();
    for (const bad of [{ lender: id(11) }, { fund: id(21) }, { pay_from: id(31) }, { deposit_accounts: [id(31)] }]) {
      expect(await status(s.l.changeLoan(event, s.loan, { orgId: ORG, ...bad }))).toBe(404);
    }
    expect(await status(s.l.addEntry(event, s.loan, { orgId: ORG, kind: "draw", date: "2026-04-01", principal: 1, bank_account: id(31) }))).toBe(404);
    expect(await status(s.l.streamLoanFile(event, ORG, s.loan, id(999)))).toBe(404);
    store.hoa_loans![0]!.organization = OTHER;
    for (const [name, act] of Object.entries(actions(s))) {
      if (name !== "read" && name !== "add") expect([name, await status(act())]).toEqual([name, 404]);
    }
    expect((await s.l.listLoans(event, ORG)).loans).toEqual([]);
  });

  it("makes one loan from a double press, and never sends a file's id", async () => {
    const l = await loans();
    const [a, b] = await Promise.all([l.addLoan(event, NEW), l.addLoan(event, NEW)]);
    expect(a.id).toBe(b.id);
    expect(store.hoa_loans).toHaveLength(1);
    await l.addLoanFile(event, a.id, { orgId: ORG }, { data: Buffer.from("x") } as any);
    expect(JSON.stringify(await l.listLoans(event, ORG))).not.toContain("f0000000-");
  });

  it("deletes a loan only while nothing has happened on it", async () => {
    const l = await loans();
    const { id: loan } = await l.addLoan(event, NEW);
    await l.addEntry(event, loan, { orgId: ORG, kind: "draw", date: "2026-03-03", principal: 5 });
    await l.voidEntry(event, loan, store.hoa_loan_entries![0]!.id, { orgId: ORG });
    expect(await status(l.removeLoan(event, ORG, loan))).toBe(409);
    store.hoa_loan_entries = [];
    expect(await status(l.removeLoan(event, ORG, loan))).toBe(200);
  });

  it("asks which account from the books start on, and refuses a new loan's draw there", async () => {
    const s = await seeded();
    store.hoa_organizations![0]!.books_start_date = "2027-01-01";
    for (const kind of ["draw", "payment", "early_paydown"]) {
      expect(await status(s.l.addEntry(event, s.loan, { orgId: ORG, kind, date: "2027-01-01", principal: 10 }))).toBe(400);
    }
    expect(await status(s.l.addLoan(event, { ...NEW, clientKey: "late", draws: [{ date: "2027-01-01", principal: 10 }] }))).toBe(409);
    expect(await status(s.l.addEntry(event, s.loan, { orgId: ORG, kind: "payment", interest: 0, date: "2026-12-31", principal: 10 }))).toBe(200);
    expect(await status(s.l.addEntry(event, s.loan, { orgId: ORG, kind: "statement", date: "2027-07-01", lender_owed: 399990 }))).toBe(200);
    const [loan] = (await s.l.listLoans(event, ORG)).loans;
    expect([loan!.owed, loan!.check?.state]).toEqual([39999000, "matches"]);
  });

  it("stops a loan the accountant already entered in the books by hand, until it is reversed", async () => {
    const l = await loans();
    const fund = { id: id(20), name: "Reserve" };
    store.ledger_lines = [{ id: id(80), organization: ORG, account: "2300", loan: null, fund, amount_cents: -55000000 }, { id: id(81), organization: OTHER, account: "2300", loan: null, fund, amount_cents: -5 }];
    const err: any = await l.addLoan(event, NEW).catch((e: unknown) => e);
    expect(err.statusCode).toBe(409);
    expect(err.message).toContain("$550,000.00 in Reserve");
    expect(store.hoa_loans ?? []).toEqual([]);
    store.ledger_lines.push({ id: id(82), organization: ORG, account: "2300", loan: null, fund, amount_cents: 55000000 });
    expect(await status(l.addLoan(event, NEW))).toBe(200);
  });

  it("asks first when the bank shows the same amount within five days", async () => {
    const s = await seeded();
    store.bank_transactions = [{ id: id(70), organization: ORG, date: "2026-05-03", amount: "-500.00" }];
    const pay = { orgId: ORG, kind: "payment", date: "2026-05-01", principal: 100, interest: 400 };
    expect(await status(s.l.addEntry(event, s.loan, pay))).toBe(409);
    expect(await status(s.l.addEntry(event, s.loan, { ...pay, confirmed: true }))).toBe(200);
  });
});
