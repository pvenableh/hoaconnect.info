/**
 * Two test communities for the fund ledger (docs/plan-fund-ledger.md, package R.2).
 *
 *   books-test-small  Florida homeowners' association (Chapter 720), 8 units, about $38,000 a year: under the $150,000 line.
 *   books-test-large  Florida condominium (Chapter 718), 20 units, about $190,000 a year: above the line.
 *
 * A year of dues, payments (checks), paid bills and two funds, with a person for every role the
 * walks need. Test communities only: refuses any slug that is not one of these two, any
 * community that is not in test mode, and never touches 605 Lincoln or 1033 Lenox. Nothing emails
 * anyone: every address is on example.com (reserved, no mail server) and filler owners have none.
 * Framework-free: `scripts/seed-books-test.ts` calls it.
 */
import { randomUUID } from "node:crypto";
import { materializeDefaults } from "../ledger/close/oversight-settings";
import { makeDx, type SeedCtx } from "./seed";

export type BooksRoleKey = "admin" | "treasurer" | "board" | "president" | "manager" | "accountant" | "adviser" | "owner";

export interface BooksCommunity {
  slug: string;
  name: string;
  regime: "hoa" | "condominium";
  units: number;
  /** Monthly dues per unit, dollars. */
  dues: number;
  reserveOpening: number;
  operatingOpening: number;
  /** Special assessment per unit (large only), due Sept 1, to Reserve. */
  assessment: number;
  /** Units that stay behind on dues (aging), by index from 0. */
  behind: number[];
}

export const BOOKS_COMMUNITIES: readonly BooksCommunity[] = [
  { slug: "books-test-small", name: "Books Test Small HOA", regime: "hoa", units: 8, dues: 400, reserveOpening: 15000, operatingOpening: 6000, assessment: 0, behind: [6] },
  { slug: "books-test-large", name: "Books Test Large Condominium", regime: "condominium", units: 20, dues: 750, reserveOpening: 60000, operatingOpening: 20000, assessment: 500, behind: [17, 18] },
];

export const BOOKS_PEOPLE: readonly { key: BooksRoleKey; first: string; last: string; role: "HOA Member" | "HOA Admin" | "Property Manager"; unit: number | null; title?: "president" | "treasurer" | "director" }[] = [
  { key: "admin", first: "Avery", last: "Admin", role: "HOA Admin", unit: null },
  { key: "treasurer", first: "Tess", last: "Treasurer", role: "HOA Member", unit: 1, title: "treasurer" },
  { key: "board", first: "Bo", last: "Board", role: "HOA Member", unit: 2, title: "director" },
  { key: "president", first: "Pat", last: "President", role: "HOA Member", unit: 3, title: "president" },
  { key: "manager", first: "Mina", last: "Manager", role: "Property Manager", unit: null },
  { key: "accountant", first: "Ann", last: "Accountant", role: "HOA Member", unit: null },
  { key: "adviser", first: "Ari", last: "Adviser", role: "HOA Member", unit: 4 },
  { key: "owner", first: "Olive", last: "Owner", role: "HOA Member", unit: 5 },
];

export const booksMail = (slug: string, key: string) => `test-${key}@${slug}.example.com`;
export const booksEnvKey = (slug: string, key: BooksRoleKey, part: "EMAIL" | "PASSWORD") =>
  `BOOKS_${slug.replace("books-test-", "").toUpperCase()}_${key.toUpperCase()}_${part}`;

const SPEND = [
  // [category, title, vendor, share of a month's dues, months]
  ["insurance", "Property insurance", "Sunshine Insurance", 0.14, [1, 4, 7, 10]],
  ["landscaping", "Landscaping", "Palm Landscaping", 0.1, "all"],
  ["utilities", "Water and electric", "City Utilities", 0.12, "all"],
  ["management", "Management fee", "Coastal Management", 0.1, "all"],
  ["maintenance", "Repairs", "Handy Repairs", 0.06, [2, 3, 5, 6, 8, 9, 11]],
  ["professional", "Accounting", "Gulf CPA", 0.02, [3]],
] as const;

const pad = (n: number) => String(n).padStart(2, "0");
const chunks = <T,>(a: T[], n = 100): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

