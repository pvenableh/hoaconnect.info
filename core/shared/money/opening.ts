/**
 * The start date and an opening balance under review (package 4.11,
 * docs/spec-payments-desk.md §21, D-70 to D-80). Pure, in integer cents.
 *
 * A community picks a start date (the first of a month), enters each bank
 * account's balance from the statement for the day before, and says how much
 * of that cash belongs to each fund as far as the board can say today. What it
 * cannot yet split or explain stays in one line, "Opening balance under
 * review", so the books balance from the first day. The line is never a fund
 * (D-72): the fund side stays in `finance_funds.opening_balance`, which a
 * posted adjustment re-sets, so every fund reader needs no new input.
 *
 * Opening adjustments (D-73) move money from the line into a fund (or back),
 * or correct a statement figure; an `owner` adjustment brings an old owner
 * balance forward (D-76) and never touches the line.
 */
import { cents, fromCents } from "./charge-corrections";

type Ref = string | { id?: unknown } | null | undefined;
const idOf = (v: Ref | unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;
const day = (d: unknown): string | null => (d ? String(d).slice(0, 10) : null);
const int = (v: unknown): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? n : 0;
};

/** "$12,400.00", "−$1,200.00". */
export const usd = (c: number): string =>
  `${c < 0 ? "−" : ""}${new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Math.abs(c) / 100)}`;

/** "Jan 1, 2027". */
export const longDay = (iso: string): string => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};

/** The day before an ISO day. */
export const dayBefore = (iso: string): string => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
};

// ── Shapes ─────────────────────────────────────────────────────────────────

export interface StatementLine {
  bankAccountId: string | null;
  label: string;
  mask: string | null;
  endingCents: number;
  unclearedCents: number;
  inTransitCents: number;
}

export interface FundLine {
  fundId: string;
  cents: number;
}

export interface OpeningInput {
  startDate: string;
  statementLines: StatementLine[];
  fundLines: FundLine[];
  fileIds: string[];
}

/** A `books_openings` row, read into cents. */
export interface OpeningRecord {
  id: string | null;
  state: "draft" | "open";
  /** `hoa_organizations.books_start_date` once open; the draft's chosen day before. */
  startDate: string | null;
  statementLines: StatementLine[];
  statementTotalCents: number;
  fundLines: FundLine[];
  underReviewOpeningCents: number;
  fileIds: string[];
  note: string | null;
  openedAt: string | null;
  openedBy: string | null;
}

export type AdjustmentKind = "fund" | "statement" | "owner";
export type AdjustmentStatus = "proposed" | "posted" | "rejected" | "withdrawn";

/** An `opening_adjustments` row, read into cents. */
export interface AdjustmentRecord {
  id: string;
  kind: AdjustmentKind;
  fundId: string | null;
  /** Signed: + from the line into the fund (fund); the change to the statement total (statement); assessments owed, − a credit (owner). */
  amountCents: number;
  feesCents: number;
  memberId: string | null;
  unitId: string | null;
  year: number | null;
  reason: string;
  documentId: string | null;
  status: AdjustmentStatus;
  approvalId: string | null;
  requestedBy: string | null;
  postedAt: string | null;
  postedRows: { chargeIds?: string[]; transactionId?: string } | null;
  clientKey: string | null;
  dateCreated: string | null;
  /** The Past Years worksheet year it came from (PB.7); null for an accountant's adjustment. */
  pastYearId?: string | null;
}

export interface OpeningFund {
  id: string;
  name?: string | null;
  kind?: string | null;
  status?: string | null;
  opening_balance?: unknown;
  opening_balance_date?: string | null;
  date_created?: string | null;
}

// ── Reading rows ───────────────────────────────────────────────────────────

