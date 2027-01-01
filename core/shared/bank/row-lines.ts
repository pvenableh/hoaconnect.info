/**
 * Lines of a past bank row (docs/spec-past-books.md §4). Pure: no Directus.
 *
 *   - A row's `unit`/`vendor` say who the row is with. Its lines say what the
 *     row is, in parts that add to the row: only lines carry a kind, fund,
 *     category and months.
 *   - Σ lines = the row's amount to the cent, or `lines_do_not_add_up` with
 *     the difference. A split's lines carry the row's sign; a kind that has a
 *     direction (money in or out) refuses a line of the other sign. On an
 *     uploaded row an expense may be money in: a refund or a returned payment.
 *   - `loan_draw` (loan money in) and `loan_principal` (repaid) name a loan,
 *     carry no category, home or vendor, and are in the loan's fund
 *     (docs/plan-loan-tracking.md §4.1). They are neither income nor spending.
 *   - Only rows before the books' start, or uploaded rows, take lines
 *     (rule 1). A closed year takes none.
 *   - A line with `suggestedFrom` and no confirmation is a suggestion: every
 *     total reads it as unlabelled. A row is labelled when its confirmed lines
 *     add to it and none is `unexplained`.
 */
import { MAX_COVERED_MONTHS } from "../finance/covered-months";
import { EXPENSE_CATEGORY_KEYS, LOAN_EXPENSE_CATEGORIES, OWNER_PAYMENT_KEYS, expenseCategoryLabel } from "../finance/categories";
import { chargeReason, matchCharge, type Charge, type HomeCharges } from "./past-charges";
import type { HomeAnswer } from "./past-homes";
import type { LearnKind, MemoryFact } from "./payee-memory";
import { operatingOf } from "./past-year-figures";

export const LINE_KINDS = [
  "owner_payment",
  "paid_ahead",
  "expense",
  "transfer",
  "bank_interest",
  "other_income",
  "bank_fee",
  "owner_refund",
  "not_ours",
  "unexplained",
  "loan_draw",
  "loan_principal",
] as const;

export type LineKind = (typeof LINE_KINDS)[number];

/** Money borrowed and repaid: it changes what is owed, never income or spending. */
export const LOAN_KINDS: ReadonlySet<string> = new Set<LineKind>(["loan_draw", "loan_principal"]);

/**
 * `helper`: a past books helper's suggestion (PB.11), the helper named in `suggested_by`.
 * `pack`: the vendor pack (bank learner §4); a payee memory hit keeps `same_payee`.
 */
export const SUGGESTED_FROM = ["assistant", "same_payee", "dues_amount", "pairing", "split_rule", "helper", "pack"] as const;
export type SuggestedFrom = (typeof SUGGESTED_FROM)[number];

export interface LineDraft {
  amountCents: number;
  kind: LineKind;
  unitId?: string | null;
  memberId?: string | null;
  fundId?: string | null;
  category?: string | null;
  forMonths?: Array<{ month: string; cents: number }> | null;
  monthsBy?: "rule" | "person" | "assistant" | null;
  vendorId?: string | null;
  /** A transfer's other half, when found. */
  otherRowId?: string | null;
  note?: string | null;
  /** The loan a draw, principal, interest or fee line belongs to. */
  loanId?: string | null;
  suggestedFrom?: SuggestedFrom | null;
  suggestedReason?: string | null;
}

/** Money in (+1), money out (−1), or either (0). */
const DIRECTION: Record<LineKind, 1 | -1 | 0> = {
  owner_payment: 1,
  paid_ahead: 1,
  bank_interest: 1,
  other_income: 1,
  expense: -1,
  bank_fee: -1,
  owner_refund: -1,
  transfer: 0,
  not_ours: 0,
  unexplained: 0,
  loan_draw: 1,
  loan_principal: -1,
};

/** A vendor's refund or a returned payment: an expense that is money in, on an uploaded row only. */
const isRefund = (kind: LineKind, sign: number, uploaded: boolean) => kind === "expense" && sign > 0 && uploaded;

const INTEREST_WORDS = /^interest\s+(payment|paid|earned|credit)\b/i;
const FEE_WORDS = /\b(fee|service charge)\b/i;

