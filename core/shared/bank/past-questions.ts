/**
 * "Questions for you" in Past Years (docs/plan-past-years-questions.md, Q2;
 * docs/spec-past-books.md §14.4). Pure, no model call: the facts the rows
 * cannot say, found in the year's open rows and ranked by the money they
 * cover, and what one answer would do to each row. The app proposes; a person
 * reads the preview and confirms. Money is dollars on the rows, cents inside.
 */
import { cents } from "../money/charge-corrections";
import { chargeReason, matchCharge, type HomeCharges } from "./past-charges";
import { groupIdOf } from "./past-payees";
import { payeeOfRow } from "./payee-key";
import {
  bankOwnKind, lineRefusal, needsVendor, normaliseLine, ownerPaymentDefaults, REFUSAL_TEXT, suggestLines,
  type LineDraft, type SuggestedFrom, type SuggestedLine,
} from "./row-lines";
import { transferTextOf } from "./transfer-text";

/** One line of a suggestion as the year's read sends it. */
export interface QuestionLine {
  amount: number;
  kind: string;
  unit?: string | null;
  fund?: string | null;
  category?: string | null;
  vendor?: string | null;
  otherRow?: string | null;
  forMonths?: ReadonlyArray<{ month: string; amount: number }> | null;
  monthsBy?: string | null;
  suggestedFrom?: string | null;
  suggestedReason?: string | null;
}

export interface QuestionRow {
  id: string;
  date: string;
  amount: number;
  name: string;
  account: string | null;
  unit: string | null;
  lines: readonly unknown[];
  payeeKey?: string | null;
  homeChoice?: string | null;
  uploaded?: boolean;
  suggestion?: (QuestionLine & { parts?: readonly QuestionLine[]; misfit?: true }) | null;
}

export interface QuestionFacts {
  rows: readonly QuestionRow[];
  /** Each home's past bills (`chargesByHome`). */
  charges: ReadonlyMap<string, HomeCharges>;
  /** Months shared with owners, which take no label. */
  lockedMonths?: ReadonlySet<string>;
}

export type QuestionKind = "amount" | "assessment" | "home" | "payee" | "repeat";

export interface Question {
  /** Stable while its rows are open: what "Ask Me Later" remembers. */
  id: string;
  kind: QuestionKind;
  title: string;
  /** The payee or sender, when the question is about one. */
  who: string;
  direction: "in" | "out";
  rowIds: string[];
  totalCents: number;
  /** `amount`, `assessment`: the amount the rows share. */
  amountCents?: number;
  /** The earliest row's month, YYYY-MM. */
  fromMonth: string;
  /** Why no home is suggested, when the sender is on several. */
  hint?: string | null;
}

/** Deposits of one amount that are worth asking about. */
const REPEATS = 3;
/** Below this a repeated deposit is not asked about as an assessment. */
const SMALLEST_ASKED = 100_00;
/** With no dues on record, a company's deposit under this is "small". */
const SMALL_WITHOUT_DUES = 500_00;
/** One payment out this large is worth asking about on its own. */
const LARGE_ALONE = 1_000_00;

