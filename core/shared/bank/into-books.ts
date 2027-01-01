/**
 * Into the books (package PB.7, docs/spec-past-books.md §7.4, §9). Pure, in
 * cents. What the worksheet proposes to 4.11, and whether a year may close:
 *
 *   adjustmentProposals   per fund: should hold at the end of the year before
 *                         the start − the fund's opening now, capped by what
 *                         is under review (a move in) or what the fund opens
 *                         at (a move back to the line)
 *   broughtForwardProposals  per home: the year's closing difference, less
 *                         what 4.11 already brought forward for the home
 *   paidAheadProposals    per home: the worksheet's paid-ahead money, less
 *                         what PB.A (or an earlier PB.7 list) already credited;
 *                         a credit is never taken back
 *   closeProblems         what keeps a year from closing
 *
 * The worksheet is never money in the books: each proposal goes to the board
 * through 4.11's approvals, with the figures frozen in `worksheet_snapshot`.
 */
import { fiscalYearOf } from "../finance/reports";
import { fundShares } from "../billing/split";
import { availableToMove, dayBefore, fundOpeningNow, longDay, usd, type AdjustmentRecord, type OpeningRecord } from "../money/opening";
import { openingBatchOf, type OpeningBatch, type PaidAheadHome } from "../money/paid-ahead";
import { alreadyBroughtForward, netBroughtForward } from "../money/opening-balances";
import type { FundFigure, FundFigures } from "./past-year-figures";
import { monthName, type GridHome, type PastBankRow, type YearSummary } from "./past-summary";

/** An adjustment with the Past Years year it came from. */
export interface IntoBooksAdjustment extends AdjustmentRecord {
  pastYearId: string | null;
}

/** The fiscal year the books' start follows: the only one whose figures go into the books. */
export const lastPastYear = (startDate: string, startMonth: number): number => fiscalYearOf(dayBefore(startDate), startMonth);

// ── Adjustments per fund (§7.4) ─────────────────────────────────────────────

/** `capped`: it does not match, and nothing can be moved to make it. */
export type AdjustmentState = "ask" | "matches" | "capped" | "waiting" | "closed_fund";

export interface AdjustmentProposal {
  fundId: string;
  name: string;
  shouldHoldCents: number;
  openingNowCents: number;
  /** Should hold − opening now. */
  differenceCents: number;
  /** What to ask for: the difference, capped. Positive moves money in from the line. */
  proposedCents: number;
  /** Why the ask is less than the difference. */
  cappedBy: "line" | "fund" | null;
  state: AdjustmentState;
  /** A fund adjustment already waiting for the board (4.11 allows one per fund). */
  waitingId: string | null;
  /** Posted adjustments asked from this year, newest last. */
  posted: Array<{ id: string; cents: number; postedAt: string | null }>;
}

export function adjustmentProposals(input: {
  figures: FundFigures;
  opening: Pick<OpeningRecord, "fundLines" | "underReviewOpeningCents">;
  adjustments: readonly IntoBooksAdjustment[];
  funds: ReadonlyArray<{ id: string; status?: string | null }>;
  pastYearId: string | null;
}): { funds: AdjustmentProposal[]; availableCents: number } {
  const available = availableToMove(input.opening, input.adjustments);
  const statusOf = new Map(input.funds.map((f) => [String(f.id), f.status ?? "active"]));
  const funds = input.figures.funds.map((f): AdjustmentProposal => {
    const now = fundOpeningNow(f.fundId, input.opening, input.adjustments);
    const difference = f.shouldHoldCents - now;
    let proposed = difference;
    let cappedBy: AdjustmentProposal["cappedBy"] = null;
    if (difference > 0 && difference > Math.max(0, available)) {
      proposed = Math.max(0, available);
      cappedBy = "line";
    } else if (difference < 0 && -difference > now) {
      proposed = -Math.max(0, now);
      cappedBy = "fund";
    }
    const waiting = input.adjustments.find((a) => a.kind === "fund" && a.status === "proposed" && a.fundId === f.fundId) ?? null;
    const posted = input.adjustments
      .filter((a) => a.kind === "fund" && a.status === "posted" && a.fundId === f.fundId && input.pastYearId && a.pastYearId === input.pastYearId)
      .sort((a, b) => String(a.postedAt ?? "").localeCompare(String(b.postedAt ?? "")))
      .map((a) => ({ id: a.id, cents: a.amountCents, postedAt: a.postedAt }));
    const state: AdjustmentState = (statusOf.get(f.fundId) ?? "active") !== "active" ? "closed_fund" : waiting ? "waiting" : difference === 0 ? "matches" : proposed === 0 ? "capped" : "ask";
    return { fundId: f.fundId, name: f.name, shouldHoldCents: f.shouldHoldCents, openingNowCents: now, differenceCents: difference, proposedCents: proposed, cappedBy, state, waitingId: waiting?.id ?? null, posted };
  });
  return { funds, availableCents: available };
}