/** What the bank's own wording says a row is: its interest, or one of its fees. */
export function bankOwnKind(name: string | null | undefined, amountCents: number): "bank_interest" | "bank_fee" | null {
  const text = String(name ?? "").trim();
  if (amountCents > 0) return INTEREST_WORDS.test(text) ? "bank_interest" : null;
  if (amountCents === 0 || !FEE_WORDS.test(text)) return null;
  return /orig co name:|payment to\b|\bzelle\b/i.test(text) ? null : "bank_fee";
}

/** Kinds that name a home. */
export const HOME_KINDS: ReadonlySet<LineKind> = new Set(["owner_payment", "paid_ahead", "owner_refund"]);
/** Kinds whose fund is the account's when none is given. */
const ACCOUNT_FUND_KINDS: ReadonlySet<LineKind> = new Set(["bank_interest", "bank_fee"]);
/** The same, but only once funds are on: every label of these needs a fund. */
const ACCOUNT_FUND_WHEN_ON: ReadonlySet<LineKind> = new Set(["expense", "other_income"]);
/** Kinds with no fund. */
const NO_FUND_KINDS: ReadonlySet<LineKind> = new Set(["not_ours", "unexplained", "transfer"]);
/** Kinds with one fixed category. */
const FIXED_CATEGORY: Partial<Record<LineKind, string>> = { bank_interest: "bank_interest", other_income: "other_income", bank_fee: "bank_fees" };
/** Kinds with no category. */
const NO_CATEGORY_KINDS: ReadonlySet<LineKind> = new Set(["paid_ahead", "transfer", "owner_refund", "not_ours", "unexplained", "loan_draw", "loan_principal"]);
/** Kinds that need a note. */
const NOTE_KINDS: ReadonlySet<LineKind> = new Set(["other_income", "not_ours"]);

export const MAX_NOTE = 500;
export const MAX_LINES = 50;

export type LineRefusalReason =
  | "lines_do_not_add_up"
  | "sign"
  | "needs_unit"
  | "needs_category"
  | "needs_fund"
  | "needs_note"
  | "needs_months"
  | "bad_line"
  | "needs_loan"
  | "loan_category"
  | "months_after_start"
  | "paid_ahead_before_start"
  | "year_closed"
  | "after_start";

/** The plain reason a person reads, the routes and the Past Years editor alike. */
export const REFUSAL_TEXT: Readonly<Record<LineRefusalReason, string>> = {
  lines_do_not_add_up: "The lines do not add up to the row.",
  sign: "A line's amount has the wrong sign for its kind or the row.",
  needs_unit: "Choose the home.",
  needs_category: "Choose a category.",
  needs_fund: "Choose a fund.",
  needs_note: "Add a note.",
  needs_months: "Choose the months it pays ahead.",
  bad_line: "A line could not be read.",
  needs_loan: "Choose the loan.",
  loan_category: "A loan goes only on Loan interest or Bank and processing fees.",
  months_after_start: "Months on or after your start are paid ahead, not owner payments.",
  paid_ahead_before_start: "Paid ahead is for months on or after your start.",
  year_closed: "That year is closed. An admin can reopen it.",
  after_start: "This row is on or after your books start. Record it in the bank feed.",
};

export interface LineRefusal {
  reason: LineRefusalReason;
  lineIndex?: number;
  gapCents?: number;
}

