/**
 * A made-up community whose 2027 is shared by month
 * (docs/spec-finance-year-parts.md §8, tests 7 to 12). The books start on
 * 2027-04-01 and today is 2027-04-30; January to March are bank statements that
 * add up. Bob owns unit 1, Ann unit 2. Every March amount is its own, so a
 * month not shared can be looked for in an owner's answer.
 */
import { ID, ORG, seed, uuid, type Db } from "./responsibilities-db";
import { ROLE } from "./money-env";

export const START = "2027-04-01";
export const TODAY = new Date("2027-04-30T15:00:00Z");

export interface PastRow { id: string; date: string; amount: number; line?: Record<string, unknown>; account?: string; extra?: Record<string, unknown> }

export const pay = (id: string, date: string, amount: number, month: string, unit = "u1"): PastRow => ({
  id, date, amount, line: { kind: "owner_payment", unit, category: "dues", for_months: [{ month, cents: Math.round(amount * 100) }] },
});
export const spent = (id: string, date: string, amount: number, category: string): PastRow => ({ id, date, amount: -amount, line: { kind: "expense", category } });

const ROWS: PastRow[] = [
  // For January, paid in December: in 2026 on Finances, under January in Bob's history.
  pay("dec", "2026-12-28", 480, "2027-01"),
  pay("jan2", "2027-01-05", 480, "2027-01", "u2"), spent("jan-out", "2027-01-12", 901.01, "insurance"),
  pay("feb1", "2027-02-03", 461.11, "2027-02"), spent("feb-out", "2027-02-12", 802.02, "utilities"),
  // March: Bob's March money, the rest of February late, and a big bill.
  pay("mar1", "2027-03-04", 333.33, "2027-03"), pay("late", "2027-03-06", 18.89, "2027-02"), spent("mar-out", "2027-03-12", 644.44, "landscaping"),
];
/** What only March holds, as dollars or cents: its rows, its roof charge, and its totals. */
export const MARCH_ONLY = ["333.33", "33333", "18.89", "1889", "644.44", "64444", "1234.56", "123456", "352.22", "35222", "1714.56", "171456", "Roof", "2027-03-"];

const bankRow = (r: PastRow) => ({
  id: r.id, organization: ORG, account: r.account ?? "chk", source: "upload", external_id: `upload:${r.id}`, date: r.date, amount: r.amount, name: `ZELLE FROM PAYER ${r.id.toUpperCase()}`,
  merchant: null, pending: false, removed_at: null, match_kind: "none", unit: null, vendor: null, statement_import: null, date_created: "2027-04-02T00:00:00Z", ...r.extra,
});
const lineOf = (r: PastRow) => ({
  id: `l-${r.id}`, organization: ORG, row: r.id, past_year: r.date < "2027" ? "py26" : "py27", position: 0, amount: r.amount, unit: null, fund: "f-op", category: null, for_months: null,
  confirmed_by: ID.userAnn, confirmed_at: "2027-04-03T00:00:00Z", ...r.line,
});

/** Adds rows; the statements are no longer made to add up. */
export function addRows(db: Db, ...rows: PastRow[]): void {
  for (const r of rows) {
    db.bank_transactions!.push(bankRow(r));
    if (r.line) db.bank_row_lines!.push(lineOf(r));
  }
}