/** The frozen figures on a fund adjustment asked from the worksheet. */
export function fundSnapshot(year: number, f: FundFigure, p: AdjustmentProposal, amountCents: number, availableCents: number) {
  return {
    source: "past_books",
    year,
    fundId: f.fundId,
    fund: f.name,
    openingCents: f.openingCents,
    openingFrom: f.openingFrom,
    collectedCents: f.collected.cents,
    otherIncomeCents: f.otherIncome.cents,
    spentCents: f.spent.cents,
    movedCents: f.moved.cents,
    ...(f.loan ? { loanCents: f.loan.cents } : {}),
    shouldHoldCents: f.shouldHoldCents,
    heldBy: f.heldBy,
    openingNowCents: p.openingNowCents,
    underReviewAvailableCents: availableCents,
    proposedCents: p.proposedCents,
    amountCents,
  };
}

/** "From bank statements, 2026". */
export const worksheetReason = (year: number): string => `From bank statements, ${year}`;

// ── Balances brought forward (§9) ───────────────────────────────────────────

export type BroughtForwardState = "ask" | "waiting" | "brought" | "more_than_owed" | "overpaid" | "no_owner" | "settled";

export interface BroughtForwardProposal {
  unitId: string;
  label: string;
  memberId: string | null;
  household: string | null;
  /** The year's closing difference: owed on the first day + owed − paid. */
  owedCents: number;
  /** Brought forward already, waiting or posted (4.11's single ones and earlier lists). */
  alreadyCents: number;
  proposedCents: number;
  state: BroughtForwardState;
  /** Months paid less than owed, "Mar 2026". */
  behind: string[];
}