export interface LineContext {
  /** The books' start, YYYY-MM-DD; null when none is chosen (nothing is past yet). */
  startDate: string | null;
  fundsOn: boolean;
  yearClosed: boolean;
  units: ReadonlySet<string>;
  funds: ReadonlySet<string>;
  /** Members of the community (a line may name the person). */
  members?: ReadonlySet<string>;
  vendors?: ReadonlySet<string>;
  /** The community's loans; none given refuses every line that names one. */
  loans?: ReadonlySet<string>;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const isKind = (k: unknown): k is LineKind => typeof k === "string" && (LINE_KINDS as readonly string[]).includes(k);
const sign = (n: number) => (n > 0 ? 1 : n < 0 ? -1 : 0);

/** Rule 1: an uploaded row always; a feed row when dated before the start. */
export const isPastRow = (row: { date: string; source?: string | null }, startDate: string | null): boolean =>
  row.source === "upload" || (!!startDate && String(row.date).slice(0, 10) < startDate);

/** The start's month, YYYY-MM. */
const startMonthOf = (startDate: string) => startDate.slice(0, 7);

/**
 * The fund an account's money is in: its own, else Operating, as the year's
 * totals count a line with none (`operatingOf`).
 */
export const accountFundOf = (account: { fund?: string | null } | null | undefined, funds: readonly { id: string; kind?: string | null }[]): string | null =>
  account?.fund ?? operatingOf(funds as Parameters<typeof operatingOf>[0]);

/**
 * An assessment may be saved before anyone knows the home: a deposit the bank
 * gives no name for. It counts in the year's totals and in no home's history,
 * and reads "No home yet" until someone names the home.
 */
export const lacksHome = (l: { kind: string | null; category?: string | null; unit?: string | null; unitId?: string | null }): boolean =>
  l.kind === "owner_payment" && l.category === "assessment" && !(l.unitId ?? l.unit);

/**
 * Fill what a kind fixes: the category of interest, other income and a bank
 * fee; the account's fund for interest and a fee (and, with funds on, for an
 * expense or other income); nothing a kind does not
 * carry (a transfer has no fund or category, only home kinds keep a home).
 */
export function normaliseLine(
  line: LineDraft,
  ctx: { accountFundId?: string | null; fundsOn?: boolean; loanFunds?: ReadonlyMap<string, string | null> },
): LineDraft {
  const k = line.kind;
  const out: LineDraft = { ...line };
  if (FIXED_CATEGORY[k]) out.category = FIXED_CATEGORY[k];
  else if (NO_CATEGORY_KINDS.has(k)) out.category = null;
  if (NO_FUND_KINDS.has(k)) out.fundId = null;
  // A loan's money is its fund's, whichever account it moved through; its interest and fees default there too.
  else if (LOAN_KINDS.has(k)) out.fundId = ctx.loanFunds?.get(out.loanId ?? "") ?? null;
  else if (k === "expense" && out.loanId && !out.fundId && ctx.loanFunds?.get(out.loanId)) out.fundId = ctx.loanFunds.get(out.loanId)!;
  else if ((ACCOUNT_FUND_KINDS.has(k) || (ctx.fundsOn && ACCOUNT_FUND_WHEN_ON.has(k))) && !out.fundId) out.fundId = ctx.accountFundId ?? null;
  if (!HOME_KINDS.has(k)) {
    out.unitId = null;
    out.memberId = null;
    // A person may say which months a payment covers; nobody else's guess is kept on spending.
    if (k !== "expense" || out.monthsBy !== "person" || !out.forMonths?.length) {
      out.forMonths = null;
      out.monthsBy = null;
    }
  }
  if (k !== "expense") out.vendorId = null;
  if (k !== "transfer") out.otherRowId = null;
  if (k !== "expense" && !LOAN_KINDS.has(k)) out.loanId = null;
  if (out.note != null) out.note = String(out.note).trim() || null;
  return out;
}

/**
 * Why these lines cannot be saved on this row, or null. Checked in order: the
 * year, the row's date, each line, then the sum.
 */
export function lineRefusal(row: { amountCents: number; date: string; source: string | null }, lines: readonly LineDraft[], ctx: LineContext): LineRefusal | null {
  if (ctx.yearClosed) return { reason: "year_closed" };
  if (!isPastRow(row, ctx.startDate)) return { reason: "after_start" };
  if (!lines.length || lines.length > MAX_LINES) return { reason: "bad_line" };
  const startMonth = ctx.startDate ? startMonthOf(ctx.startDate) : null;

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    const at = (reason: LineRefusalReason): LineRefusal => ({ reason, lineIndex: i });
    if (!isKind(l.kind) || !Number.isInteger(l.amountCents) || l.amountCents === 0) return at("bad_line");
    if (l.note != null && String(l.note).length > MAX_NOTE) return at("bad_line");
    const dir = DIRECTION[l.kind];
    if (sign(l.amountCents) !== sign(row.amountCents)) return at("sign");
    if (dir !== 0 && sign(l.amountCents) !== dir && !isRefund(l.kind, sign(l.amountCents), row.source === "upload")) return at("sign");

    if (HOME_KINDS.has(l.kind) && !lacksHome(l) && (!l.unitId || !ctx.units.has(l.unitId))) return at("needs_unit");
    if (l.memberId && ctx.members && !ctx.members.has(l.memberId)) return at("bad_line");
    if (l.vendorId && ctx.vendors && !ctx.vendors.has(l.vendorId)) return at("bad_line");

    if (l.kind === "expense" && !(EXPENSE_CATEGORY_KEYS as readonly string[]).includes(l.category ?? "")) return at("needs_category");
    if (l.kind === "owner_payment" && l.category != null && !(OWNER_PAYMENT_KEYS as readonly string[]).includes(l.category)) return at("needs_category");

    if ((LOAN_KINDS.has(l.kind) || l.loanId) && !(l.loanId && ctx.loans?.has(l.loanId))) return at("needs_loan");
    if (l.kind === "expense" && l.loanId && !(LOAN_EXPENSE_CATEGORIES as readonly string[]).includes(l.category ?? "")) return at("loan_category");

    if (l.fundId && !ctx.funds.has(l.fundId)) return at("needs_fund");
    if (ctx.fundsOn && (l.kind === "expense" || l.kind === "other_income") && !l.fundId) return at("needs_fund");

    if (NOTE_KINDS.has(l.kind) && !(l.note && String(l.note).trim())) return at("needs_note");

    const months = l.forMonths ?? null;
    if (months != null) {
      if (!Array.isArray(months) || !months.length) return at("bad_line");
      if (months.some((m) => !m || !MONTH.test(String(m.month)) || !Number.isInteger(m.cents) || m.cents === 0 || sign(m.cents) !== sign(l.amountCents))) {
        return at("bad_line");
      }
      if (months.reduce((s, m) => s + m.cents, 0) !== l.amountCents) return at("bad_line");
      if (l.kind === "expense" && months.length > MAX_COVERED_MONTHS) return at("bad_line");
    }
    if (l.kind === "paid_ahead") {
      if (!months) return at("needs_months");
      if (startMonth && months.some((m) => m.month < startMonth)) return at("paid_ahead_before_start");
    }
    if (l.kind === "owner_payment" && months && startMonth && months.some((m) => m.month >= startMonth)) return at("months_after_start");
  }

