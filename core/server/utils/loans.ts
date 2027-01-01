/**
 * Bank loans, the board's side (docs/plan-loan-tracking.md §3, §6.2, LN.4).
 *
 * Read: a board seat, an admin or a manager with the bookkeeper grant. Add,
 * change, record and void: an admin or the Treasurer. Owners get nothing here;
 * their card is Finances' own (LN.6). Every id a caller sends is looked up
 * inside their community, so another community's is 404.
 *
 * Dated from the books start, an entry also makes its interest and fee expenses
 * and names the bank account it went through (LN.7, loan-spending.ts). Record
 * for a Loan on a feed row is `recordRowForLoan`; an undo voids all of it.
 */
import { NOT_REFERENCE } from "#core/shared/vendors/history";
import type { H3Event } from "h3";
import { deleteItem, readFile, updateItem } from "@directus/sdk";
import { streamDirectusFile } from "#core/server/utils/asset-stream";
import { bankGate, bankRefId, guardBank, isBeforeStart, refuseBank, refuseBeforeStart, TRANSACTION_FIELDS, transactionOut } from "#core/server/utils/bank";
import { auditLoanSpending, contractorSpending, loanEntryId, loanRowEntryIds, loanSpending, loanUndo } from "#core/server/utils/loan-spending";
import { loanRowsOf, splitLoanOf } from "#core/server/utils/loan-split";
import { createAs } from "#core/server/utils/create-as";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { requireFinancesModule, requireFinancesViewer } from "#core/server/utils/finances-viewer";
import { postLedgerSafely } from "#core/server/utils/ledger-post";
import { withKeyedLock } from "#core/server/utils/keyed-lock";
import { storeRecordUpload, type UploadPart } from "#core/server/utils/private-uploads";
import { booksStartFrom, booksStartSpecs, FEED_ONLY } from "#core/shared/bank/past-rows";
import { addDays } from "#core/shared/loans/days";
import { readSchedule } from "#core/shared/loans/schedule-csv";
import { vendorLabel } from "#core/shared/finance/vendors";
import { principalInYear } from "#core/shared/loans/year-principal";
import { balancesByMember } from "#core/shared/money/member-balance";
import { OPEN_CHARGE_STATUSES } from "#core/server/utils/receivables";
import { CONTRACTOR_NOTE } from "#core/shared/loans/contractor";
import { EXPENSE_CATEGORY_KEYS, expenseCategoryLabel } from "#core/shared/finance/categories";
import { planLoanRows } from "#core/shared/loans/split-rows";
import { loanFigures, termsFrom, toCents, type ViewLine } from "#core/shared/loans/view";
import { loanWarnings, type WarningAccount } from "#core/shared/loans/warnings";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { capabilitiesFor } from "#core/shared/permissions";
import { isUuid } from "#core/shared/uuid";

const MAX_FILE_BYTES = 4 * 1024 * 1024;
const LOANS = "hoa_loans";
const TERMS = "hoa_loan_terms";
const ENTRIES = "hoa_loan_entries";
const FILES = "hoa_loan_files";
const LOAN_FIELDS = [
  "id", "title", "purpose", "lender.id", "lender.company", "lender.name", "loan_mask", "fund.id", "fund.name", "credit_limit", "draw_until", "start_date", "opening_owed", "opening_owed_on",
  "pay_from.id", "autopay_required", "deposit_required", "deposit_accounts", "deposit_note", "rate_if_broken", "early_note", "assessments_pledged", "owner_visible", "status",
];

const refuse = (statusCode: number, message: string, data?: Record<string, unknown>): never => {
  throw createError({ statusCode, message, ...(data ? { data } : {}) });
};
const notFound = (what = "loan"): never => refuse(404, `That ${what} was not found.`);
// The collection is a runtime name, so the builders are used untyped, as in create-as.ts.
const patch = (collection: string, id: string, data: Record<string, unknown>) => (updateItem as any)(collection, id, data);
const drop = (collection: string, id: string) => (deleteItem as any)(collection, id);
const idOf = (v: any): string | null => (v == null ? null : typeof v === "object" ? String(v.id) : String(v));
const request = <T = any>(op: any) => guardBank(() => getTypedDirectus().request(op)) as Promise<T>;
const read = (specs: Record<string, any>) => guardBank(() => readItemsBatch<string>(specs)) as Promise<Record<string, any[]>>;
const inOrg = (orgId: string, extra: Record<string, unknown> = {}) => ({ organization: { _eq: orgId }, ...extra });

export interface LoanActor {
  orgId: string;
  userId: string;
  canManage: boolean;
  today: string;
  booksStart: string | null;
}

export async function loanActor(event: H3Event, given: unknown, write = false): Promise<LoanActor> {
  await requireUserSession(event);
  const orgId = String(given ?? "").trim();
  if (!isUuid(orgId)) refuse(400, "orgId is required");
  const rows = await read({
    members: { ...orgMembersSpec(orgId), fields: [...orgMembersSpec(orgId).fields!, "member_type"] },
    org: { collection: "hoa_organizations", fields: ["id", "timezone", "owners_see_finances", "month_totals_on"], filter: { id: { _eq: orgId } }, limit: 1 },
    ...booksStartSpecs(orgId),
  });
  const org = rows.org?.[0] ?? null;
  const viewer = await requireFinancesViewer(event, orgId, rows.members!, org);
  if (viewer !== "board") refuse(403, "Bank loans are for the board.");
  await requireFinancesModule(event, orgId, viewer, org);
  const hats = await orgHatsFrom(event, rows.members!, seatsOfMembers(rows.members as any[], orgId));
  const canManage = hats.isAdmin || capabilitiesFor(hats.offices).includes("money:bill");
  if (write && !canManage) refuse(403, "Only an admin or the Treasurer can change a loan.");
  return { orgId, userId: hats.userId, canManage, today: localIsoDate(orgTimeZone(org), new Date()), booksStart: booksStartFrom(rows) };
}