const asArray = (v: unknown): unknown[] => {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") {
    try {
      const parsed = JSON.parse(v);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
};

export function statementLinesOf(v: unknown): StatementLine[] {
  return asArray(v).map((raw) => {
    const l = (raw ?? {}) as Record<string, unknown>;
    return {
      bankAccountId: l.bankAccountId ? String(l.bankAccountId) : null,
      label: String(l.label ?? "").trim(),
      mask: l.mask ? String(l.mask).slice(-4) : null,
      endingCents: int(l.endingCents),
      unclearedCents: int(l.unclearedCents),
      inTransitCents: int(l.inTransitCents),
    };
  });
}

export function fundLinesOf(v: unknown): FundLine[] {
  return asArray(v)
    .map((raw) => {
      const l = (raw ?? {}) as Record<string, unknown>;
      return { fundId: String(l.fundId ?? ""), cents: int(l.cents) };
    })
    .filter((l) => !!l.fundId);
}

/** A `books_openings` row (and the community's `books_start_date`) as cents. Null without a row. */
export function openingOf(row: Record<string, unknown> | null | undefined, booksStartDate?: string | null): OpeningRecord | null {
  if (!row) return null;
  const state = row.state === "open" ? "open" : "draft";
  const lines = statementLinesOf(row.statement_lines);
  return {
    id: row.id ? String(row.id) : null,
    state,
    startDate: day(booksStartDate) ?? draftStartOf(row),
    statementLines: lines,
    statementTotalCents: row.statement_total == null || row.statement_total === "" ? statementTotal(lines) : cents(row.statement_total),
    fundLines: fundLinesOf(row.fund_lines),
    underReviewOpeningCents: cents(row.under_review_opening),
    fileIds: asArray(row.files).map((f) => idOf(f as Ref)).filter((f): f is string => !!f),
    note: (row.note as string | null) ?? null,
    openedAt: (row.opened_at as string | null) ?? null,
    openedBy: idOf(row.opened_by),
  };
}

/**
 * A draft's chosen start date. `books_openings` has no date column: the
 * community's `books_start_date` is the start, and setting it is the mark that
 * the books are open (§21.2). Until then the draft keeps its day on each
 * statement line (`startDate`, storedStatementLines), so a saved draft opens
 * on the day it was saved with.
 */
function draftStartOf(row: Record<string, unknown>): string | null {
  const lines = asArray(row.statement_lines) as Array<Record<string, unknown>>;
  const fromLine = lines.find((l) => typeof l?.startDate === "string")?.startDate;
  return day(fromLine);
}

/** Statement lines as stored: the draft's start date rides on each line (`startDate`). */
export function storedStatementLines(lines: readonly StatementLine[], startDate: string): Array<StatementLine & { startDate: string }> {
  return lines.map((l) => ({ ...l, startDate }));
}

export function adjustmentOf(row: Record<string, unknown>): AdjustmentRecord {
  const posted = row.posted_rows && typeof row.posted_rows === "object" ? (row.posted_rows as AdjustmentRecord["postedRows"]) : null;
  return {
    id: String(row.id),
    kind: (["fund", "statement", "owner"].includes(String(row.kind)) ? row.kind : "fund") as AdjustmentKind,
    fundId: idOf(row.fund),
    amountCents: cents(row.amount),
    feesCents: row.fees_amount == null || row.fees_amount === "" ? 0 : cents(row.fees_amount),
    memberId: idOf(row.member),
    unitId: idOf(row.unit),
    year: row.year == null || row.year === "" ? null : Number(row.year),
    reason: String(row.reason ?? ""),
    documentId: idOf(row.document),
    status: (["proposed", "posted", "rejected", "withdrawn"].includes(String(row.status)) ? row.status : "proposed") as AdjustmentStatus,
    approvalId: idOf(row.approval),
    requestedBy: idOf(row.requested_by),
    postedAt: (row.posted_at as string | null) ?? null,
    postedRows: posted,
    clientKey: (row.client_key as string | null) ?? null,
    dateCreated: (row.date_created as string | null) ?? null,
    pastYearId: idOf(row.past_year),
  };
}

/** The first day of the fiscal year nearest ahead (within a month) or behind today (D-70). */
export function suggestedStart(today: string, fiscalStartMonth: number | null | undefined): string {
  const m = Math.min(12, Math.max(1, Number(fiscalStartMonth) || 1));
  const [y, mo, d] = today.split("-").map(Number) as [number, number, number];
  const soon = new Date(Date.UTC(y, mo - 1, d + 31)).toISOString().slice(0, 10);
  const sy = Number(soon.slice(0, 4));
  const candidate = (year: number) => `${year}-${String(m).padStart(2, "0")}-01`;
  return candidate(sy) <= soon ? candidate(sy) : candidate(sy - 1);
}

// ── The opening ────────────────────────────────────────────────────────────

/** One statement line's cash: ending − checks not yet cleared + deposits not yet credited. */
export const lineCash = (l: StatementLine): number => l.endingCents - l.unclearedCents + l.inTransitCents;

export const statementTotal = (lines: readonly StatementLine[]): number => lines.reduce((s, l) => s + lineCash(l), 0);

export type OpeningRefusal =
  | { reason: "not_first_of_month" }
  | { reason: "no_statement" }
  | { reason: "no_file" }
  | { reason: "charges_before_start"; ids: string[] }
  | { reason: "unknown_fund"; ids: string[] }
  | { reason: "closed_fund"; ids: string[] };

export interface OpeningPlan {
  statementTotalCents: number;
  fundTotalCents: number;
  underReviewCents: number;
  /** Every active fund, with its entered cents (0 when the board has none), dated the start. */
  fundOpenings: Array<{ fundId: string; cents: number; date: string }>;
  /** Rows dated before the start: inside the opening cash. Payments counted once per transaction. */
  inside: { payments: number; expenses: number; transfers: number };
  refusals: OpeningRefusal[];
}

export interface OpeningRows {
  funds: readonly OpeningFund[];
  charges: ReadonlyArray<{ id: string; status?: string | null; due_date?: string | null; request_type?: string | null }>;
  allocations: ReadonlyArray<{ id?: string; kind?: string | null; date?: string | null; transaction?: Ref }>;
  expenses: ReadonlyArray<{ id?: string; status?: string | null; paid_date?: string | null; expense_date?: string | null }>;
  transfers: ReadonlyArray<{ id?: string; status?: string | null; date?: string | null }>;
}

const OPEN_CHARGE = (s: unknown) => !["paid", "canceled", "draft"].includes(String(s ?? ""));
export const isFirstOfMonth = (d: string): boolean => /^\d{4}-\d{2}-01$/.test(d.slice(0, 10));

/** Open charges due before the start (D-75), a brought-forward balance excepted. */
export function chargesBeforeStart(charges: OpeningRows["charges"], startDate: string): string[] {
  return charges
    .filter((c) => OPEN_CHARGE(c.status) && c.request_type !== "balance_forward" && !!c.due_date && String(c.due_date).slice(0, 10) < startDate)
    .map((c) => String(c.id));
}

export function openingPlan(input: OpeningInput, rows: OpeningRows): OpeningPlan {
  const start = input.startDate.slice(0, 10);
  const total = statementTotal(input.statementLines);
  const byId = new Map(rows.funds.map((f) => [String(f.id), f]));
  const refusals: OpeningRefusal[] = [];
  if (!isFirstOfMonth(start)) refusals.push({ reason: "not_first_of_month" });
  if (!input.statementLines.length) refusals.push({ reason: "no_statement" });
  if (!input.fileIds.length) refusals.push({ reason: "no_file" });
  const unknown = input.fundLines.filter((l) => !byId.has(l.fundId)).map((l) => l.fundId);
  if (unknown.length) refusals.push({ reason: "unknown_fund", ids: unknown });
  const closed = input.fundLines.filter((l) => l.cents !== 0 && byId.has(l.fundId) && (byId.get(l.fundId)!.status ?? "active") !== "active").map((l) => l.fundId);
  if (closed.length) refusals.push({ reason: "closed_fund", ids: closed });
  const before = chargesBeforeStart(rows.charges, start);
  if (before.length) refusals.push({ reason: "charges_before_start", ids: before });

  const entered = new Map<string, number>();
  for (const l of input.fundLines) if (byId.has(l.fundId)) entered.set(l.fundId, (entered.get(l.fundId) ?? 0) + l.cents);
  const active = rows.funds.filter((f) => (f.status ?? "active") === "active");
  const fundOpenings = active.map((f) => ({ fundId: String(f.id), cents: entered.get(String(f.id)) ?? 0, date: start }));
  const fundTotal = fundOpenings.reduce((s, f) => s + f.cents, 0);

  const isBefore = (d: unknown) => !!day(d) && day(d)! < start;
  const paymentTx = new Set<string>();
  for (const a of rows.allocations) {
    if (a.kind !== "payment" || !isBefore(a.date)) continue;
    paymentTx.add(idOf(a.transaction) ?? String(a.id ?? Math.random()));
  }
  const expenses = rows.expenses.filter((e) => e.status === "paid" && isBefore(e.paid_date ?? e.expense_date)).length;
  const transfers = rows.transfers.filter((t) => t.status === "done" && isBefore(t.date)).length;

  return {
    statementTotalCents: total,
    fundTotalCents: fundTotal,
    underReviewCents: total - fundTotal,
    fundOpenings,
    inside: { payments: paymentTx.size, expenses, transfers },
    refusals,
  };
}

/** The sheet's words for a refusal. */
export function refusalWords(r: OpeningRefusal, startDate: string, names: ReadonlyMap<string, string> = new Map()): string {
  const on = isFirstOfMonth(startDate) ? longDay(startDate) : "the start date";
  switch (r.reason) {
    case "not_first_of_month":
      return "The start date has to be the first day of a month.";
    case "no_statement":
      return "Enter at least one bank account from its statement.";
    case "no_file":
      return "Attach the bank statement.";
    case "charges_before_start":
      return `${r.ids.length} open charge${r.ids.length === 1 ? " is" : "s are"} due before ${on}. Owners start at zero for the past: settle or cancel ${r.ids.length === 1 ? "it" : "them"}, and bring a real old balance forward once the books are open.`;
    case "unknown_fund":
      return "A fund in the list is not one of this community's.";
    case "closed_fund":
      return `${r.ids.map((id) => names.get(id) ?? "A fund").join(", ")} ${r.ids.length === 1 ? "is" : "are"} closed.`;
  }
}

/** "2 payments and 5 expenses dated before Jan 1 are inside the opening cash", or null. */
export function insideWords(inside: OpeningPlan["inside"], startDate: string): string | null {
  const parts = [
    inside.payments ? `${inside.payments} payment${inside.payments === 1 ? "" : "s"}` : null,
    inside.expenses ? `${inside.expenses} expense${inside.expenses === 1 ? "" : "s"}` : null,
    inside.transfers ? `${inside.transfers} transfer${inside.transfers === 1 ? "" : "s"}` : null,
  ].filter((p): p is string => !!p);
  if (!parts.length) return null;
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  const n = inside.payments + inside.expenses + inside.transfers;
  const on = longDay(startDate).replace(/, \d{4}$/, "");
  return `${list} dated before ${on} ${n === 1 ? "is" : "are"} inside the opening cash.`;
}

/** The line's sentence when the funds add up to more than the bank held. */
export function negativeLineWords(underReviewCents: number): string | null {
  return underReviewCents < 0 ? `The funds add up to ${usd(-underReviewCents)} more than the bank statements.` : null;
}

// ── The line now ───────────────────────────────────────────────────────────

const posted = (adjs: readonly AdjustmentRecord[], kind: AdjustmentKind) => adjs.filter((a) => a.kind === kind && a.status === "posted");

/** The line now: as opened − Σ posted fund adjustments + Σ posted statement adjustments. */
export function underReview(opening: Pick<OpeningRecord, "underReviewOpeningCents">, adjustments: readonly AdjustmentRecord[]): number {
  return (
    opening.underReviewOpeningCents -
    posted(adjustments, "fund").reduce((s, a) => s + a.amountCents, 0) +
    posted(adjustments, "statement").reduce((s, a) => s + a.amountCents, 0)
  );
}

/** What a new fund adjustment may still draw from the line: the line less waiting ones that draw on it. */
export function availableToMove(opening: Pick<OpeningRecord, "underReviewOpeningCents">, adjustments: readonly AdjustmentRecord[]): number {
  const waiting = adjustments.filter((a) => a.kind === "fund" && a.status === "proposed" && a.amountCents > 0).reduce((s, a) => s + a.amountCents, 0);
  return underReview(opening, adjustments) - waiting;
}

/** A fund's opening now: its entered figure plus its posted fund adjustments. */
export function fundOpeningNow(fundId: string, opening: Pick<OpeningRecord, "fundLines">, adjustments: readonly AdjustmentRecord[]): number {
  const entered = opening.fundLines.filter((l) => l.fundId === fundId).reduce((s, l) => s + l.cents, 0);
  return entered + posted(adjustments, "fund").filter((a) => a.fundId === fundId).reduce((s, a) => s + a.amountCents, 0);
}

/** The statement total now: as opened plus posted statement adjustments. */
export function statementTotalNow(opening: Pick<OpeningRecord, "statementTotalCents">, adjustments: readonly AdjustmentRecord[]): number {
  return opening.statementTotalCents + posted(adjustments, "statement").reduce((s, a) => s + a.amountCents, 0);
}

/** "Openings adjusted since Jan 1": each posted fund adjustment, newest last. */
export function adjustedSince(adjustments: readonly AdjustmentRecord[]): Array<{ id: string; fundId: string | null; cents: number; postedAt: string | null }> {
  return posted(adjustments, "fund")
    .slice()
    .sort((a, b) => String(a.postedAt ?? "").localeCompare(String(b.postedAt ?? "")))
    .map((a) => ({ id: a.id, fundId: a.fundId, cents: a.amountCents, postedAt: a.postedAt }));
}

// ── Asking for an adjustment ───────────────────────────────────────────────

export interface AdjustmentAsk {
  kind: AdjustmentKind;
  fundId?: string | null;
  amountCents: number;
  feesCents?: number;
  memberId?: string | null;
  unitId?: string | null;
  documentId?: string | null;
  reason?: string | null;
}

export interface Refusal {
  status: 409 | 422;
  reason: string;
  message: string;
}

/**
 * Why an adjustment cannot be asked for, or null (§21.4, §21.5). Checks the
 * figures only: who asks, the module, QuickBooks and "books open" are the
 * route's guards before this.
 */
export function adjustmentRefusal(
  ask: AdjustmentAsk,
  ctx: { opening: OpeningRecord; adjustments: readonly AdjustmentRecord[]; funds: readonly OpeningFund[]; memberUnits?: readonly string[] },
): Refusal | null {
  if (!String(ask.reason ?? "").trim()) return { status: 422, reason: "no_reason", message: "Say why: the reason goes on the record." };
  if (!ask.documentId) return { status: 422, reason: "no_document", message: "Attach the accountant's document." };
  const fund = ask.fundId ? ctx.funds.find((f) => String(f.id) === ask.fundId) : null;
  if (ask.fundId && !fund) return { status: 422, reason: "unknown_fund", message: "That fund is not one of this community's." };
  if (fund && (fund.status ?? "active") !== "active") return { status: 422, reason: "closed_fund", message: `${fund.name ?? "That fund"} is closed.` };

  if (ask.kind === "fund") {
    if (!fund) return { status: 422, reason: "no_fund", message: "Pick the fund." };
    if (!ask.amountCents) return { status: 422, reason: "no_amount", message: "Enter the amount." };
    if (ctx.adjustments.some((a) => a.kind === "fund" && a.status === "proposed" && a.fundId === ask.fundId)) {
      return { status: 409, reason: "waiting", message: `An adjustment to ${fund.name ?? "this fund"} is already waiting for the board.` };
    }
    if (ask.amountCents > 0) {
      const room = availableToMove(ctx.opening, ctx.adjustments);
      if (ask.amountCents > room) return { status: 422, reason: "over_line", message: `Only ${usd(Math.max(0, room))} is under review.` };
    } else {
      const has = fundOpeningNow(fund.id, ctx.opening, ctx.adjustments);
      if (-ask.amountCents > has) return { status: 422, reason: "over_fund", message: `${fund.name ?? "This fund"} opens at ${usd(has)}.` };
    }
    return null;
  }
  if (ask.kind === "statement") {
    if (!ask.amountCents) return { status: 422, reason: "no_amount", message: "The corrected figure is the same as the statement's." };
    return null;
  }
  // owner
  if (!ask.memberId) return { status: 422, reason: "no_member", message: "Pick the household." };
  if (ctx.memberUnits && ctx.memberUnits.length && !ask.unitId) return { status: 422, reason: "no_unit", message: "Pick the home." };
  if (ask.unitId && ctx.memberUnits && !ctx.memberUnits.includes(ask.unitId)) return { status: 422, reason: "unit", message: "That home is not one of theirs." };
  const fees = ask.feesCents ?? 0;
  if (fees < 0) return { status: 422, reason: "fees", message: "Late fees, interest and costs owed can't be negative." };
  if (!ask.amountCents && !fees) return { status: 422, reason: "no_amount", message: "Enter what they owe." };
  if (ask.amountCents < 0 && fees) return { status: 422, reason: "credit_and_fees", message: "A credit stands on its own: leave late fees at $0.00." };
  if (ask.amountCents < 0 && ask.fundId) return { status: 422, reason: "credit_fund", message: "A credit is held in Operating: leave the fund empty." };
  return null;
}

// ── Balance brought forward ────────────────────────────────────────────────

export interface BroughtForwardCharge {
  organization: string;
  member: string;
  unit: string | null;
  fund: string;
  amount: number;
  amount_paid: number;
  amount_remaining: number;
  status: "active";
  title: string;
  description: string;
  due_date: string;
  request_type: "balance_forward";
  source: "opening";
  source_id: string;
  dedupe_key: string;
  metadata: { part: "assessments" | "fees"; year: number | null };
}

export interface BroughtForwardCredit {
  transaction: {
    organization: string;
    member: string;
    unit: string | null;
    amount: number;
    method: "credit_memo";
    status: "succeeded";
    stripe_payment_intent_id: string;
    received_on: string;
    notes: string;
    description: string;
  };
  allocation: { organization: string; member: string; fund: string; kind: "credit"; amount: number; date: string };
}

/**
 * What posting an `owner` adjustment writes (D-76): one `balance_forward`
 * charge per part owed, due the day it posts, or a credit memo held as credit
 * (`opening_<id>`). Never a late fee: `lateFeesToApply` skips the type.
 */
export function broughtForwardCharges(
  adj: Pick<AdjustmentRecord, "id" | "amountCents" | "feesCents" | "memberId" | "unitId" | "fundId" | "reason" | "year">,
  ctx: { orgId: string; postedDay: string; operatingFundId: string },
): { charges: BroughtForwardCharge[]; credit: BroughtForwardCredit | null } {
  const member = adj.memberId ?? "";
  const fund = adj.fundId ?? ctx.operatingFundId;
  const reason = adj.reason.trim();
  const charges: BroughtForwardCharge[] = [];
  const charge = (part: "assessments" | "fees", c: number, title: string): BroughtForwardCharge => ({
    organization: ctx.orgId,
    member,
    unit: adj.unitId ?? null,
    // Fees, interest and costs are Operating's, as late fees are.
    fund: part === "fees" ? ctx.operatingFundId : fund,
    amount: fromCents(c),
    amount_paid: 0,
    amount_remaining: fromCents(c),
    status: "active",
    title,
    description: reason,
    due_date: ctx.postedDay,
    request_type: "balance_forward",
    source: "opening",
    source_id: adj.id,
    dedupe_key: `opening:${adj.id}:${part}`,
    metadata: { part, year: adj.year ?? null },
  });
  if (adj.amountCents > 0) charges.push(charge("assessments", adj.amountCents, "Balance brought forward"));
  if (adj.feesCents > 0) charges.push(charge("fees", adj.feesCents, "Balance brought forward, fees and interest"));
  const credit: BroughtForwardCredit | null =
    adj.amountCents < 0
      ? {
          transaction: {
            organization: ctx.orgId,
            member,
            unit: adj.unitId ?? null,
            amount: fromCents(-adj.amountCents),
            method: "credit_memo",
            status: "succeeded",
            stripe_payment_intent_id: `opening_${adj.id}`,
            received_on: ctx.postedDay,
            notes: reason,
            description: "Balance brought forward (credit)",
          },
          // Held in Operating, as allocate.ts holds credit.
          allocation: { organization: ctx.orgId, member, fund: ctx.operatingFundId, kind: "credit", amount: fromCents(-adj.amountCents), date: ctx.postedDay },
        }
      : null;
  return { charges, credit };
}

/** The bank-statement year of a worksheet adjustment. A paid-ahead credit's `year` is the start's, the statements' is the one before. */
function worksheetYearOf(a: Pick<AdjustmentRecord, "kind" | "amountCents" | "year">): number | null {
  if (a.year == null) return null;
  return a.kind === "owner" && a.amountCents < 0 ? a.year - 1 : a.year;
}

/** Every line sent from Balances on your first day (5.2) has a `client_key` starting with this. */
export const BALANCE_KEY_PREFIX = "bal:";
const fromBalanceList = (a: { clientKey?: string | null }) => !!a.clientKey?.startsWith(BALANCE_KEY_PREFIX);

/** What an adjustment's document is called: the year summary from the worksheet, the first-day list, else the accountant's (W1). */
export function openingDocumentLabel(a: Pick<AdjustmentRecord, "kind" | "amountCents" | "year" | "pastYearId"> & { clientKey?: string | null }): string {
  const year = a.pastYearId ? worksheetYearOf(a) : null;
  if (year) return `The ${year} year summary`;
  return fromBalanceList(a) ? "The balances list" : "The accountant's document";
}

/**
 * "Move $8,000.00 from the opening under review to Reserve savings (2025, confirmed by the accountant)";
 * a worksheet adjustment reads "(2025, from the past-books worksheet)"; a line from the
 * first-day list "(from the first-day balances list)": no accountant confirmed it.
 */
export function openingPhraseOf(a: Pick<AdjustmentRecord, "kind" | "amountCents" | "feesCents" | "year" | "pastYearId"> & { clientKey?: string | null }, names: { fund?: string | null; household?: string | null; line?: string | null }): string {
  const listed = !a.pastYearId && fromBalanceList(a);
  const from = a.pastYearId ? "from the past-books worksheet" : listed ? "from the first-day balances list" : "confirmed by the accountant";
  const y = a.pastYearId ? worksheetYearOf(a) : listed ? null : a.year;
  const year = y ? ` (${y}, ${from})` : ` (${from})`;
  if (a.kind === "fund") {
    const fund = names.fund ?? "a fund";
    return a.amountCents >= 0
      ? `Move ${usd(a.amountCents)} from the opening under review to ${fund}${year}`
      : `Move ${usd(-a.amountCents)} from ${fund} back to the opening under review${year}`;
  }
  if (a.kind === "statement") {
    return `Correct ${names.line ?? "a bank statement"} by ${a.amountCents >= 0 ? "+" : ""}${usd(a.amountCents)}${year}`;
  }
  const who = names.household ?? "a household";
  if (a.amountCents < 0) return `Bring forward a ${usd(-a.amountCents)} credit for ${who}${year}`;
  const total = a.amountCents + a.feesCents;
  const fees = a.feesCents ? ` (${usd(a.feesCents)} of it fees and interest)` : "";
  // A balance owed to a fund other than Operating names it (PB.7b); with no fund it is Operating's, as before.
  const to = names.fund ? ` to ${names.fund}` : "";
  return `Bring forward ${usd(total)} owed by ${who}${to}${fees}${year}`;
}

/** The owner's one sentence while the line is not zero (D-78). */
export function ownerLineSentence(underReviewCents: number): string | null {
  return underReviewCents !== 0
    ? `${usd(Math.abs(underReviewCents))} of the association's opening cash is not yet assigned to a fund while the accountant confirms past years.`
    : null;
}

// ── The Opening File (D-80) ────────────────────────────────────────────────

const csvCell = (v: unknown): string => {
  let s = v == null ? "" : String(v);
  // Spreadsheet formulas never run from a cell.
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const csv = (rows: ReadonlyArray<readonly unknown[]>): string => `${rows.map((r) => r.map(csvCell).join(",")).join("\n")}\n`;
const dollars = (c: number) => (c / 100).toFixed(2);

export function openingCsv(o: OpeningRecord, adjustments: readonly AdjustmentRecord[], fundName: ReadonlyMap<string, string>): string {
  const rows: unknown[][] = [["section", "name", "account", "ending", "not_yet_cleared", "in_transit", "amount"]];
  rows.push(["start_date", o.startDate ?? "", "", "", "", "", ""]);
  for (const l of o.statementLines) rows.push(["statement", l.label, l.mask ?? "", dollars(l.endingCents), dollars(l.unclearedCents), dollars(l.inTransitCents), dollars(lineCash(l))]);
  rows.push(["statement_total", "", "", "", "", "", dollars(statementTotalNow(o, adjustments))]);
  const fundIds = new Set([...o.fundLines.map((l) => l.fundId), ...adjustments.filter((a) => a.kind === "fund" && a.fundId).map((a) => a.fundId!)]);
  for (const id of fundIds) {
    const entered = o.fundLines.filter((l) => l.fundId === id).reduce((s, l) => s + l.cents, 0);
    rows.push(["fund_entered", fundName.get(id) ?? id, "", "", "", "", dollars(entered)]);
    rows.push(["fund_now", fundName.get(id) ?? id, "", "", "", "", dollars(fundOpeningNow(id, o, adjustments))]);
  }
  rows.push(["under_review_opened", "Opening balance under review", "", "", "", "", dollars(o.underReviewOpeningCents)]);
  rows.push(["under_review_now", "Opening balance under review", "", "", "", "", dollars(underReview(o, adjustments))]);
  return csv(rows);
}

export function adjustmentsCsv(
  adjustments: readonly AdjustmentRecord[],
  names: { fund: ReadonlyMap<string, string>; household: ReadonlyMap<string, string>; approvers: ReadonlyMap<string, string[]> },
): string {
  const rows: unknown[][] = [["id", "kind", "status", "fund", "household", "amount", "fees", "year", "reason", "approved_by", "posted"]];
  for (const a of adjustments) {
    rows.push([
      a.id, a.kind, a.status, a.fundId ? (names.fund.get(a.fundId) ?? a.fundId) : "", a.memberId ? (names.household.get(a.memberId) ?? a.memberId) : "",
      dollars(a.amountCents), a.feesCents ? dollars(a.feesCents) : "", a.year ?? "", a.reason, (names.approvers.get(a.id) ?? []).join("; "), day(a.postedAt) ?? "",
    ]);
  }
  return csv(rows);
}

export function broughtForwardCsv(adjustments: readonly AdjustmentRecord[], household: ReadonlyMap<string, string>): string {
  const rows: unknown[][] = [["household", "assessments", "fees_and_interest", "credit", "year", "reason", "status", "posted"]];
  for (const a of adjustments.filter((x) => x.kind === "owner")) {
    rows.push([
      a.memberId ? (household.get(a.memberId) ?? a.memberId) : "", a.amountCents > 0 ? dollars(a.amountCents) : "0.00", dollars(a.feesCents),
      a.amountCents < 0 ? dollars(-a.amountCents) : "0.00", a.year ?? "", a.reason, a.status, day(a.postedAt) ?? "",
    ]);
  }
  return csv(rows);
}