export interface BooksSeedResult {
  slug: string;
  orgId: string;
  members: Record<string, string>;
  counts: Record<string, number>;
}

/** The ledger's own collections, then the money rows, children first (foreign keys). */
const WIPE = [
  "ledger_lines", "ledger_entries", "ledger_bank_checks", "ledger_periods", "ledger_years", "ledger_rebuilds", "ledger_account_labels",
  "money_approvals", "payment_allocations", "payment_transactions", "payment_deposits", "payment_requests", "payment_schedules", "payment_expenses", "books_openings",
] as const;

export async function seedBooksCommunity(
  ctx: SeedCtx,
  c: BooksCommunity,
  opts: { passwordFor: (key: BooksRoleKey) => string | null; year: number },
): Promise<BooksSeedResult> {
  if (!BOOKS_COMMUNITIES.some((x) => x.slug === c.slug)) throw new Error(`${c.slug} is not a books test community: refusing.`);
  const { dx, read, write } = makeDx(ctx);
  const roles = (await dx(`/roles?fields=id,name&limit=100`))?.data ?? [];
  const roleId = (name: string) => {
    const id = roles.find((r: { name: string }) => r.name === name)?.id as string | undefined;
    if (!id) throw new Error(`Role not found: ${name}`);
    return id;
  };
  const Y = opts.year;
  const modules = {
    feed: true, announcements: true, meetings: true, polls: true, requests: true, documents: true, directory: true,
    payments: true, expenses: true, email: true, board: true, finance_level: "track",
  };
  const orgBody = {
    name: c.name, slug: c.slug, status: "active", city: "Miami Beach", state: "FL", timezone: "America/New_York",
    is_free_account: true, subscription_status: "active", payments_test_mode: true, regime: c.regime,
    // The statements' tier and the reminders read the law from `governing_law` (jurisdiction_rules); without it
    // both communities showed "No reporting rules for this state yet".
    governing_law: c.regime === "condominium" ? "fl_718" : "fl_720",
    fiscal_year_start_month: 1, books_start_date: `${Y}-01-01`, payment_setup: "hoa_connect", declared_units: c.units, modules,
    payment_instructions: "Mail a check to the association. (Test community: nothing here is real.)",
  };
  let org = (await read("hoa_organizations", { filter: { slug: { _eq: c.slug } }, fields: "id,slug,is_demo,payments_test_mode", limit: 1 }))[0];
  if (org?.is_demo) throw new Error(`${c.slug} belongs to a demo community: refusing.`);
  if (org && org.payments_test_mode !== true) throw new Error(`${c.slug} exists but is not in test mode: refusing.`);
  if (!org) org = (await write(`community ${c.name} (/${c.slug})`, "POST", "/items/hoa_organizations", orgBody))?.data;
  else await write(`community ${c.name}: settings put back`, "PATCH", `/items/hoa_organizations/${org.id}`, orgBody);
  const orgId: string = org.id;
  if (ctx.dry && orgId === "DRY") {
    ctx.log(`  (dry) ${c.units} units, ${BOOKS_PEOPLE.length} people (${BOOKS_PEOPLE.map((p) => p.key).join(", ")}), two funds, a bank account, a year of dues, payments and paid bills`);
    return { slug: c.slug, orgId, members: {}, counts: {} };
  }
  const counts: Record<string, number> = {};

  // Wipe the money and ledger rows of this test community only.
  if (org && !ctx.dry) {
    for (const col of WIPE) {
      const ids = (await read(col, { filter: { organization: { _eq: orgId } }, fields: "id" })).map((r) => r.id as string);
      for (const part of chunks(ids)) await dx(`/items/${col}`, { method: "DELETE", body: JSON.stringify(part) });
      if (ids.length) ctx.log(`  cleared ${ids.length} ${col}`);
    }
  }

  // Units, people, households.
  const unitIds: string[] = [];
  for (let i = 1; i <= c.units; i++) {
    const n = String(100 + i);
    const found = (await read("hoa_units", { filter: { organization: { _eq: orgId }, unit_number: { _eq: n } }, fields: "id", limit: 1 }))[0];
    unitIds.push(found?.id ?? (await write(`unit ${n}`, "POST", "/items/hoa_units", { organization: orgId, unit_number: n, status: "active", occupancy: "owner" }))?.data?.id);
  }
  const members: Record<string, string> = {};
  const ownerOfUnit: string[] = new Array(c.units).fill("");
  for (const p of BOOKS_PEOPLE) {
    const email = booksMail(c.slug, p.key);
    const password = opts.passwordFor(p.key);
    let userId: string | null;
    const user = (await dx(`/users?filter=${encodeURIComponent(JSON.stringify({ email: { _eq: email } }))}&fields=id&limit=1`))?.data?.[0];
    if (user) {
      userId = user.id;
      if (password) await write(`sign-in ${email}: password and status reset`, "PATCH", `/users/${user.id}`, { password, status: "active" });
    } else {
      userId = (await write(`user ${email}`, "POST", "/users", { email, password: password ?? undefined, first_name: p.first, last_name: p.last, role: roleId(p.role), status: "active" }))?.data?.id ?? null;
    }
    const isManager = p.role === "Property Manager";
    const body = {
      organization: orgId, ...(userId ? { user: userId } : {}), role: roleId(p.role), first_name: p.first, last_name: p.last, email,
      member_type: isManager || p.key === "accountant" || p.key === "admin" ? null : "owner", status: "active",
      ...(isManager ? { is_manager: true, manager_title: "Property Manager", manager_permissions: { billing: true } } : {}),
    };
    const found = (await read("hoa_members", { filter: { organization: { _eq: orgId }, email: { _eq: email } }, fields: "id", limit: 1 }))[0];
    members[p.key] = found
      ? ((await write(`member ${email}: restore`, "PATCH", `/items/hoa_members/${found.id}`, body), found.id) as string)
      : (await write(`member ${p.first} ${p.last} (${p.key})`, "POST", "/items/hoa_members", body))?.data?.id;
    if (p.unit) ownerOfUnit[p.unit - 1] = members[p.key]!;
  }
  // Filler owners: no sign-in and no address, so nothing can be sent to them.
  for (let i = 0; i < c.units; i++) {
    if (ownerOfUnit[i]) continue;
    const found = (await read("hoa_members", { filter: { organization: { _eq: orgId }, last_name: { _eq: `Unit${101 + i}` } }, fields: "id", limit: 1 }))[0];
    ownerOfUnit[i] = found?.id ?? (await write(`filler owner, unit ${101 + i}`, "POST", "/items/hoa_members", { organization: orgId, first_name: "Owner", last_name: `Unit${101 + i}`, member_type: "owner", status: "active", role: roleId("HOA Member") }))?.data?.id;
  }
  for (let i = 0; i < c.units; i++) {
    const found = ctx.dry ? null : (await read("hoa_member_units", { filter: { member_id: { _eq: ownerOfUnit[i] }, unit_id: { _eq: unitIds[i] } }, fields: "id", limit: 1 }))[0];
    if (!found) await write(`owner ↔ unit ${101 + i}`, "POST", "/items/hoa_member_units", { status: "published", member_id: ownerOfUnit[i], unit_id: unitIds[i], member_type: "owner", ownership_percentage: 100, is_primary_unit: true, can_vote: true, can_manage_billing: true, start_date: `${Y - 1}-01-01` });
  }

  // Board seats (replaced each run).
  const oldSeats = ctx.dry ? [] : (await read("hoa_board_members", { filter: { hoa_member: { _in: Object.values(members) } }, fields: "id" })).map((r) => r.id as string);
  if (oldSeats.length) await dx("/items/hoa_board_members", { method: "DELETE", body: JSON.stringify(oldSeats) });
  for (const p of BOOKS_PEOPLE) if (p.title) await write(`seat: ${p.title} (${p.key})`, "POST", "/items/hoa_board_members", { hoa_member: members[p.key], title: p.title, status: "published", term_start: `${Y - 1}-01-01` });

  // Grants: the defaults written out (as the settings screen does on its first change), plus the accountant and the adviser.
  const oldGrants = ctx.dry ? [] : (await read("oversight_grants", { filter: { organization: { _eq: orgId } }, fields: "id" })).map((r) => r.id as string);
  if (oldGrants.length) await dx("/items/oversight_grants", { method: "DELETE", body: JSON.stringify(oldGrants) });
  const defaults = materializeDefaults(BOOKS_PEOPLE.filter((p) => p.title || p.role === "Property Manager").map((p) => ({
    memberId: members[p.key]!, userId: null, boardTitles: p.title ? [p.title] : [], managerWithBilling: p.role === "Property Manager",
  })));
  const grantRows = [
    ...defaults.map((g) => ({ holder_member: g.memberId, grant: g.grant, preset: g.preset })),
    ...(["books_view", "adjust_approve"] as const).map((grant) => ({ holder_member: members.accountant, grant, preset: "accountant" })),
    { holder_member: members.adviser, grant: "books_view" as const, preset: "adviser" },
  ].map((g) => ({ organization: orgId, ...g, given_at: new Date().toISOString(), note: "books test seed" }));
  await write(`${grantRows.length} oversight grants`, "POST", "/items/oversight_grants", grantRows);
  counts.grants = grantRows.length;

  // Funds, a bank account.
  const funds: Record<string, string> = {};
  for (const f of [{ kind: "operating", name: "Operating", opening: c.operatingOpening, sort: 0 }, { kind: "reserve", name: "Reserve", opening: c.reserveOpening, sort: 1 }] as const) {
    const body = { organization: orgId, name: f.name, kind: f.kind, status: "active", owner_visible: true, sort: f.sort, opening_balance: f.opening, opening_balance_date: `${Y}-01-01` };
    const found = (await read("finance_funds", { filter: { organization: { _eq: orgId }, kind: { _eq: f.kind } }, fields: "id", limit: 1 }))[0];
    funds[f.kind] = found ? ((await write(`fund ${f.name}`, "PATCH", `/items/finance_funds/${found.id}`, body), found.id) as string) : (await write(`fund ${f.name}: opening $${f.opening}`, "POST", "/items/finance_funds", body))?.data?.id;
  }
  const banks: Record<string, string> = {};
  for (const b of [{ key: "operating", name: "Operating checking", mask: "4321", sort: 0 }, { key: "reserve", name: "Reserve savings", mask: "8765", sort: 1 }] as const) {
    const body = { organization: orgId, external_id: `books-seed-${c.slug}-${b.key}`, name: b.name, mask: b.mask, subtype: b.key === "operating" ? "checking" : "savings", fund: funds[b.key], receives_payments: b.key === "operating", status: "active", owner_visible: false, sort: b.sort };
    const found = (await read("bank_accounts", { filter: { organization: { _eq: orgId }, external_id: { _eq: body.external_id } }, fields: "id", limit: 1 }))[0];
    banks[b.key] = found ? ((await write(`bank account ${b.name}`, "PATCH", `/items/bank_accounts/${found.id}`, body), found.id) as string) : (await write(`bank account ${b.name}`, "POST", "/items/bank_accounts", body))?.data?.id;
  }
  // The books open on January 1 with each fund's cash in its own bank.
  await write("opening balances (open)", "POST", "/items/books_openings", {
    organization: orgId, state: "open", opened_at: `${Y}-01-01T12:00:00.000Z`, note: "books test seed",
    statement_lines: [
      { bankAccountId: banks.operating, label: "Operating checking", mask: "4321", endingCents: c.operatingOpening * 100, unclearedCents: 0, inTransitCents: 0 },
      { bankAccountId: banks.reserve, label: "Reserve savings", mask: "8765", endingCents: c.reserveOpening * 100, unclearedCents: 0, inTransitCents: 0 },
    ],
    statement_total: c.operatingOpening + c.reserveOpening,
    fund_lines: [{ fundId: funds.operating, cents: c.operatingOpening * 100 }, { fundId: funds.reserve, cents: c.reserveOpening * 100 }],
  });

  // A year of dues, paid by check on the 3rd; the units that are behind stop paying in October.
  const today = new Date().toISOString().slice(0, 10);
  const charges: Record<string, unknown>[] = [];
  const pays: Record<string, unknown>[] = [];
  const allocs: Record<string, unknown>[] = [];
  const depositOf = new Map<string, string>();
  const deposits: Record<string, unknown>[] = [];
  const depositFor = (day: string, amount: number): string => {
    const month = day.slice(0, 7);
    let id = depositOf.get(month);
    if (!id) {
      id = randomUUID();
      depositOf.set(month, id);
      deposits.push({ id, organization: orgId, status: "closed", deposit_date: `${month}-04`, closed_at: `${month}-04T15:00:00.000Z`, bank_total: 0, bank_account: banks.operating, reference: `Deposit ${month}`, notes: "books test seed" });
    }
    const d = deposits.find((x) => x.id === id)!;
    d.bank_total = Number(d.bank_total) + amount;
    return id;
  };
  const addCharge = (i: number, title: string, type: "monthly_dues" | "assessment", amount: number, due: string, fund: string, pays_it: boolean) => {
    const id = randomUUID();
    const paid = pays_it && due <= today;
    charges.push({
      id, organization: orgId, member: ownerOfUnit[i], unit: unitIds[i], title, request_type: type, amount, due_date: due, fund, status: paid ? "paid" : "active",
      amount_paid: paid ? amount : 0, amount_remaining: paid ? 0 : amount, ...(paid ? { paid_at: `${due.slice(0, 8)}03T15:00:00.000Z` } : {}),
      source: "manual", notes: "books test seed",
    });
    if (paid) {
      const tx = randomUUID();
      const day = `${due.slice(0, 8)}03`;
      pays.push({
        id: tx, organization: orgId, member: ownerOfUnit[i], unit: unitIds[i], payment_request: id, status: "succeeded", amount, net_amount: amount, currency: "usd",
        deposit: depositFor(day, amount), description: title, stripe_payment_intent_id: `manual_${tx}`, method: "check", reference: String(1000 + charges.length), received_on: day, notes: "books test seed", date_created: `${day}T15:00:00.000Z`,
      });
      allocs.push({ id: randomUUID(), organization: orgId, transaction: tx, payment_request: id, fund, member: ownerOfUnit[i], kind: "payment", amount, date: day });
    }
  };
  for (let i = 0; i < c.units; i++) {
    for (let m = 1; m <= 12; m++) {
      const due = `${Y}-${pad(m)}-01`;
      const stops = c.behind.includes(i) && m >= 10;
      // December: only a few have paid so far.
      const decemberPaid = m === 12 && i % 3 === 0;
      addCharge(i, `Dues, ${new Date(`${due}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })}`, "monthly_dues", c.dues, due, funds.operating!, !stops && (m < 12 || decemberPaid));
    }
    if (c.assessment) addCharge(i, "Roof reserve assessment", "assessment", c.assessment, `${Y}-09-01`, funds.reserve!, !c.behind.includes(i));
  }
  for (const part of chunks(charges)) await write(`${part.length} charges`, "POST", "/items/payment_requests", part);
  for (const part of chunks(deposits)) await write(`${part.length} deposits`, "POST", "/items/payment_deposits", part);
  for (const part of chunks(pays)) await write(`${part.length} payments`, "POST", "/items/payment_transactions", part);
  for (const part of chunks(allocs)) await write(`${part.length} allocations`, "POST", "/items/payment_allocations", part);
  counts.charges = charges.length; counts.payments = pays.length;

  // Bills paid through the year (the board's own: no approval vote on a test seed).
  const monthly = c.dues * c.units;
  const expenses: Record<string, unknown>[] = [];
  for (const [category, title, vendor, share, months] of SPEND) {
    for (let m = 1; m <= 12; m++) {
      if (months !== "all" && !(months as readonly number[]).includes(m)) continue;
      const day = `${Y}-${pad(m)}-15`;
      if (day > today) continue;
      const perBill = months === "all" ? share : share * (12 / (months as readonly number[]).length);
      expenses.push({
        organization: orgId, status: "paid", category, title: `${title}, ${pad(m)}/${Y}`, vendor, amount: Math.round(monthly * perBill), expense_date: day, paid_date: day,
        fund: funds.operating, paid_without_approval: true, paid_reference: `ACH ${m}${category.length}`, notes: "books test seed",
      });
    }
  }
  for (const part of chunks(expenses)) await write(`${part.length} paid bills`, "POST", "/items/payment_expenses", part);
  counts.expenses = expenses.length;
  return { slug: c.slug, orgId, members, counts };
}