// ── Input ────────────────────────────────────────────────────────────────────

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const blank = (v: unknown) => v == null || v === "";
function textOf(v: unknown, max: number, name: string, required = false): string | null {
  const s = String(v ?? "").trim();
  if (!s) return required ? refuse(400, `${name} is required.`) : null;
  if (s.length > max) refuse(400, `${name} is too long.`);
  return s;
}
function dayOf(v: unknown, name: string, required = false): string | null {
  if (blank(v)) return required ? refuse(400, `${name} is required.`) : null;
  const s = String(v);
  if (!DAY.test(s) || addDays(s, 0) !== s) refuse(400, `${name} is not a date.`);
  return s;
}
/** Dollars as typed, never negative, to the cent. */
function moneyOf(v: unknown, name: string, required = false): number | null {
  if (blank(v)) return required ? refuse(400, `${name} is required.`) : null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n >= 1e10) refuse(400, `${name} is not an amount.`);
  return Math.round(n * 100) / 100;
}

async function ownedId(orgId: string, collection: string, v: unknown, what: string): Promise<string | null> {
  if (blank(v)) return null;
  const id = String(v);
  if (!isUuid(id)) notFound(what);
  const rows = await read({ it: { collection, fields: ["id"], filter: inOrg(orgId, { id: { _eq: id } }), limit: 1 } });
  return rows.it?.[0] ? id : notFound(what);
}

/** The record's fields that `body` names, checked. */
async function loanValues(orgId: string, body: Record<string, any>) {
  const out: Record<string, unknown> = {};
  const has = (k: string) => body[k] !== undefined;
  const texts: Array<[string, number, string]> = [["purpose", 2000, "What it paid for"], ["deposit_note", 500, "How the lender measures it"], ["rate_if_broken", 500, "What happens"], ["early_note", 2000, "Rules on paying early"]];
  for (const [k, max, name] of texts) if (has(k)) out[k] = textOf(body[k], max, name);
  if (has("title")) out.title = textOf(body.title, 200, "Name", true);
  if (has("loan_mask")) {
    const mask = textOf(body.loan_mask, 4, "Last 4 of the loan number");
    if (mask && !/^[0-9A-Za-z]{1,4}$/.test(mask)) refuse(400, "Give only the last 4 of the loan number.");
    out.loan_mask = mask;
  }
  if (has("start_date")) out.start_date = dayOf(body.start_date, "Day the loan was signed", true);
  for (const k of ["draw_until", "opening_owed_on"]) if (has(k)) out[k] = dayOf(body[k], "Date");
  for (const k of ["credit_limit", "opening_owed", "deposit_required"]) if (has(k)) out[k] = moneyOf(body[k], "Amount");
  for (const k of ["autopay_required", "assessments_pledged", "owner_visible"]) if (has(k)) out[k] = body[k] === true;
  if (has("status")) {
    if (!["active", "paid_off"].includes(body.status)) refuse(400, "That is not a status.");
    out.status = body.status;
  }
  if (has("lender")) out.lender = await ownedId(orgId, "hoa_vendors", body.lender, "lender");
  if (has("fund")) out.fund = await ownedId(orgId, "finance_funds", body.fund, "fund");
  if (has("pay_from")) out.pay_from = await ownedId(orgId, "bank_accounts", body.pay_from, "account");
  if (has("deposit_accounts")) {
    const ids = Array.isArray(body.deposit_accounts) ? body.deposit_accounts.slice(0, 20) : [];
    for (const id of ids) await ownedId(orgId, "bank_accounts", id, "account");
    out.deposit_accounts = ids.map(String);
  }
  return out;
}

const bothOrNeither = (r: Record<string, any>) => {
  if ((r.opening_owed == null) !== (r.opening_owed_on == null)) refuse(400, "Give both what was owed and the day, or neither.");
};

function termsValues(body: Record<string, any>) {
  const rate = Number(body.rate);
  if (blank(body.rate) || !Number.isFinite(rate) || rate < 0 || rate > 100) refuse(400, "Give the yearly rate.");
  if (!["interest_only", "equal", "none"].includes(body.pays)) refuse(400, "Say what is paid.");
  const dayCount = body.day_count || "month";
  if (!["month", "actual_360", "actual_365"].includes(dayCount)) refuse(400, "Say how the lender works out interest.");
  const reason = body.reason || "start";
  if (!["start", "rate_change", "new_stage", "early_paydown", "other"].includes(reason)) refuse(400, "That is not a reason.");
  const first = dayOf(body.first_due, "First payment");
  const last = dayOf(body.last_due, "Last payment");
  if (first && last && last < first) refuse(400, "The last payment is before the first.");
  return {
    from_date: dayOf(body.from_date, "Since", true),
    rate: Math.round(rate * 10000) / 10000,
    pays: body.pays,
    payment: moneyOf(body.payment, "Each payment"),
    first_due: first,
    last_due: last,
    final_payment: moneyOf(body.final_payment, "Large last payment"),
    day_count: dayCount,
    reason,
  };
}

// ── Money entries ────────────────────────────────────────────────────────────

/** D3: an unknown split is never recorded as all principal, which would hide the interest from spending. */
const NEED_INTEREST = "Give the interest. Type 0 if there was none.";
const KINDS = ["draw", "payment", "early_paydown", "added", "statement"];

function entryValues(actor: LoanActor, body: Record<string, any>) {
  const kind = String(body.kind ?? "");
  if (!KINDS.includes(kind)) refuse(400, "Say what happened.");
  const date = dayOf(body.date, "Date", true)!;
  if (date > actor.today) refuse(400, "That day has not come yet.");
  const note = textOf(body.note, 500, "Note");
  if (kind === "statement") {
    return { kind, date, note, lender_owed: moneyOf(body.lender_owed, "What the lender says is owed", true), lender_interest_ytd: moneyOf(body.lender_interest_ytd, "Interest paid this year") };
  }
  const principal = moneyOf(body.principal, "Principal") ?? 0;
  const paying = kind === "payment" || kind === "early_paydown";
  const interest = paying || kind === "added" ? (moneyOf(body.interest, "Interest") ?? 0) : 0;
  const fee = paying || kind === "added" ? (moneyOf(body.fee, "Fee") ?? 0) : 0;
  if (principal + interest + fee <= 0) refuse(400, "Give the amount.");
  if (kind === "payment" && blank(body.interest)) refuse(400, NEED_INTEREST);
  return { kind, date, note, principal, interest, fee };
}

