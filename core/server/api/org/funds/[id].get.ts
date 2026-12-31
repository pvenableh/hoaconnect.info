/**
 * GET /api/org/funds/[id]?orgId=&limit=&offset= — one fund's balance
 * breakdown and its rows, paged (docs/spec-funds.md §3, §4, Q1).
 *
 *   books   an admin or a board seat: the full breakdown and every row
 *           (payments in with the household, expenses paid, done transfers)
 *   owner   an active member, for an owner-visible fund only (404 otherwise):
 *           balance, target and progress for every fund; per-row detail only
 *           for Operating and special-assessment funds (reserves are
 *           board-only), as money in by month, expenses and transfers: no
 *           household is named
 *   names   a manager with money:enter: 403
 *
 * One Directus request: the funds, this fund's rows and the memberships.
 */
import { fundBalances, operatingFundOf, type FundRow } from "#core/shared/funds/balances";
import { isBankMove } from "#core/shared/funds/bank-move";
import { COVERED_FEE_TITLE } from "#core/shared/reporting/covered-fees";

const day = (v: unknown) => (v ? String(v).slice(0, 10) : null);
const num = (v: unknown) => fundMoney(v) ?? 0;

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const orgId = await fundsOrgId(event, q.orgId);
  const id = String(getRouterParam(event, "id") || "");
  const read = await readFundRows(orgId, { extra: { members: orgMembersSpec(orgId) } });
  const viewer = await fundsViewerFrom(event, read.members!, orgId);
  await requireAnyModule(event, orgId, ["payments", "expenses", "funds"]);
  if (viewer.view === "names") throw createError({ statusCode: 403, message: "Board or admin access required" });

  const funds = await ensureFunds(orgId, read.funds);
  const fund = funds.find((f) => f.id === id);
  if (!fund || (viewer.view === "owner" && !fund.owner_visible)) throw createError({ statusCode: 404, message: "Fund not found" });
  const isOperating = operatingFundOf(funds as FundRow[]) === id;
  const nameOf = new Map(funds.map((f) => [f.id, f as any]));

  // This fund's rows from the community's, so the balance is the list's balance.
  const refId = (v: any) => (v == null ? null : typeof v === "object" ? v.id : v);
  const mine = {
    allocations: read.allocations.filter((a) => refId(a.fund) === id),
    expenses: read.expenses.filter((e) => (refId(e.fund) ?? (isOperating ? id : null)) === id),
    // A bank move is not in the balance, so it is not a row either.
    transfers: read.transfers.filter((t) => (refId(t.from_fund) === id || refId(t.to_fund) === id) && !isBankMove(t)),
    // Online payment fees the community covered (D-4): Operating's money out.
    coveredFees: isOperating ? read.coveredFees : [],
    loans: read.loans.filter((l) => (l.fund ?? (isOperating ? id : null)) === id),
  };
  const b = fundBalances({ funds: funds as FundRow[], ...mine }).find((x) => x.fundId === id)!;

  const books = viewer.view === "books";
  const detail = books || OWNER_DETAIL_KINDS.includes(fund.kind);
  const base = { viewer: { view: viewer.view, isAdmin: viewer.isAdmin, canEnter: viewer.canEnter }, detail };
  const brief = { id: fund.id, name: fund.name, kind: fund.kind, status: fund.status ?? "active", purpose: fund.purpose ?? null };
  if (!books && !detail) return { ...base, fund: brief, balance: { balance: b.balance, target: b.target, progress: b.progress }, rows: [], total: 0 };

  type Row = { type: string; date: string | null; amount: number; [k: string]: unknown };
  const rows: Row[] = [];
  const from = day(fund.opening_balance_date);
  const inside = (d: string | null) => !(from && d && d < from);

  if (books) {
    for (const a of mine.allocations)
      if (inside(day(a.date)))
        rows.push({
          type: "allocation", id: a.id, kind: a.kind, date: day(a.date), amount: num(a.amount), paymentRequest: refId(a.payment_request),
          member: a.member ? { id: a.member.id, name: [a.member.first_name, a.member.last_name].filter(Boolean).join(" ") || null } : null,
        });
  } else {
    // Owners: money in by month, never a household.
    const byMonth = new Map<string, number>();
    for (const a of mine.allocations) {
      const d = day(a.date);
      if (!d || !inside(d)) continue;
      const m = `${d.slice(0, 7)}-01`;
      byMonth.set(m, Math.round(((byMonth.get(m) ?? 0) + num(a.amount)) * 100) / 100);
    }
    for (const [date, amount] of byMonth) rows.push({ type: "money_in_month", date, amount });
  }
  for (const e of mine.expenses) {
    const d = day(e.paid_date ?? e.expense_date);
    if (inside(d)) rows.push({ type: "expense", id: e.id, date: d, amount: num(e.amount), title: e.title, vendor: e.vendor ?? null });
  }
  // Covered fees, one row a month as Finances shows them, so the list still adds up to the balance.
  const feesByMonth = new Map<string, number>();
  for (const c of mine.coveredFees) {
    const d = day(c.date);
    if (!d || !inside(d)) continue;
    const m = `${d.slice(0, 7)}-01`;
    feesByMonth.set(m, Math.round(((feesByMonth.get(m) ?? 0) + num(c.amount)) * 100) / 100);
  }
  for (const [date, amount] of feesByMonth) rows.push({ type: "expense", id: null, date, amount, title: COVERED_FEE_TITLE, vendor: null });
  // Loan money, so the list adds up: no lender and no loan name, which an owner may not see here.
  for (const l of mine.loans) {
    if (l.amount && inside(l.date)) rows.push({ type: l.amount > 0 ? "loan_received" : "loan_repaid", date: l.date, amount: Math.abs(l.amount) });
  }
  for (const t of mine.transfers) {
    const out = refId(t.from_fund) === id;
    const other = nameOf.get(refId(out ? t.to_fund : t.from_fund));
    const d = day(t.date);
    if (!inside(d)) continue;
    rows.push({
      type: out ? "transfer_out" : "transfer_in", id: t.id, date: d, amount: num(t.amount), reason: t.reason ?? null,
      // An owner is not told the name of a fund they cannot see.
      otherFund: books || other?.owner_visible ? (other?.name ?? null) : "another fund",
    });
  }
  rows.sort((x, y) => String(y.date ?? "").localeCompare(String(x.date ?? "")));

  const limit = moneyLimit(event, 50, 200);
  const offset = Math.max(0, Math.floor(Number(q.offset)) || 0);
  return {
    ...base,
    fund: books ? fundOut(fund) : brief,
    balance: b,
    rows: rows.slice(offset, offset + limit),
    total: rows.length,
    limit,
    offset,
  };
});