export function broughtForwardProposals(input: {
  grid: readonly GridHome[];
  homes: readonly PaidAheadHome[];
  adjustments: readonly AdjustmentRecord[];
}): BroughtForwardProposal[] {
  const home = new Map(input.homes.map((h) => [h.unitId, h]));
  // What each home already has brought forward from any source (4.11, an earlier list, 5.2's import or
  // list), every fund together: the shared rule (spec-payments-onboarding §3.3) nets the year's difference.
  const onAccount = (unitId: string) => alreadyBroughtForward(input.adjustments, { unitId, fundId: "any" });
  return input.grid
    .map((g) => ({ g, had: onAccount(g.unitId) }))
    .filter(({ g, had }) => g.differenceCents != null && (g.differenceCents !== 0 || had.lines.length > 0))
    .map(({ g, had }): BroughtForwardProposal => {
      const owed = g.differenceCents!;
      const done = had.cents + had.feesCents;
      const h = home.get(g.unitId);
      const net = netBroughtForward({ cents: owed }, { cents: done });
      const proposed = net.cents;
      const state: BroughtForwardState =
        owed < 0 ? "overpaid" : net.state === "smaller" ? "more_than_owed" : proposed === 0 ? (done ? (had.waiting ? "waiting" : "brought") : "settled") : !h ? "no_owner" : "ask";
      return {
        unitId: g.unitId,
        label: g.label,
        memberId: h?.memberId ?? null,
        household: h?.household ?? null,
        owedCents: owed,
        alreadyCents: done,
        proposedCents: state === "ask" ? proposed : 0,
        state,
        behind: g.behind.map(monthName),
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
}

// ── Balances brought forward, by fund (PB.7b) ──────────────────────────────

/** One fund's part of a home's balance brought forward. */
export interface BroughtForwardFundPart {
  fundId: string;
  cents: number;
}

/**
 * Why a home's balance went to Operating whole: no past rate bills it
 * (`no_rate`), or every fund's owed is paid or brought forward already and
 * what is left came from the first day's typed balance (`not_by_fund`).
 */
export type BroughtForwardFallback = "no_rate" | "not_by_fund";

export interface BroughtForwardSplit {
  parts: BroughtForwardFundPart[];
  fallback: BroughtForwardFallback | null;
}

/**
 * Split what a home brings forward across the funds it is behind in
 * (spec-past-books.md §15 PB.7b). Per fund: owed (the past rates' lines over
 * every worksheet month, dues to their fund lines, an assessment to its fund,
 * a line with no fund to Operating) − paid (confirmed owner payments for those
 * months carrying the fund) − brought forward already in that fund. The
 * amount is shared by those figures with `fundShares` (the live engine's
 * remainder rule), so a home behind exactly $1,200.00 of dues and $800.00 of
 * the assessment brings forward exactly those two. A home with no rate, or
 * nothing owed by fund, goes to Operating whole and says why.
 */
export function broughtForwardFunds(input: {
  unitId: string;
  cents: number;
  /** The home's owed table across the worksheet years up to the year's end. */
  owed: ReadonlyArray<{ month: string; lines: ReadonlyArray<{ fundId: string | null; cents: number }> }> | undefined;
  rows: readonly PastBankRow[];
  adjustments: readonly AdjustmentRecord[];
  operatingFundId: string | null;
  /** The community's funds; a closed or unknown fund's part goes to Operating. */
  funds: ReadonlyArray<{ id: string; status?: string | null }>;
}): BroughtForwardSplit {
  const operating = input.operatingFundId;
  const active = new Set(input.funds.filter((f) => (f.status ?? "active") === "active").map((f) => String(f.id)));
  const fundOf = (id: string | null): string | null => (id && active.has(id) ? id : operating);
  const whole = (fallback: BroughtForwardFallback): BroughtForwardSplit => ({ parts: operating && input.cents > 0 ? [{ fundId: operating, cents: input.cents }] : [], fallback });
  if (input.cents <= 0) return { parts: [], fallback: null };

  const months = new Set<string>();
  const left = new Map<string, number>();
  const add = (fund: string | null, c: number) => {
    if (fund) left.set(fund, (left.get(fund) ?? 0) + c);
  };
  for (const m of input.owed ?? []) {
    months.add(m.month);
    for (const l of m.lines) add(fundOf(l.fundId), l.cents);
  }
  if (!left.size) return whole("no_rate");
  const first = [...months].sort()[0]!;
  const last = [...months].sort().at(-1)!;
  for (const r of input.rows) {
    for (const l of r.lines) {
      if (!l.confirmed || l.kind !== "owner_payment" || l.unitId !== input.unitId || !l.fundId) continue;
      const paid = l.forMonths?.length ? l.forMonths.filter((m) => months.has(m.month)).reduce((s, m) => s + m.cents, 0) : r.date.slice(0, 7) >= first && r.date.slice(0, 7) <= last ? l.cents : 0;
      add(fundOf(l.fundId), -paid);
    }
  }
  for (const a of input.adjustments) {
    if (a.kind !== "owner" || a.amountCents <= 0 || a.unitId !== input.unitId || (a.status !== "proposed" && a.status !== "posted")) continue;
    add(fundOf(a.fundId), -a.amountCents);
  }
  // Operating first, then the funds in the order the rates name them.
  const behind = [...left.entries()].filter(([, c]) => c > 0).sort(([a], [b]) => Number(b === operating) - Number(a === operating));
  if (!behind.length) return whole("not_by_fund");
  const shares = fundShares(input.cents, behind.map(([fundId, c]) => ({ fundId, bps: c })));
  return { parts: behind.map(([fundId], i) => ({ fundId, cents: shares[i]! })).filter((p) => p.cents > 0), fallback: null };
}

/** "Unit 7 has no past rate: its $120.00 is brought forward to Operating." */
export function fallbackWords(label: string, cents: number, fallback: BroughtForwardFallback): string {
  return fallback === "no_rate"
    ? `${label} has no past rate: its ${usd(cents)} is brought forward to Operating.`
    : `${label}'s ${usd(cents)} is not owed to any one fund by the past rates: it is brought forward to Operating.`;
}

/** The frozen figures on one fund's part of a home's balance brought forward; `amountCents` is the part's (books rule 23). */
export function broughtForwardSnapshot(year: number, g: GridHome, p: BroughtForwardProposal, part?: BroughtForwardFundPart & { fallback?: BroughtForwardFallback | null }) {
  return {
    source: "past_books",
    year,
    unitId: g.unitId,
    home: g.label,
    openingOwedCents: g.openingOwedCents,
    owedForYearCents: g.owedCents,
    paidCents: g.total.cents,
    differenceCents: g.differenceCents,
    alreadyCents: p.alreadyCents,
    behind: g.behind,
    ...(part ? { fundId: part.fundId, homeCents: p.proposedCents, ...(part.fallback ? { fallback: part.fallback } : {}) } : {}),
    amountCents: part ? part.cents : p.proposedCents,
  };
}

/** The reason each owner sees on the charge. */
export function broughtForwardReason(year: number, startDate: string, behind: readonly string[]): string {
  const months = behind.length ? `: ${behind.length > 3 ? `${behind.slice(0, 3).join(", ")} and ${behind.length - 3} more` : behind.join(", ")}` : "";
  return `Owed before ${longDay(startDate)}, from the association's ${year} bank statements${months}`;
}

// ── Paid-ahead credits (§9, P11) ────────────────────────────────────────────

export type PaidAheadState = "ask" | "credited" | "less_than_credited" | "no_owner";

export interface PaidAheadProposal {
  unitId: string;
  label: string;
  memberId: string | null;
  household: string | null;
  /** Confirmed `paid_ahead` lines on the home, every past year. */
  worksheetCents: number;
  /** Credited already in a paid-ahead list, waiting or posted. */
  creditedCents: number;
  proposedCents: number;
  state: PaidAheadState;
  /** The latest credit: when, and whether from a pasted list (PB.A) or the worksheet. */
  credit: { day: string | null; from: "pasted_list" | "statements"; waiting: boolean } | null;
  rows: Array<{ id: string; cents: number }>;
}

/** The paid-ahead credits already on each home: owner credits in a paid-ahead list, waiting or posted. */
export function creditedByHome(adjustments: readonly IntoBooksAdjustment[], batches: ReadonlyMap<string, OpeningBatch | null>) {
  const out = new Map<string, { cents: number; latest: IntoBooksAdjustment }>();
  for (const a of adjustments) {
    if (a.kind !== "owner" || a.amountCents >= 0 || !a.unitId || !a.approvalId || (a.status !== "proposed" && a.status !== "posted")) continue;
    if (batches.get(a.approvalId)?.batch !== "paid_ahead") continue;
    const had = out.get(a.unitId);
    const when = (x: IntoBooksAdjustment) => String(x.postedAt ?? x.dateCreated ?? "");
    out.set(a.unitId, { cents: (had?.cents ?? 0) - a.amountCents, latest: !had || when(a) > when(had.latest) ? a : had.latest });
  }
  return out;
}

export function paidAheadProposals(input: {
  rows: readonly PastBankRow[];
  units: ReadonlyArray<{ id: string; label: string }>;
  homes: readonly PaidAheadHome[];
  adjustments: readonly IntoBooksAdjustment[];
  /** Every `opening` approval's batch, by approval id. */
  batches: ReadonlyMap<string, OpeningBatch | null>;
}): PaidAheadProposal[] {
  const worksheet = new Map<string, { cents: number; rows: Array<{ id: string; cents: number }> }>();
  for (const r of input.rows) {
    for (const l of r.lines) {
      if (!l.confirmed || l.kind !== "paid_ahead" || !l.unitId) continue;
      const w = worksheet.get(l.unitId) ?? { cents: 0, rows: [] };
      w.cents += l.cents;
      w.rows.push({ id: r.id, cents: l.cents });
      worksheet.set(l.unitId, w);
    }
  }
  const credited = creditedByHome(input.adjustments, input.batches);
  const home = new Map(input.homes.map((h) => [h.unitId, h]));
  const label = new Map(input.units.map((u) => [u.id, u.label]));
  const ids = [...new Set([...worksheet.keys(), ...credited.keys()])];
  return ids
    .map((unitId): PaidAheadProposal => {
      const w = worksheet.get(unitId) ?? { cents: 0, rows: [] };
      const c = credited.get(unitId);
      const h = home.get(unitId);
      const gap = w.cents - (c?.cents ?? 0);
      const state: PaidAheadState = gap < 0 ? "less_than_credited" : gap === 0 ? "credited" : !h ? "no_owner" : "ask";
      return {
        unitId,
        label: label.get(unitId) ?? h?.label ?? "A home",
        memberId: h?.memberId ?? null,
        household: h?.household ?? null,
        worksheetCents: w.cents,
        creditedCents: c?.cents ?? 0,
        proposedCents: state === "ask" ? gap : 0,
        state,
        credit: c
          ? {
              day: (c.latest.postedAt ?? c.latest.dateCreated ?? "").slice(0, 10) || null,
              from: c.latest.pastYearId ? "statements" : "pasted_list",
              waiting: c.latest.status === "proposed",
            }
          : null,
        rows: w.rows,
      };
    })
    .filter((p) => p.worksheetCents > 0 || p.state === "less_than_credited")
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
}

/** "Credited on Jan 3, 2027 (pasted list)". */
export function creditedWords(p: Pick<PaidAheadProposal, "credit">): string | null {
  if (!p.credit) return null;
  const from = p.credit.from === "pasted_list" ? "pasted list" : "from bank statements";
  if (p.credit.waiting) return `Waiting for the board (${from})`;
  return p.credit.day ? `Credited on ${longDay(p.credit.day)} (${from})` : `Credited (${from})`;
}

/** The frozen figures on one home's paid-ahead credit. */
export function paidAheadSnapshot(year: number, p: PaidAheadProposal) {
  return {
    source: "past_books",
    year,
    unitId: p.unitId,
    home: p.label,
    worksheetCents: p.worksheetCents,
    creditedCents: p.creditedCents,
    rows: p.rows.map((r) => r.id),
    // The adjustment's amount: a credit is negative.
    amountCents: -p.proposedCents,
  };
}

/** Every `opening` approval's batch by id. */
export function batchesOf(approvals: ReadonlyArray<{ id: unknown; lines?: unknown }>): Map<string, OpeningBatch | null> {
  return new Map(approvals.map((a) => [String(a.id), openingBatchOf(a.lines)]));
}

// ── Closing a year (§9) ─────────────────────────────────────────────────────

export interface CloseProblem {
  reason: "does_not_add_up" | "not_labelled" | "open_adjustment";
  message: string;
}

/**
 * What keeps a year from closing: a statement month that does not add up,
 * money no confirmed line covers (or covered as Not explained yet), and an
 * adjustment asked from the year that the board has not decided.
 */
export function closeProblems(input: {
  /** `notLabelled` counts Not explained yet lines as unlabelled (past-summary.ts `unlabelledCents`). */
  summary: Pick<YearSummary, "accounts" | "notLabelled">;
  openAdjustments: number;
}): CloseProblem[] {
  const out: CloseProblem[] = [];
  const red = input.summary.accounts.flatMap((a) => a.months.filter((m) => m.proof === "does_not_add_up").map((m) => `${a.label} ${monthName(m.month)}`));
  if (red.length) out.push({ reason: "does_not_add_up", message: `${red.length === 1 ? "A statement does" : `${red.length} statements do`} not add up: ${red.slice(0, 4).join(", ")}${red.length > 4 ? "…" : ""}.` });
  const rows = new Set(input.summary.notLabelled.flatMap((n) => n.rows.map((r) => r.id)));
  if (rows.size) out.push({ reason: "not_labelled", message: `${rows.size} ${rows.size === 1 ? "row is" : "rows are"} not labelled yet. Label each, or mark it Not ours.` });
  if (input.openAdjustments) {
    out.push({ reason: "open_adjustment", message: `${input.openAdjustments} ${input.openAdjustments === 1 ? "adjustment asked from this year is" : "adjustments asked from this year are"} waiting for the board.` });
  }
  return out;
}

/** "Closed Feb 2, 2027 by Pat Lee". */
export const closedWords = (closedAt: string | null, by: string | null): string =>
  `Closed${closedAt ? ` ${longDay(closedAt.slice(0, 10))}` : ""}${by ? ` by ${by}` : ""}`;