/** Dated from the books start: the entry is the books' own, not Past Years'. */
const afterStart = (actor: LoanActor, date: string) => !!actor.booksStart && date >= actor.booksStart;

/** A draw marked Paid Straight to a Contractor (§4.2): who and the category; how much is the draw. */
async function contractorOf(orgId: string, body: Record<string, any>) {
  if (!body.contractor || body.kind !== "draw") return null;
  const who = textOf(body.contractor.who, 200, "Who was paid", true)!;
  const category = String(body.contractor.category ?? "");
  if (!(EXPENSE_CATEGORY_KEYS as readonly string[]).includes(category) || category === "loan_interest") refuse(400, "Choose a category.");
  const rows = await read({ vendors: { collection: "hoa_vendors", fields: ["id", "company", "name"], filter: inOrg(orgId), limit: -1 } });
  const vendor = (rows.vendors ?? []).find((v) => vendorLabel(v).trim().toLowerCase() === who.toLowerCase());
  return { who, category, vendorId: (vendor?.id ?? null) as string | null };
}

/** The entry with the spending it makes, written in one nested create. */
async function writeEntry(event: H3Event, actor: LoanActor, loan: any, entry: Record<string, any>, reference: string | null, spend: boolean, contractor: Awaited<ReturnType<typeof contractorOf>> = null) {
  const made = spend
    ? loanSpending({
        orgId: actor.orgId,
        userId: actor.userId,
        entryId: entry.id,
        date: entry.date,
        interest: entry.interest ?? 0,
        fee: entry.fee ?? 0,
        fund: idOf(loan.fund),
        lender: loan.lender ? { id: idOf(loan.lender)!, name: vendorLabel(loan.lender) } : null,
        reference,
      })
    : {};
  // Only before the books start is it on the loan alone: from then, and with no start, it is spending too.
  const spending =
    contractor && !(actor.booksStart && entry.date < actor.booksStart)
      ? contractorSpending({ orgId: actor.orgId, userId: actor.userId, entryId: entry.id, date: entry.date, interest: 0, fee: 0, fund: idOf(loan.fund), lender: null, reference: null, amount: entry.principal, ...contractor })
      : made;
  await guardBank(() => createAs(ENTRIES, { ...entry, ...spending, organization: actor.orgId, loan: loan.id }, actor.userId));
  await auditLoanSpending(actor.orgId, await requireUserSession(event), spending);
  await postLedgerSafely(actor.orgId);
}

/** All the money one entry moved, in cents. */
const entryCents = (e: Record<string, any>) => (toCents(e.principal) ?? 0) + (toCents(e.interest) ?? 0) + (toCents(e.fee) ?? 0);

/**
 * The other way round: this money may be on the loan already, typed by hand or
 * recorded from a row the bank took back and sent again. Asks until `confirmed`.
 */
async function askIfOnLoan(actor: LoanActor, loanId: string, date: string, cents: number, confirmed: boolean) {
  if (confirmed) return;
  const rows = await read({
    near: {
      collection: ENTRIES,
      fields: ["id", "date", "kind", "principal", "interest", "fee", "note", "bank_row.id", "bank_row.removed_at"],
      filter: inOrg(actor.orgId, { loan: { _eq: loanId }, voided_at: { _null: true }, date: { _between: [addDays(date, -5), addDays(date, 5)] } }),
      limit: -1,
    },
  });
  const kinds = cents > 0 ? ["draw"] : ["payment", "early_paydown"];
  const had = (rows.near ?? []).find((e) => kinds.includes(e.kind) && entryCents(e) === Math.abs(cents) && !String(e.note ?? "").startsWith(CONTRACTOR_NOTE) && (!e.bank_row || e.bank_row.removed_at));
  if (had) refuse(409, `This loan already has the same amount on ${String(had.date).slice(0, 10)}${had.bank_row ? ", from a row the bank took back" : ", typed by hand"}. Is it this one?`, { code: "maybe_on_loan", entry: had.id });
}

/** §5.1: a bank row of the same amount within 5 days may be this one. Asks until `confirmed`. */
async function askIfInBank(actor: LoanActor, values: Record<string, any>, account: string | null, confirmed: boolean) {
  if (confirmed || values.kind === "statement" || values.kind === "added") return;
  const total = values.principal + values.interest + values.fee;
  const amount = values.kind === "draw" ? total : -total;
  const rows = await read({
    near: {
      collection: "bank_transactions",
      fields: ["id", "date", "amount"],
      filter: inOrg(actor.orgId, { removed_at: { _null: true }, amount: { _eq: amount.toFixed(2) }, date: { _between: [addDays(values.date, -5), addDays(values.date, 5)] }, ...(account ? { account: { _eq: account } } : {}) }),
      limit: 1,
    },
  });
  const row = rows.near?.[0];
  if (row) refuse(409, `The bank shows the same amount on ${String(row.date).slice(0, 10)}. Is it this one?`, { code: "maybe_bank_row", row: row.id });
}

const keyOf = (orgId: string, v: unknown) => {
  const key = textOf(v, 36, "Key");
  return key ? `${orgId}:${key}` : null;
};

async function byKey(orgId: string, collection: string, key: string | null): Promise<string | null> {
  if (!key) return null;
  const rows = await read({ it: { collection, fields: ["id"], filter: inOrg(orgId, { client_key: { _eq: key } }), limit: 1 } });
  return rows.it?.[0]?.id ?? null;
}

// ── Reading ──────────────────────────────────────────────────────────────────