const money = (c: number) => `$${(Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const monthOf = (r: QuestionRow) => r.date.slice(0, 7);
const sum = (rows: readonly QuestionRow[]) => rows.reduce((s, r) => s + Math.abs(cents(r.amount)), 0);

/** The payee group a row belongs to (the "who the money was with" panel's). */
const payeeId = (r: QuestionRow): string | null => groupIdOf(r);
const isTransfer = (r: QuestionRow) => r.suggestion?.kind === "transfer" || !!transferTextOf(r.name);
const suggestedLines = (r: QuestionRow): readonly QuestionLine[] => (r.suggestion ? (r.suggestion.parts ?? [r.suggestion]) : []);
const homeless = (r: QuestionRow) => !r.unit && (!r.suggestion || (r.suggestion.kind === "owner_payment" && !r.suggestion.unit));
/** A suggestion a person could confirm as it stands: nothing left to ask. */
const answered = (r: QuestionRow) => {
  const s = r.suggestion;
  return !!s && !(s.kind === "owner_payment" && !s.unit) && !s.misfit && !needsVendor(s);
};
const readsAsAssessment = (r: QuestionRow) =>
  r.suggestion?.kind === "owner_payment" && !r.suggestion.misfit && suggestedLines(r).some((l) => l.category === "assessment");

const labelOf = (rows: readonly QuestionRow[]) => payeeOfRow({ name: rows[0]!.name }).label || rows[0]!.name;

function byKey<T>(rows: readonly T[], key: (r: T) => string | null): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    if (k) out.set(k, [...(out.get(k) ?? []), r]);
  }
  return out;
}

/** The questions to ask, the one covering the most money first. */
export function pastQuestions(facts: QuestionFacts): Question[] {
  const open = facts.rows.filter(
    (r) => !r.lines.length && r.amount !== 0 && !facts.lockedMonths?.has(monthOf(r)) && !isTransfer(r) && !bankOwnKind(r.name, cents(r.amount)),
  );
  const moneyIn = open.filter((r) => r.amount > 0);
  const homes = [...facts.charges.values()];
  const dues = homes.flatMap((h) => h.dues.map((d) => d.cents));
  const small = dues.length ? Math.min(...dues) : SMALL_WITHOUT_DUES;

  const out: Question[] = [];
  const add = (kind: QuestionKind, key: string, rows: readonly QuestionRow[], title: string, more: Partial<Question> = {}) => {
    const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
    out.push({
      id: `${kind}|${key}`,
      kind,
      title,
      who: "",
      direction: rows[0]!.amount > 0 ? "in" : "out",
      rowIds: sorted.map((r) => r.id),
      totalCents: sum(rows),
      fromMonth: monthOf(sorted[0]!),
      ...more,
    });
  };

  // One company's small deposits, month after month.
  const repeating = new Set<string>();
  for (const [key, rows] of byKey(moneyIn.filter(homeless), payeeId)) {
    const company = payeeOfRow({ name: rows[0]!.name }).rail !== "person";
    if (!company || rows.length < REPEATS || new Set(rows.map(monthOf)).size < REPEATS || rows.some((r) => cents(r.amount) >= small)) continue;
    for (const r of rows) repeating.add(r.id);
    const who = labelOf(rows);
    add("repeat", key, rows, `${who} has paid you ${count(rows.length, "small deposit")}, ${money(sum(rows))}. Is this laundry or other income?`, { who });
  }

  // An amount that is in no past rate.
  const unexplained = moneyIn.filter((r) => {
    if (repeating.has(r.id) || (r.suggestion && r.suggestion.kind !== "owner_payment")) return false;
    const c = cents(r.amount);
    return c >= SMALLEST_ASKED && homes.every((h) => {
      const match = matchCharge(h, c, r.date);
      return !match || match.type === "neither";
    });
  });
  for (const [key, rows] of byKey(unexplained, (r) => String(cents(r.amount)))) {
    if (rows.length < REPEATS) continue;
    const c = cents(rows[0]!.amount);
    add("amount", key, rows, `${count(rows.length, "deposit")} of ${money(c)}. Was there an assessment of this amount?`, { amountCents: c });
  }

  // Deposits the rates now read as an assessment. A named payer with no home is asked about first.
  const assessed = moneyIn.filter((r) => readsAsAssessment(r) && (!homeless(r) || !payeeId(r)));
  for (const [key, rows] of byKey(assessed, (r) => String(cents(r.amount)))) {
    if (rows.length < REPEATS) continue;
    const c = cents(rows[0]!.amount);
    add("assessment", key, rows, `${count(rows.length, "deposit")} of ${money(c)} match an assessment. Label them?`, { amountCents: c });
  }

  for (const [key, rows] of byKey(moneyIn.filter((r) => homeless(r) && !repeating.has(r.id)), payeeId)) {
    const who = labelOf(rows);
    add("home", key, rows, `Which home does ${who} pay for? ${count(rows.length, "deposit")}, ${money(sum(rows))}`, {
      who,
      hint: rows.find((r) => r.homeChoice)?.homeChoice ?? null,
    });
  }

  for (const [key, rows] of byKey(open.filter((r) => r.amount < 0 && !answered(r)), payeeId)) {
    if (rows.length < 2 && sum(rows) < LARGE_ALONE) continue;
    const who = labelOf(rows);
    add("payee", key, rows, `Who is ${who}? ${count(rows.length, "payment")}, ${money(sum(rows))}`, { who });
  }

  return out.sort((a, b) => b.totalCents - a.totalCents || b.rowIds.length - a.rowIds.length || a.id.localeCompare(b.id));
}

/** An `amount` question answered: the past rate to add, for the rate form. */
export function rateDraftFor(q: Question, stream: "dues" | "assessment") {
  return {
    title: stream === "dues" ? "Monthly dues" : "Special assessment",
    stream,
    frequency: stream === "dues" ? ("monthly" as const) : ("once" as const),
    amount: ((q.amountCents ?? 0) / 100).toFixed(2),
    fromMonth: q.fromMonth,
  };
}
export type RateDraft = ReturnType<typeof rateDraftFor>;

export type QuestionAnswer =
  /** `assessment`: label the deposits as the rates read them. */
  | { type: "label" }
  | { type: "home"; unit: string; unitLabel: string }
  | { type: "vendor"; vendor: string | null; category: string }
  /** Money out: a loan payment. Money in: the loan arriving. */
  | { type: "loan"; vendor: string | null }
  /** Money between this account and another the community holds. */
  | { type: "own" }
  | { type: "income"; note: string };

export interface PlanFacts extends QuestionFacts {
  accounts: ReadonlyArray<{ id: string; fund: string | null }>;
  funds: ReadonlyArray<{ id: string; kind?: string | null }>;
  fundsOn: boolean;
  startDate: string | null;
  units: ReadonlySet<string>;
}

export interface AnswerPlan {
  rows: Array<{ rowId: string; lines: LineDraft[] }>;
  /** Rows of the question the answer leaves alone, and why. */
  left: Array<{ rowId: string; why: string }>;
}

const bare = ({ strength: _s, parts: _p, misfit: _m, ...line }: SuggestedLine): LineDraft => line;

/** A suggestion's stored lines as drafts. */
const draftsOfSuggestion = (r: QuestionRow): LineDraft[] =>
  suggestedLines(r).map((l) => ({
    amountCents: cents(l.amount),
    kind: l.kind as LineDraft["kind"],
    unitId: l.unit ?? null,
    fundId: l.fund ?? null,
    category: l.category ?? null,
    forMonths: l.forMonths?.map((m) => ({ month: m.month, cents: cents(m.amount) })) ?? null,
    monthsBy: (l.monthsBy ?? null) as LineDraft["monthsBy"],
    suggestedFrom: (l.suggestedFrom ?? null) as SuggestedFrom | null,
    suggestedReason: l.suggestedReason ?? null,
  }));

/** What an answer would do, row by row. Nothing is written here. */
export function planAnswer(q: Question, answer: QuestionAnswer, facts: PlanFacts): AnswerPlan {
  const plan: AnswerPlan = { rows: [], left: [] };
  const byId = new Map(facts.rows.map((r) => [r.id, r]));
  const fundIds = new Set(facts.funds.map((f) => f.id));
  for (const id of q.rowIds) {
    const row = byId.get(id);
    if (!row || row.lines.length) continue;
    const amountCents = cents(row.amount);
    const accountFundId = facts.accounts.find((a) => a.id === row.account)?.fund ?? null;
    const account = { fundId: facts.fundsOn ? accountFundId : null, fundKind: facts.funds.find((f) => f.id === accountFundId)?.kind ?? null };
    let lines: LineDraft[];
    if (answer.type === "label") lines = draftsOfSuggestion(row);
    else if (answer.type === "home") {
      // The same reading as a suggestion for this home: dues, an assessment or both.
      const [best] = suggestLines(
        { amountCents, date: row.date, name: row.name, uploaded: row.uploaded },
        { rowUnitId: answer.unit, charges: facts.charges },
      );
      if (!best) continue;
      if (best.misfit) {
        plan.left.push({ rowId: id, why: chargeReason({ type: "neither" }, amountCents) });
        continue;
      }
      lines = (best.parts ?? [bare(best)]).map((l) =>
        ownerPaymentDefaults({ ...l, fundId: l.fundId ?? account.fundId, suggestedReason: `Answered: pays for ${answer.unitLabel}` }, account),
      );
    } else {
      const line: LineDraft =
        answer.type === "vendor"
          ? { amountCents, kind: "expense", category: answer.category, vendorId: answer.vendor }
          : answer.type === "loan" && amountCents < 0
            ? { amountCents, kind: "expense", category: "other", vendorId: answer.vendor, note: "Loan payment" }
            : answer.type === "loan"
              ? { amountCents, kind: "transfer", note: "Loan" }
              : answer.type === "own"
                ? { amountCents, kind: "transfer", note: "Our own account" }
                : { amountCents, kind: "other_income", note: answer.note };
      lines = [line];
    }
    lines = lines.map((l) => normaliseLine(l, { accountFundId, fundsOn: facts.fundsOn }));
    const refusal = lineRefusal(
      { amountCents, date: row.date, source: row.uploaded ? "upload" : "plaid" },
      lines,
      { startDate: facts.startDate, fundsOn: facts.fundsOn, yearClosed: false, units: facts.units, funds: fundIds },
    );
    if (refusal) plan.left.push({ rowId: id, why: REFUSAL_TEXT[refusal.reason] });
    else plan.rows.push({ rowId: id, lines });
  }
  return plan;
}