  const sum = lines.reduce((s, l) => s + l.amountCents, 0);
  if (sum !== row.amountCents) return { reason: "lines_do_not_add_up", gapCents: row.amountCents - sum };
  return null;
}

export type RowState = "unlabelled" | "suggested" | "labelled" | "partly";

/**
 * Where a row stands. Suggestions (`suggestedFrom` and not confirmed) count
 * as unlabelled money; `rowCents`, when given, is checked against the
 * confirmed lines.
 */
export function rowState(lines: ReadonlyArray<{ amountCents: number; kind: LineKind | string | null; confirmed: boolean }>, rowCents?: number): RowState {
  if (!lines.length) return "unlabelled";
  const confirmed = lines.filter((l) => l.confirmed);
  if (!confirmed.length) return "suggested";
  const sum = confirmed.reduce((s, l) => s + l.amountCents, 0);
  const whole = rowCents == null ? confirmed.length === lines.length : sum === rowCents;
  return whole && confirmed.every((l) => l.kind !== "unexplained") ? "labelled" : "partly";
}

/**
 * The one home every line names, for remembering the payer's name (§4.1);
 * null for lines across homes, or lines that name none.
 */
export function singleHomeOf(lines: readonly LineDraft[]): string | null {
  const homes = new Set(lines.filter((l) => HOME_KINDS.has(l.kind)).map((l) => l.unitId ?? ""));
  if (homes.size !== 1 || homes.has("")) return null;
  return lines.every((l) => HOME_KINDS.has(l.kind)) ? [...homes][0]! : null;
}

/** The homes the lines name. */
export const homesOf = (lines: readonly LineDraft[]): string[] => [...new Set(lines.filter((l) => HOME_KINDS.has(l.kind) && l.unitId).map((l) => l.unitId!))];

export interface SuggestFacts {
  /** The home a person already confirmed on the row. */
  rowUnitId?: string | null;
  /** Whose home the sender's money is for (`homeOfSender`). */
  home?: HomeAnswer;
  /** Each home's dues for one period, in cents. */
  dues?: ReadonlyArray<{ unitId: string; cents: number }>;
  /** Each home's bills from the past rates: what tells an assessment from dues. */
  charges?: ReadonlyMap<string, HomeCharges>;
  /** A row on another account of the opposite amount near the date. */
  pairRowId?: string | null;
  /** The payee's leading answer in memory (`memoryFact`), with what a person reads it as ("Landscaping · Greenleaf Lawn"). */
  memory?: (MemoryFact & { label?: string | null }) | null;
  /** The vendor pack's category for the payee (3.1): money out, a key, not a person rail. */
  pack?: { category: string } | null;
  /** The assistant's stored answer for a payee no person has answered (`assistantFact`). */
  assistant?: { kind: LearnKind; category: string | null } | null;
  /** A returned payment (`Credit Return:`): what that payee has in memory for money out. */
  refund?: { category: string | null; vendorId: string | null } | null;
}