async function loanRow(orgId: string, id: unknown) {
  if (!isUuid(String(id))) notFound();
  const rows = await read({ loan: { collection: LOANS, fields: LOAN_FIELDS, filter: inOrg(orgId, { id: { _eq: String(id) }, status: { _neq: "removed" } }), limit: 1 } });
  return rows.loan?.[0] ?? notFound();
}

/** The loans with their rows: two reads however many loans there are. */
async function loansWith(actor: LoanActor, loans: any[]) {
  if (!loans.length) return [];
  const ids = loans.map((l) => l.id);
  const fundIds = loans.flatMap((l) => (l.fund ? [idOf(l.fund)!] : []));
  const of = (collection: string, fields: string[], sort: string[]) => ({ collection, fields, sort, filter: inOrg(actor.orgId, { loan: { _in: ids } }), limit: -1 });
  const rows = await read({
    terms: of(TERMS, ["id", "loan", "from_date", "rate", "pays", "payment", "first_due", "last_due", "final_payment", "day_count", "schedule", "reason"], ["from_date"]),
    entries: of(ENTRIES, ["id", "loan", "date", "kind", "principal", "interest", "fee", "lender_owed", "lender_interest_ytd", "bank_row", "bank_account", "note", "voided_at"], ["date"]),
    files: of(FILES, ["id", "loan", "entry", "kind", "title", "dated"], ["dated"]),
    accounts: { collection: "bank_accounts", fields: ["id", "name", "mask", "balance_current", "balance_at"], filter: inOrg(actor.orgId), limit: -1 },
    // Every line and row: a payment not yet split names no loan.
    lines: { collection: "bank_row_lines", fields: ["id", "loan", "row", "amount", "kind", "category", "vendor", "note", "confirmed_by", "suggested_reason"], sort: ["id"], filter: inOrg(actor.orgId), limit: -1 },
    rows: { collection: "bank_transactions", fields: ["id", "account", "date", "amount", "name", "merchant", "source", "vendor", "pending", "removed_at", "payee_key"], filter: inOrg(actor.orgId), limit: -1 },
    // §9: assessments still to come in for each loan's fund.
    ...(fundIds.length
      ? { charges: { collection: "payment_requests", fields: ["member", "status", "amount", "amount_paid", "amount_remaining", "fund"], filter: inOrg(actor.orgId, { fund: { _in: fundIds }, request_type: { _eq: "assessment" }, status: { _in: [...OPEN_CHARGE_STATUSES] }, member: { _nnull: true } }), limit: -1 } }
      : {}),
  });
  // A row the bank or its statement took back is in no total of Past Years or the ledger, so not in the loan's either.
  const dateOf = new Map((rows.rows ?? []).filter((r) => !r.removed_at).map((r) => [String(r.id), String(r.date).slice(0, 10)]));
  const bankRows = loanRowsOf(rows.rows ?? [], rows.lines ?? [], actor.booksStart);
  const gone = new Set((rows.rows ?? []).filter((r) => r.removed_at).map((r) => String(r.id)));
  const accountOf = new Map((rows.rows ?? []).map((r) => [String(r.id), idOf(r.account)]));
  const lastRow = new Map<string, string>();
  for (const r of rows.rows ?? []) {
    const account = idOf(r.account);
    const date = String(r.date).slice(0, 10);
    if (account && !r.removed_at && !r.pending && date > (lastRow.get(account) ?? "")) lastRow.set(account, date);
  }
  const accounts = new Map<string, WarningAccount>(
    (rows.accounts ?? []).map((a) => [
      String(a.id),
      { name: [a.name, a.mask ? `••${a.mask}` : ""].filter(Boolean).join(" "), balance: toCents(a.balance_current), asOf: a.balance_at ? String(a.balance_at).slice(0, 10) : null, lastRow: lastRow.get(String(a.id)) ?? null },
    ]),
  );

  return loans.map((loan) => {
    const mine = (list: any[] | undefined) => (list ?? []).filter((r) => idOf(r.loan) === loan.id);
    const lines: ViewLine[] = mine(rows.lines).flatMap((l) => {
      const date = dateOf.get(idOf(l.row)!);
      return date ? [{ ...l, row: idOf(l.row)!, date }] : [];
    });
    const terms = mine(rows.terms);
    const plan = planLoanRows({ loan: splitLoanOf(loan, terms, mine(rows.entries)), onlyLoan: loans.length === 1, rows: bankRows });
    const waiting = plan.rows.map((p) => ({ date: p.row.date, cents: -p.row.cents, name: p.row.name, needsInterest: p.left === "not_known", old: p.old }));
    const entries = mine(rows.entries);
    const figures = loanFigures({ loan, terms, entries, lines, today: actor.today, waiting });
    const entryAccount = new Map(entries.map((e) => [String(e.id), idOf(e.bank_account) ?? accountOf.get(idOf(e.bank_row) ?? "") ?? null]));
    const warnings =
      loan.status === "active"
        ? loanWarnings({
            today: actor.today,
            lenderName: loan.lender ? vendorLabel(loan.lender) : null,
            startDate: String(loan.start_date).slice(0, 10),
            openingOwedOn: loan.opening_owed_on ? String(loan.opening_owed_on).slice(0, 10) : null,
            owed: figures.owed,
            payFrom: idOf(loan.pay_from),
            autopayRequired: !!loan.autopay_required,
            drawUntil: loan.draw_until ? String(loan.draw_until).slice(0, 10) : null,
            depositRequired: toCents(loan.deposit_required),
            depositAccounts: Array.isArray(loan.deposit_accounts) ? loan.deposit_accounts.map(String) : [],
            depositNote: loan.deposit_note ?? null,
            rateIfBroken: loan.rate_if_broken ?? null,
            terms: terms.map(termsFrom).sort((a, b) => a.from.localeCompare(b.from)),
            accounts,
            payments: figures.happened.flatMap((h) => (h.kind === "payment" || h.kind === "early_paydown" ? [{ date: h.date, accountId: h.from === "bank" ? (accountOf.get(h.id) ?? null) : (entryAccount.get(h.id) ?? null) }] : [])),
            waiting,
            next: figures.next,
            paidOffBy: figures.paidOffBy,
            check: figures.check,
            takenBack: entries.flatMap((e) => (!e.voided_at && gone.has(idOf(e.bank_row) ?? "") ? [{ date: String(e.date).slice(0, 10), cents: entryCents(e) }] : [])),
          })
        : [];
    return {
      id: loan.id as string,
      title: loan.title as string,
      purpose: (loan.purpose ?? null) as string | null,
      lender: loan.lender ? { id: idOf(loan.lender)!, name: vendorLabel(loan.lender) } : null,
      fund: loan.fund ? { id: idOf(loan.fund)!, name: loan.fund.name as string } : null,
      payFrom: idOf(loan.pay_from),
      loanMask: (loan.loan_mask ?? null) as string | null,
      startDate: String(loan.start_date).slice(0, 10),
      drawUntil: loan.draw_until ? String(loan.draw_until).slice(0, 10) : null,
      openingOwed: toCents(loan.opening_owed),
      openingOwedOn: loan.opening_owed_on ? String(loan.opening_owed_on).slice(0, 10) : null,
      creditLimit: toCents(loan.credit_limit),
      autopayRequired: !!loan.autopay_required,
      depositRequired: toCents(loan.deposit_required),
      depositAccounts: (Array.isArray(loan.deposit_accounts) ? loan.deposit_accounts : []) as string[],
      depositNote: (loan.deposit_note ?? null) as string | null,
      rateIfBroken: (loan.rate_if_broken ?? null) as string | null,
      earlyNote: (loan.early_note ?? null) as string | null,
      assessmentsPledged: !!loan.assessments_pledged,
      ownerVisible: !!loan.owner_visible,
      status: loan.status as string,
      terms: terms.map((t) => ({ id: t.id as string, from: String(t.from_date).slice(0, 10), rate: Number(t.rate), pays: t.pays as string, payment: toCents(t.payment), reason: t.reason as string })).reverse(),
      // The file's own id is never sent out.
      files: mine(rows.files).map((f) => ({ id: f.id as string, kind: f.kind as string, title: (f.title ?? "Document") as string, dated: f.dated ? String(f.dated).slice(0, 10) : null, entry: idOf(f.entry) })),
      /** Payments to this lender still to be split, oldest first. */
      waiting,
      ...figures,
      /** Cents of assessments billed to the loan's fund and not yet paid; null with none. */
      assessmentsToCome: loan.fund
        ? Math.round([...balancesByMember((rows.charges ?? []).filter((c) => idOf(c.fund) === idOf(loan.fund)) as any[]).values()].reduce((s, v) => s + v, 0) * 100) || null
        : null,
      /** The lender's list of payments on the current terms, if one was uploaded. */
      list: listOf(terms),
      /** Worst first; the board's alone, as this whole answer is. */
      warnings,
    };
  });
}