export function sharedMonthsDb(): Db {
  const base = seed();
  let held = 100_000;
  const statement = (month: string, end: string) => {
    const opening = held;
    held += Math.round(ROWS.filter((r) => r.date.startsWith(month)).reduce((s, r) => s + r.amount * 100, 0));
    return { id: `imp-${month}`, organization: ORG, account: "chk", state: "imported", format: "csv", client_key: null, report: null, file: null, period_start: `${month}-01`, period_end: `${month}-${end}`, opening_balance: opening / 100, closing_balance: held / 100 };
  };
  const org = { organization: ORG };
  const db: Db = {
    ...base,
    hoa_organizations: base.hoa_organizations!.map((o) =>
      o.id === ORG
        ? { ...o, name: "Acme", is_demo: false, active_addons: {}, modules: { board: true, finance_level: "track", funds: true }, books_start_date: START, fiscal_year_start_month: 1, timezone: "America/New_York", owners_see_finances: true, quickbooks_leads: false }
        : o),
    hoa_members: base.hoa_members!.map((m) => (m.id === ID.memberAdmin ? { ...m, role: ROLE.admin } : m.id === ID.memberBob ? { ...m, member_type: "owner" } : m)),
    hoa_units: [1, 2].map((n) => ({ id: `u${n}`, ...org, unit_number: String(n), dues_rate: null, voting_weight: null })),
    hoa_member_units: [
      { id: 1, member_id: ID.memberBob, unit_id: "u1", member_type: "owner", start_date: "2015-01-01", end_date: null, status: "published" },
      { id: 2, member_id: ID.memberAnn, unit_id: "u2", member_type: "owner", start_date: "2015-01-01", end_date: null, status: "published" },
    ],
    finance_funds: [{ id: "f-op", ...org, kind: "operating", name: "Operating", status: "active", owner_visible: true, opening_balance: "0.00", opening_balance_date: START, date_created: "2027-04-01T00:00:00Z" }],
    bank_accounts: [
      { id: "chk", ...org, connection: null, external_id: "manual:chk", name: "Checking", mask: "5129", status: "statements", fund: "f-op" },
      { id: "sav", ...org, connection: null, external_id: "manual:sav", name: "Savings", mask: "5872", status: "statements", fund: "f-op" },
    ],
    bank_transactions: [],
    bank_row_lines: [],
    hoa_loans: [],
    bank_statement_imports: [statement("2026-12", "31"), statement("2027-01", "31"), statement("2027-02", "28"), statement("2027-03", "31")],
    past_years: [
      { id: "py26", ...org, year: 2026, scope_key: `${ORG}:2026`, source: "statements", state: "working", shared_at: null, unshared_at: null, shared_through: null },
      { id: "py27", ...org, year: 2027, scope_key: `${ORG}:2027`, source: "statements", state: "working", shared_at: null, unshared_at: null, shared_through: null },
    ],
    past_rates: [
      { id: "r-dues", ...org, from_month: "2027-01", stream: "dues", scope: "all", units: null, method: "equal", amount: 480, unit_amounts: null, frequency: "monthly", due_date: null, title: "Dues", fund_lines: [{ fundId: "f-op", bps: 10000 }], basis: "record" },
      { id: "r-roof", ...org, from_month: "2027-03", stream: "assessment", scope: "all", units: null, method: "equal", amount: 1234.56, unit_amounts: null, frequency: "monthly", due_date: null, title: "Roof", fund_lines: [{ fundId: "f-op", bps: 10000 }], basis: "record" },
    ],
    past_reference_rows: [], past_year_notes: [], past_helpers: [], past_row_notes: [], payment_names: [], payee_memory: [],
    month_totals: [], payment_transactions: [], payment_requests: [], fund_transfers: [], budgets: [], budget_lines: [], hoa_vendors: [],
    payment_allocations: [{ id: "a1", ...org, kind: "payment", amount: "1000.00", date: "2027-04-05", fund: null, payment_request: null, transaction: { id: "t1", method: "check", status: "succeeded", livemode: null } }],
    payment_expenses: [],
    books_openings: [], opening_adjustments: [], money_approvals: [], quickbooks_links: [],
  };
  addRows(db, ...ROWS);
  return db;
}

/** 2027 as the share route leaves it. */
export const shareThrough = (db: Db, through: string | null): void =>
  void Object.assign(db.past_years!.find((y) => y.id === "py27")!, { shared_at: "2027-04-10T00:00:00Z", shared_by: uuid(2), unshared_at: null, shared_through: through });