/**
 * What a suggested owner payment is when nothing says: dues, or an assessment
 * on a special assessment fund's account; and that account's fund (F31).
 */
export function ownerPaymentDefaults<L extends LineDraft>(line: L, account: { fundId: string | null; fundKind: string | null }): L {
  if (line.kind !== "owner_payment") return line;
  return { ...line, category: line.category ?? (account.fundKind === "special_assessment" ? "assessment" : "dues"), fundId: line.fundId ?? account.fundId };
}

/**
 * An expense the pack or the assistant guessed names no vendor, so it is not
 * confirmed in one press: the person picks or adds one (F32). A remembered
 * answer with none is a person's own choice.
 */
export const needsVendor = (s: { kind: string; vendor?: string | null; suggestedFrom?: string | null } | null | undefined): boolean =>
  s?.kind === "expense" && !s.vendor && s.suggestedFrom !== "same_payee";

/** A suggestion and how sure it is: only memory is ever strong. */
export type SuggestedLine = LineDraft & {
  strength: "strong" | "suggest";
  /** Every line, when the row is more than one; the first is this one without its own amount. */
  parts?: LineDraft[];
  /** The amount is neither dues nor an assessment: never confirmed in bulk. */
  misfit?: true;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-02" → "2 Dec". */
const dayMonth = (day: string) => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1] ?? ""}`.trim();

/** A bill as the lines of a suggestion, one per fund, naming its month. */
function billLines(bill: Charge, category: "dues" | "assessment", base: Omit<LineDraft, "amountCents">): LineDraft[] {
  return bill.lines.map((l) => ({ ...base, amountCents: l.cents, fundId: l.fundId, category, forMonths: [{ month: bill.month, cents: l.cents }], monthsBy: "rule" as const }));
}

/** What a person reads beside a memory suggestion (spec §4, source 4). */
export function memoryReason(m: Pick<MemoryFact, "count" | "total" | "correctedOn"> & { label?: string | null }): string {
  if (m.count === 1 && m.total === 1) return m.label ? `Labelled ${m.label} once before` : "Labelled this way once before";
  const base = `Labelled ${m.label || "this way"} ${m.count} of ${m.total} times`;
  return m.correctedOn ? `${base}, changed on ${dayMonth(m.correctedOn)}` : base;
}

/**
 * One-line suggestions for an unlabelled row, best first (spec §4): the home
 * already chosen on it; a transfer to the paired row; the sender's home; the
 * one home whose dues equal it (of the sender's homes, when there are
 * several); the payee's memory; the vendor pack; the assistant's stored
 * answer. Each is a suggestion until a person confirms it.
 */
export function suggestLines(row: { amountCents: number; date?: string; name?: string | null; uploaded?: boolean }, facts: SuggestFacts): SuggestedLine[] {
  const amountCents = row.amountCents;
  const out: SuggestedLine[] = [];
  if (!amountCents) return out;
  const seen = new Set<string>();
  const push = (l: LineDraft, strength: SuggestedLine["strength"] = "suggest", extra: Pick<SuggestedLine, "parts" | "misfit"> = {}) => {
    const key = `${l.kind}:${l.unitId ?? ""}:${l.vendorId ?? ""}:${l.category ?? ""}:${l.otherRowId ?? ""}`;
    const wrongWay = DIRECTION[l.kind] !== 0 && DIRECTION[l.kind] !== sign(amountCents) && !isRefund(l.kind, sign(amountCents), !!row.uploaded);
    // A suggestion always names the home: leaving it out is a person's choice.
    if (seen.has(key) || wrongWay || (HOME_KINDS.has(l.kind) && !l.unitId)) return;
    seen.add(key);
    out.push({ ...l, strength, ...extra });
  };
  /** One line as it is; several as one suggestion that carries them. */
  const pushBill = (lines: LineDraft[]) =>
    lines.length === 1 ? push(lines[0]!) : push({ ...lines[0]!, amountCents, forMonths: null, monthsBy: null }, "suggest", { parts: lines });
  /** An owner's payment for a home, as the past rates read its amount. */
  const paidBy = (unitId: string, from: SuggestedFrom, reason: string) => {
    const base = { amountCents, kind: "owner_payment" as const, unitId, suggestedFrom: from };
    const match = row.date ? matchCharge(facts.charges?.get(unitId), amountCents, row.date) : null;
    if (!match || match.type === "dues") return push({ ...base, suggestedReason: reason });
    if (match.type === "neither") return push({ ...base, suggestedReason: `${reason}. ${chargeReason(match, amountCents)}` }, "suggest", { misfit: true });
    const why = { suggestedReason: `${reason}. ${chargeReason(match, amountCents)}` };
    const lines = [
      ...billLines(match.assessment, "assessment", { ...base, ...why }),
      ...(match.type === "both" ? billLines(match.dues, "dues", { ...base, ...why }) : []),
    ];
    pushBill(lines);
  };
  const direction = amountCents < 0 ? "out" : "in";
  if (facts.rowUnitId && amountCents > 0) paidBy(facts.rowUnitId, "same_payee", "The home already chosen for this row");
  if (facts.pairRowId) push({ amountCents, kind: "transfer", otherRowId: facts.pairRowId, suggestedFrom: "pairing", suggestedReason: "The same amount moved between your accounts" });
  const home = amountCents > 0 ? facts.home : null;
  if (home && "unitId" in home) paidBy(home.unitId, "same_payee", home.reason);
  const theirs = home && "choose" in home ? new Set(home.choose) : null;
  if (amountCents > 0 && facts.dues?.length) {
    const hits = facts.dues.filter((d) => d.cents === amountCents && (!theirs || theirs.has(d.unitId)));
    if (hits.length === 1) push({ amountCents, kind: "owner_payment", unitId: hits[0]!.unitId, category: "dues", suggestedFrom: "dues_amount", suggestedReason: "Equal to this home's dues" });
  }
  if (facts.refund && amountCents > 0) {
    push({ amountCents, kind: "expense", category: facts.refund.category, vendorId: facts.refund.vendorId, suggestedFrom: "same_payee", suggestedReason: "A returned payment" });
  }
  const m = facts.memory;
  if (m && m.direction === direction) {
    push(
      { amountCents, kind: m.kind, fundId: m.fundId ?? null, category: m.category ?? null, vendorId: m.vendorId ?? null, suggestedFrom: "same_payee", suggestedReason: memoryReason(m) },
      m.strength,
    );
  }
  const bank = bankOwnKind(row.name, amountCents);
  if (bank) push({ amountCents, kind: bank, category: FIXED_CATEGORY[bank], suggestedFrom: "pack", suggestedReason: "The bank's own words" });
  if (facts.pack && amountCents < 0) {
    push({ amountCents, kind: "expense", category: facts.pack.category, suggestedFrom: "pack", suggestedReason: `Usually ${expenseCategoryLabel(facts.pack.category)} for communities` });
  }
  // No home is known: an amount that is an assessment's still says what the money is.
  if (amountCents > 0 && row.date && facts.charges && !out.some((l) => l.kind === "owner_payment")) {
    const found = [...facts.charges].flatMap(([unitId, charges]) => {
      if (theirs && !theirs.has(unitId)) return [];
      const match = matchCharge(charges, amountCents, row.date!);
      return match?.type === "assessment" ? [{ unitId, bill: match.assessment }] : [];
    });
    if (found.length === 1) paidBy(found[0]!.unitId, "split_rule", "Only this home owes this amount");
    else if (found.length) {
      const bill = found[0]!.bill;
      const lines = billLines(bill, "assessment", { kind: "owner_payment", unitId: null, suggestedFrom: "split_rule", suggestedReason: `Equal to the assessment "${bill.title}". Which home paid is not known.` });
      // The one suggestion that names no home (spec §4.1).
      out.push(lines.length === 1 ? { ...lines[0]!, strength: "suggest" } : { ...lines[0]!, amountCents, forMonths: null, monthsBy: null, strength: "suggest", parts: lines });
    }
  }
  if (facts.assistant) {
    const a = facts.assistant;
    push({ amountCents, kind: a.kind, category: a.category ?? null, suggestedFrom: "assistant", suggestedReason: "The assistant's guess for a payee not seen before" });
  }
  return out;
}