const listOf = (terms: any[]) => {
  const lines = [...terms].reverse().find((t) => Array.isArray(t.schedule) && t.schedule.length)?.schedule as Array<{ due: string }> | undefined;
  return lines ? { count: lines.length, through: lines[lines.length - 1]!.due } : null;
};

export type LoanView = Awaited<ReturnType<typeof loansWith>>[number];

export async function listLoans(event: H3Event, orgId: unknown) {
  const actor = await loanActor(event, orgId);
  const rows = await read({
    loans: { collection: LOANS, fields: LOAN_FIELDS, filter: inOrg(actor.orgId, { status: { _neq: "removed" } }), sort: ["status", "start_date"], limit: -1 },
    ...(actor.canManage
      ? {
          vendors: { collection: "hoa_vendors", fields: ["id", "company", "name"], filter: inOrg(actor.orgId, NOT_REFERENCE), sort: ["company", "name"], limit: -1 },
          funds: { collection: "finance_funds", fields: ["id", "name"], filter: inOrg(actor.orgId), sort: ["name"], limit: -1 },
          accounts: { collection: "bank_accounts", fields: ["id", "name", "mask"], filter: inOrg(actor.orgId), sort: ["name"], limit: -1 },
        }
      : {}),
  });
  return {
    canManage: actor.canManage,
    today: actor.today,
    booksStart: actor.booksStart,
    loans: await loansWith(actor, rows.loans ?? []),
    options: {
      vendors: (rows.vendors ?? []).map((v) => ({ id: v.id as string, name: vendorLabel(v) })),
      funds: (rows.funds ?? []).map((f) => ({ id: f.id as string, name: f.name as string })),
      accounts: (rows.accounts ?? []).map((a) => ({ id: a.id as string, name: [a.name, a.mask ? `••${a.mask}` : ""].filter(Boolean).join(" ") })),
    },
  };
}

export type LoanList = Awaited<ReturnType<typeof listLoans>>;

/**
 * An accountant may already have entered the loan in the fund ledger by hand
 * (account 2300, no loan named). Recording it again would count the debt twice.
 */
async function stopIfEnteredByHand(orgId: string) {
  const rows = await read({ lines: { collection: "ledger_lines", fields: ["id", "fund.id", "fund.name", "amount_cents"], filter: inOrg(orgId, { account: { _eq: "2300" }, loan: { _null: true } }), limit: -1 } });
  const owed = new Map<string, number>();
  for (const l of rows.lines ?? []) {
    const fund = String(l.fund?.name ?? "a fund");
    owed.set(fund, (owed.get(fund) ?? 0) - Number(l.amount_cents));
  }
  const found = [...owed].filter(([, cents]) => cents).map(([fund, cents]) => ({ fund, cents }));
  if (!found.length) return;
  const said = found.map((f) => `${(f.cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" })} in ${f.fund}`).join(" and ");
  refuse(409, `The books already show bank loan money entered by hand: ${said}. Reverse that entry first, then add the loan here, so it is not counted twice.`, { code: "loan_entered_by_hand", found });
}

/** GET /api/org/loans/notes: what the budget page and the assessment wizard say about loans. */
export async function loanNotes(event: H3Event, orgId: unknown, from: unknown, to: unknown) {
  const actor = await loanActor(event, orgId);
  const rows = await read({ loans: { collection: LOANS, fields: LOAN_FIELDS, filter: inOrg(actor.orgId, { status: { _eq: "active" } }), limit: -1 } });
  const loans: any[] = rows.loans ?? [];
  const pledged = loans.filter((l) => l.assessments_pledged && l.fund).map((l) => ({ fund: idOf(l.fund)!, lender: l.lender ? vendorLabel(l.lender) : "your lender" }));
  const start = dayOf(from, "Start");
  const end = dayOf(to, "End");
  if (!start || !end || !loans.length) return { pledged, principal: null as number | null };
  const terms = await read({
    terms: { collection: TERMS, fields: ["loan", "from_date", "rate", "pays", "payment", "first_due", "last_due", "final_payment", "day_count", "schedule"], filter: inOrg(actor.orgId, { loan: { _in: loans.map((l) => l.id) } }), sort: ["from_date"], limit: -1 },
  });
  let principal = 0;
  for (const view of await loansWith(actor, loans)) {
    principal +=
      principalInYear({
        from: start,
        to: end,
        today: actor.today,
        terms: (terms.terms ?? []).filter((t) => idOf(t.loan) === view.id).map(termsFrom),
        owed: view.owed,
        paid: view.happened.filter((h) => h.kind === "payment"),
      }) ?? 0;
  }
  return { pledged, principal: principal || null };
}

/** The lender's list of payments (§4.3): replaces the one before; labelled payments stay as confirmed. */
export async function addSchedule(event: H3Event, id: unknown, body: Record<string, any>) {
  const actor = await loanActor(event, body.orgId, true);
  const loan = await loanRow(actor.orgId, id);
  const text = String(body.csv ?? "");
  if (text.length > 200_000) refuse(400, "That file is too large for a list of payments.");
  const parsed = readSchedule(text);
  if ("error" in parsed) return refuse(400, parsed.error);
  return withKeyedLock(`loan:${actor.orgId}`, async () => {
    const rows = await read({ terms: { collection: TERMS, fields: ["id"], filter: inOrg(actor.orgId, { loan: { _eq: loan.id } }), limit: -1 } });
    if (!rows.terms?.length) refuse(409, "Add the rate and payments first, then the list.");
    // Every stage so far: a due date is looked up under the terms in force then.
    for (const t of rows.terms!) await request(patch(TERMS, t.id, { schedule: parsed.lines }));
    return { count: parsed.lines.length };
  });
}

// ── Writing ──────────────────────────────────────────────────────────────────

/** Step 1 is required; a rate and draws given with it are checked before anything is written. */
export async function addLoan(event: H3Event, body: Record<string, any>) {
  const actor = await loanActor(event, body.orgId, true);
  const values = await loanValues(actor.orgId, body);
  if (!values.title) refuse(400, "Name is required.");
  if (!values.start_date) refuse(400, "Day the loan was signed is required.");
  bothOrNeither(values);
  delete values.owner_visible;
  delete values.status;
  const terms = body.terms ? termsValues(body.terms) : null;
  const draws = (Array.isArray(body.draws) ? body.draws.slice(0, 20) : []).map((d: any) => entryValues(actor, { ...d, kind: "draw" }));
  if (draws.some((d) => afterStart(actor, d.date))) {
    refuse(409, `A draw dated ${actor.booksStart} or later is recorded from the bank, or on the loan's page once the loan is saved.`, { code: "books_started" });
  }
  const key = keyOf(actor.orgId, body.clientKey);

  return withKeyedLock(`loan:${actor.orgId}`, async () => {
    const had = await byKey(actor.orgId, LOANS, key);
    if (had) return { id: had };
    await stopIfEnteredByHand(actor.orgId);
    const loan = await guardBank(() => createAs<{ id: string }>(LOANS, { ...values, organization: actor.orgId, client_key: key }, actor.userId));
    if (terms) await guardBank(() => createAs(TERMS, { ...terms, organization: actor.orgId, loan: loan.id }, actor.userId));
    for (const draw of draws) await guardBank(() => createAs(ENTRIES, { ...draw, organization: actor.orgId, loan: loan.id }, actor.userId));
    await postLedgerSafely(actor.orgId);
    return { id: loan.id };
  });
}

export async function changeLoan(event: H3Event, id: unknown, body: Record<string, any>) {
  const actor = await loanActor(event, body.orgId, true);
  const loan = await loanRow(actor.orgId, id);
  const values = await loanValues(actor.orgId, body);
  bothOrNeither({ opening_owed: loan.opening_owed, opening_owed_on: loan.opening_owed_on, ...values });
  if (Object.keys(values).length) {
    await request(patch(LOANS, loan.id, { ...values, user_updated: actor.userId }));
    await postLedgerSafely(actor.orgId);
  }
  return { id: loan.id };
}

export async function removeLoan(event: H3Event, orgId: unknown, id: unknown) {
  const actor = await loanActor(event, orgId, true);
  const loan = await loanRow(actor.orgId, id);
  return withKeyedLock(`loan:${actor.orgId}`, async () => {
    const mine = (collection: string) => ({ collection, fields: ["id"], filter: inOrg(actor.orgId, { loan: { _eq: loan.id } }), limit: 1 });
    const rows = await read({ entries: mine(ENTRIES), lines: mine("bank_row_lines"), files: mine(FILES) });
    if (rows.entries?.length || rows.lines?.length) refuse(409, "This loan has payments or other history, so it can't be deleted.");
    if (rows.files?.length) refuse(409, "Remove its documents first.");
    await request(drop(LOANS, loan.id));
    await postLedgerSafely(actor.orgId);
    return { id: loan.id };
  });
}

export async function addTerms(event: H3Event, id: unknown, body: Record<string, any>) {
  const actor = await loanActor(event, body.orgId, true);
  const loan = await loanRow(actor.orgId, id);
  const values = termsValues(body);
  return withKeyedLock(`loan:${actor.orgId}`, async () => {
    // Not asked when terms change: the lender counts interest as it did before.
    if (blank(body.day_count)) {
      const before = await read({ it: { collection: TERMS, fields: ["id", "day_count"], filter: inOrg(actor.orgId, { loan: { _eq: loan.id } }), sort: ["-from_date"], limit: 1 } });
      if (before.it?.[0]?.day_count) values.day_count = before.it[0].day_count;
    }
    // The same terms sent twice are one row.
    const rows = await read({ same: { collection: TERMS, fields: ["id", "rate", "pays", "payment", "first_due", "last_due"], filter: inOrg(actor.orgId, { loan: { _eq: loan.id }, from_date: { _eq: values.from_date } }), limit: -1 } });
    const same = (rows.same ?? []).find(
      (t) => Number(t.rate) === values.rate && t.pays === values.pays && toCents(t.payment) === toCents(values.payment) && (t.first_due ?? null) === values.first_due && (t.last_due ?? null) === values.last_due,
    );
    if (same) return { id: same.id as string };
    const row = await guardBank(() => createAs<{ id: string }>(TERMS, { ...values, organization: actor.orgId, loan: loan.id }, actor.userId));
    return { id: row.id };
  });
}

export async function addEntry(event: H3Event, id: unknown, body: Record<string, any>) {
  const actor = await loanActor(event, body.orgId, true);
  const loan = await loanRow(actor.orgId, id);
  const values = entryValues(actor, body);
  const contractor = await contractorOf(actor.orgId, body);
  // The lender paid it: no bank account, and no bank row to ask about.
  const account = contractor ? null : await ownedId(actor.orgId, "bank_accounts", body.bank_account, "account");
  if (contractor) values.note = `${CONTRACTOR_NOTE} ${contractor.who}, ${expenseCategoryLabel(contractor.category)}${values.note ? `. ${values.note}` : ""}`.slice(0, 500);
  const key = keyOf(actor.orgId, body.clientKey);
  return withKeyedLock(`loan:${actor.orgId}`, async () => {
    const had = await byKey(actor.orgId, ENTRIES, key);
    if (had) return { id: had };
    await askIfInBank(actor, values, account, !!contractor || body.confirmed === true);
    const after = values.kind !== "statement" && afterStart(actor, values.date);
    // Money that moved names the account it went through, or the books cannot post it.
    if (after && values.kind !== "added" && !contractor && !account) refuse(400, "Choose the bank account.", { code: "need_account" });
    const entry = { ...values, id: loanEntryId(), bank_account: values.kind === "added" ? null : account, client_key: key };
    await writeEntry(event, actor, loan, entry, null, after, contractor);
    return { id: entry.id };
  });
}

/** POST /api/org/bank/transactions/:id/record-loan (§4.5): a feed row becomes one entry. */
export async function recordRowForLoan(event: H3Event, rowId: string, body: Record<string, any>) {
  await requireUserSession(event);
  const actor = await loanActor(event, body.orgId, true);
  await bankGate(event, actor.orgId, "canMatch", "Matching a bank row");
  if (!isUuid(rowId)) refuseBank(404, "not_found");
  return withKeyedLock(`loan:${actor.orgId}`, async () => {
    const ids = loanRowEntryIds(actor.orgId, rowId);
    const rows = await read({
      row: { collection: "bank_transactions", fields: [...TRANSACTION_FIELDS], filter: inOrg(actor.orgId, { ...FEED_ONLY, id: { _eq: rowId } }), limit: 1 },
      accounts: { collection: "bank_accounts", fields: ["id", "status"], filter: inOrg(actor.orgId), limit: -1 },
      mine: { collection: ENTRIES, fields: ["id", "voided_at", "bank_row"], filter: inOrg(actor.orgId, { id: { _in: ids } }), limit: -1 },
    });
    const row = rows.row?.[0];
    const account = row ? (rows.accounts ?? []).find((a) => a.id === bankRefId(row.account)) : null;
    if (!row || !account || account.status === "hidden") refuseBank(404, "not_found");
    const mine = new Map((rows.mine ?? []).map((e) => [String(e.id), e]));
    const live = ids.find((id) => mine.has(id) && !mine.get(id)!.voided_at);
    // A replay: the entry and the match were written together.
    if (live && row.match_kind === "loan") return { id: live, transaction: transactionOut(row), replayed: true };
    if (isBeforeStart(row, actor.booksStart)) refuseBeforeStart(actor.booksStart, [rowId]);
    if (row.removed_at) refuse(409, "The bank no longer reports that row.", { code: "row_removed" });
    if (row.pending) refuse(409, "That row is still pending at the bank. Record it once it posts.", { code: "row_pending" });
    if ((row.match_kind ?? "none") !== "none") refuseBank(409, "already_matched");

    const loan = await loanRow(actor.orgId, body.loan);
    const amount = toCents(row.amount) ?? 0;
    if (!amount) refuse(400, "That row has no amount.");
    const moneyIn = amount > 0;
    const interest = toCents(moneyOf(body.interest, "Interest") ?? 0)!;
    const fee = toCents(moneyOf(body.fee, "Fee") ?? 0)!;
    if (moneyIn && (interest || fee)) refuse(400, "Money received from the lender has no interest or fee.");
    const principal = Math.abs(amount) - interest - fee;
    if (principal < 0) refuse(400, "The interest and fee are more than the payment.");
    if (!moneyIn && body.early !== true && blank(body.interest)) refuse(400, NEED_INTEREST);
    const date = String(row.date).slice(0, 10);
    const typedOn = loan.opening_owed_on ? String(loan.opening_owed_on).slice(0, 10) : null;
    if (typedOn && date <= typedOn) refuse(409, `What the lender said was owed on ${typedOn} already counts this row.`, { code: "before_opening" });
    await askIfOnLoan(actor, loan.id, date, amount, body.confirmed === true);
    const id = ids.find((x) => !mine.has(x)) ?? refuse(409, "This row was undone too many times. Record it on the loan's page instead.");

    // An undone entry whose second write failed still holds the row (the field is unique).
    const held = await read({ it: { collection: ENTRIES, fields: ["id"], filter: inOrg(actor.orgId, { bank_row: { _eq: rowId } }), limit: -1 } });
    for (const e of held.it ?? []) await request(patch(ENTRIES, e.id, { bank_row: null }));

    const name = String(row.merchant ?? row.name ?? "").replace(/\s+/g, " ").trim();
    const entry = {
      id,
      date,
      kind: moneyIn ? "draw" : body.early === true ? "early_paydown" : "payment",
      principal: principal / 100,
      interest: interest / 100,
      fee: fee / 100,
      bank_account: account!.id,
      bank_row: { id: rowId, match_kind: "loan", matched_by: actor.userId, matched_at: new Date().toISOString() },
    };
    await writeEntry(event, actor, loan, entry, `Bank: ${name || "feed row"}`.slice(0, 120), !moneyIn);
    return { id, transaction: transactionOut({ ...row, ...entry.bank_row, id: rowId }) };
  });
}

/** DELETE the same: the row's entry undone, its expenses with it. */
export async function unrecordRowForLoan(event: H3Event, rowId: string, orgId: unknown) {
  await requireUserSession(event);
  const actor = await loanActor(event, orgId, true);
  await bankGate(event, actor.orgId, "canMatch", "Matching a bank row");
  if (!isUuid(rowId)) refuseBank(404, "not_found");
  const rows = await read({ it: { collection: ENTRIES, fields: ["id", "loan", "voided_at"], filter: inOrg(actor.orgId, { bank_row: { _eq: rowId }, voided_at: { _null: true } }), limit: 1 } });
  const entry = rows.it?.[0];
  if (!entry) return { undone: false };
  await voidEntry(event, idOf(entry.loan), entry.id, { orgId: actor.orgId });
  return { undone: true };
}

/** Undone, never deleted. */
export async function voidEntry(event: H3Event, id: unknown, entryId: unknown, body: Record<string, any>) {
  const actor = await loanActor(event, body.orgId, true);
  const loan = await loanRow(actor.orgId, id);
  if (!isUuid(String(entryId))) notFound("entry");
  const rows = await read({ entry: { collection: ENTRIES, fields: ["id", "voided_at", "bank_row", "interest_expense", "fee_expense", "direct_expense"], filter: inOrg(actor.orgId, { id: { _eq: String(entryId) }, loan: { _eq: loan.id } }), limit: 1 } });
  const entry = rows.entry?.[0] ?? notFound("entry");
  if (!entry.voided_at) {
    const why = textOf(body.reason, 500, "Reason");
    await request(patch(ENTRIES, entry.id, loanUndo(entry, actor.userId, why)));
    // The entry keeps its bank account; the row is freed so it can be recorded again.
    if (entry.bank_row) await request(patch(ENTRIES, entry.id, { bank_row: null }));
    await postLedgerSafely(actor.orgId);
  }
  return { id: entry.id as string };
}

// ── Documents ────────────────────────────────────────────────────────────────

const FILE_KINDS = ["agreement", "change", "statement", "schedule", "board_vote", "other"];

export async function addLoanFile(event: H3Event, id: unknown, body: Record<string, any>, part: UploadPart | undefined) {
  const actor = await loanActor(event, body.orgId, true);
  const loan = await loanRow(actor.orgId, id);
  const kind = String(body.kind || "other");
  if (!FILE_KINDS.includes(kind)) refuse(400, "Say what the document is.");
  const title = textOf(body.title, 200, "Title");
  const dated = dayOf(body.dated, "Date");
  let entry: string | null = null;
  if (!blank(body.entry)) {
    entry = await ownedId(actor.orgId, ENTRIES, body.entry, "entry");
    const rows = await read({ it: { collection: ENTRIES, fields: ["id"], filter: inOrg(actor.orgId, { id: { _eq: entry }, loan: { _eq: loan.id } }), limit: 1 } });
    if (!rows.it?.length) notFound("entry");
  }
  const file = await storeRecordUpload(actor.orgId, actor.userId, part, {
    record: "loan",
    accept: ["jpeg", "png", "webp", "pdf"],
    maxBytes: MAX_FILE_BYTES,
    missing: "Choose a file.",
    wrongKind: "Attach a PDF or a photo (JPEG, PNG or WebP).",
    tooBig: "That file is over 4 MB.",
    fallbackName: "loan",
  });
  await addOrgStorageUsage(actor.orgId, part!.data.length);
  const row = await guardBank(() =>
    createAs<{ id: string }>(FILES, { organization: actor.orgId, loan: loan.id, entry, file: file.id, kind, title: title ?? file.filename.replace(/\.[a-z0-9]+$/i, ""), dated }, actor.userId),
  );
  return { id: row.id };
}

async function loanFileRow(orgId: string, loanId: string, fileId: unknown) {
  if (!isUuid(String(fileId))) notFound("document");
  const rows = await read({ it: { collection: FILES, fields: ["id", "file"], filter: inOrg(orgId, { id: { _eq: String(fileId) }, loan: { _eq: loanId } }), limit: 1 } });
  return rows.it?.[0] ?? notFound("document");
}

export async function streamLoanFile(event: H3Event, orgId: unknown, id: unknown, fileId: unknown) {
  const actor = await loanActor(event, orgId);
  const loan = await loanRow(actor.orgId, id);
  const row = await loanFileRow(actor.orgId, loan.id, fileId);
  const file = await request<{ id: string; type?: string | null; filename_download?: string | null }>(readFile(idOf(row.file)!, { fields: ["id", "type", "filename_download"] }));
  return streamDirectusFile(event, file, { transforms: false });
}

/** Takes a document off the loan. The stored file stays: the records hold it. */
export async function removeLoanFile(event: H3Event, orgId: unknown, id: unknown, fileId: unknown) {
  const actor = await loanActor(event, orgId, true);
  const loan = await loanRow(actor.orgId, id);
  const row = await loanFileRow(actor.orgId, loan.id, fileId);
  await request(drop(FILES, row.id));
  return { id: row.id as string };
}

