/**
 * The one answer list in Past Years (docs/spec-past-years-answer-list.md):
 * each thing to answer, once, the most money first. Payees and their
 * questions, amount and assessment questions, the transfers and the accounts
 * that are not here. Pure; money is dollars on the rows, cents inside.
 */
import { accountLabel, money } from "~/components/Bank/bank";
import { groupByPayee, isStillToExplain } from "#core/shared/bank/past-payees";
import { pastQuestions, type Question } from "#core/shared/bank/past-questions";
import { SAY_MAX_QUESTIONS } from "#core/shared/bank/past-say";
import { needsVendor } from "#core/shared/bank/row-lines";
import { transferTextOf } from "#core/shared/bank/transfer-text";
import {
  contextOf, draftsFor, EXPENSE_CATEGORIES, KIND_LABELS, namesOf, OWNER_CATEGORIES, refusalText, suggestionLines, toCents, toLineDraft,
  type PastRow, type YearAnswer,
} from "./past-years";

/** One label for many rows, or each row's own lines: what `lines/bulk` takes. */
export type Part = { rowIds: string[]; label: Record<string, unknown> } | { rows: Array<{ rowId: string; lines: Array<Record<string, unknown>> }> };

/** Both sides of a transfer, shown once. `id` is the side a Confirm sends. */
export interface Pair {
  id: string;
  /** The other side, which the route labels with it. */
  otherRow: string;
  date: string;
  amount: number;
  from: string;
  to: string;
}
/** Lone transfers naming an account that is not here. */
export interface Unknown {
  last4: string;
  into: string[];
  out: string[];
}
/** Lone transfers waiting for another account's statement. */
export interface Waiting {
  id: string;
  label: string;
  count: number;
}

export interface AnswerItem {
  /** What "put away" remembers: the payee group's, the question's, `transfers` or `unknown|last4`. */
  id: string;
  kind: "payee" | "amount" | "assessment" | "transfers" | "unknown";
  rowIds: string[];
  totalCents: number;
  direction: "in" | "out" | null;
  /** The first line's name. */
  label: string;
  /** What the short choices answer; made up for a payee with none, and null where there are none. */
  question: Question | null;
  /** The question came from `pastQuestions`. */
  asked: boolean;
  /** Holds all of its payee group's rows. */
  whole: boolean;
  suggestion: PastRow["suggestion"] | null;
  /** The one category suggested on every row of a `payee` question. */
  category: string | null;
  held: string | null;
  homeChoice: string | null;
  ready: boolean;
  loan: boolean;
  bank: boolean;
  pairs?: Pair[];
  unknown?: Unknown;
}

// ── A payee's rows ──────────────────────────────────────────────────────────

const many = (n: number) => n.toLocaleString("en-US");
export const rowsWord = (n: number) => (n === 1 ? "1 row" : `${many(n)} rows`);

const categoryLabel = (key: string) => [...EXPENSE_CATEGORIES, ...OWNER_CATEGORIES].find((c) => c.key === key)?.label ?? key;
/** "Dues", or "Dues and Special assessment" when two accounts' rows differ. */
function ownerText(rows: readonly PastRow[]): string {
  const found = [...new Set(rows.flatMap((r) => (r.suggestion ? suggestionLines(r.suggestion) : [])).map((l) => l.category).filter(Boolean))] as string[];
  return found.length ? found.map(categoryLabel).join(" and ") : KIND_LABELS.owner_payment;
}
/** What a payee's rows are suggested as: home, category or kind, vendor. */
export function suggestionText(s: NonNullable<PastRow["suggestion"]>, rows: readonly PastRow[], names: ReturnType<typeof namesOf>): string {
  return [
    s.unit ? names.unit(s.unit) : "",
    s.kind === "owner_payment" ? ownerText(rows) : s.kind === "expense" && s.category ? categoryLabel(s.category) : KIND_LABELS[s.kind],
    s.vendor ? names.vendor(s.vendor) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** With one loan it is chosen already, and so is the one whose lender was suggested or named. */
export function chosenLoan<L extends { id: string; lender?: string | null }>(loans: readonly L[], picked: string, vendor: string): L | null {
  return loans.find((l) => l.id === picked) ?? loans.find((l) => !!l.lender && l.lender === vendor) ?? (loans.length === 1 ? loans[0]! : null);
}

/** Why a payee is left out of the bulk confirm: a person looks at its rows. */
export function heldText(rows: readonly PastRow[]): string | null {
  const some = (n: number) => (rows.length === 1 ? "" : `${many(n)} of ${many(rows.length)} rows: `);
  const misfit = rows.filter((r) => r.suggestion?.misfit);
  const homeless = rows.filter((r) => r.suggestion?.kind === "owner_payment" && !r.suggestion.unit);
  if (misfit.length) {
    const what = misfit.length === 1 ? `${money(Math.abs(misfit[0]!.amount))} is not` : "the amounts are not";
    return `Held back. ${some(misfit.length)}${what} this home's dues or an assessment.`;
  }
  if (homeless.length) return rows.length === 1 ? "Held back. Which home paid is not known." : `Held back. ${some(homeless.length)}the home that paid is not known.`;
  return null;
}

/** Would each row's suggestion save as it stands? */
export function savesAsItStands(rows: readonly PastRow[], year: YearAnswer): boolean {
  const ctx = contextOf(year);
  return rows.every((r) => {
    if (needsVendor(r.suggestion)) return false;
    const fund = year.accounts.find((a) => a.id === r.account)?.fund ?? null;
    const drafts = draftsFor({ ...r, lines: [] }, year);
    const whole = drafts.length === 1 ? toCents(r.amount) : undefined;
    const lines = drafts.map((d) => toLineDraft(d, Math.sign(r.amount), fund, whole, year.fundsOn));
    return !refusalText(r, lines, ctx);
  });
}

export const lendersOf = (year: Pick<YearAnswer, "loans">): ReadonlySet<string> => new Set((year.loans ?? []).flatMap((l) => (l.lender ? [l.lender] : [])));

/** Confirm All never takes a loan row (docs/plan-loan-tracking.md §4.3): its parts are looked at one by one. */
export const looksLikeLoan = (rows: readonly PastRow[], lenders: ReadonlySet<string>): boolean =>
  rows.some((r) => (r.suggestion ? suggestionLines(r.suggestion) : []).some((l) => l.category === "loan_interest" || l.kind.startsWith("loan_") || (!!l.vendor && lenders.has(l.vendor))));

/** The suggestion as label requests. */
export function partsOf(item: Pick<AnswerItem, "rowIds" | "suggestion">, year: Pick<YearAnswer, "rows">): Part[] {
  const s = item.suggestion!;
  const byId = new Map(year.rows.map((r) => [r.id, r]));
  const all = item.rowIds.map((id) => byId.get(id)!).filter(Boolean);
  // A row of two lines, or one naming its month, is sent with its own lines.
  if (all.some((r) => r.suggestion?.parts || r.suggestion?.forMonths?.length)) {
    return [{ rows: all.map((r) => ({
      rowId: r.id,
      lines: suggestionLines(r.suggestion!).map(({ id: _id, confirmed: _confirmed, strength: _strength, parts: _parts, misfit: _misfit, ...l }: any) => l),
    })) }];
  }
  // Dues and assessments are saved apart, each with its own account's category and fund (F31).
  const parts = new Map<string, PastRow[]>();
  for (const r of all) {
    const key = s.kind === "owner_payment" ? `${r.suggestion?.category ?? ""}|${r.suggestion?.fund ?? ""}` : "";
    parts.set(key, [...(parts.get(key) ?? []), r]);
  }
  return [...parts.values()].map((rows) => {
    const funds = new Set(rows.map((r) => r.suggestion?.fund ?? null));
    return {
      rowIds: rows.map((r) => r.id),
      label: {
        kind: s.kind,
        unit: s.unit ?? null,
        category: s.kind === "owner_payment" ? (rows[0]!.suggestion?.category ?? null) : (s.category ?? null),
        vendor: s.vendor ?? null,
        // Rows from two accounts each keep their own account's fund.
        fund: funds.size === 1 ? [...funds][0] : null,
        suggestedFrom: s.suggestedFrom ?? null,
        suggestedReason: s.suggestedReason ?? null,
      },
    };
  });
}

// ── Transfers ───────────────────────────────────────────────────────────────

type Accounts = YearAnswer["accounts"];

/** The open rows' transfers: pairs, those waiting for a statement, and those with an account that is not here. */
export function transfersOf(rows: readonly PastRow[], accounts: Accounts): { pairs: Pair[]; waiting: Waiting[]; unknown: Unknown[] } {
  const open = rows.filter((r) => !r.lines.length);
  const byMask = (last4: string) => accounts.find((a) => a.mask === last4) ?? null;
  const labelOf = (id: string | null | undefined) => {
    const a = accounts.find((x) => x.id === id);
    return a ? accountLabel(a) : "Another account";
  };

  // A pair counts once, whichever of its sides are shown here.
  const seen = new Set<string>();
  const pairs: Pair[] = open.flatMap((r) => {
    const other = r.suggestion?.kind === "transfer" ? r.suggestion.otherRow : null;
    if (!other || seen.has(r.id)) return [];
    seen.add(r.id).add(other);
    const partner = rows.find((x) => x.id === other);
    const named = transferTextOf(r.name)?.last4;
    const there = partner ? labelOf(partner.account) : labelOf(named ? byMask(named)?.id : null);
    const here = labelOf(r.account);
    return [{ id: r.id, otherRow: other, date: r.date, amount: Math.abs(r.amount), from: r.amount < 0 ? here : there, to: r.amount < 0 ? there : here }];
  });
  const paired = new Set(pairs.flatMap((p) => [p.id, p.otherRow]));

  const waiting = new Map<string, Waiting>();
  const unknown = new Map<string, Unknown>();
  // Open rows that name an account and have no partner.
  for (const row of open) {
    const named = paired.has(row.id) ? null : transferTextOf(row.name);
    if (!named) continue;
    const account = byMask(named.last4);
    if (!account) {
      const g = unknown.get(named.last4) ?? { last4: named.last4, into: [], out: [] };
      (row.amount > 0 ? g.into : g.out).push(row.id);
      unknown.set(named.last4, g);
    } else if (account.id !== row.account) {
      const g = waiting.get(account.id) ?? { id: account.id, label: accountLabel(account), count: 0 };
      g.count += 1;
      waiting.set(account.id, g);
    }
  }
  return { pairs, waiting: [...waiting.values()], unknown: [...unknown.values()] };
}

export const transfersWord = (n: number) => `${many(n)} ${n === 1 ? "transfer" : "transfers"}`;

export function unknownText(g: Unknown): string {
  const n = g.into.length + g.out.length;
  const way = !g.out.length ? "came from" : !g.into.length ? "went to" : "came from or went to";
  return `${transfersWord(n)} ${way} an account ending ${g.last4}, which is not in HOA Connect.`;
}

/** What Leave It Out sends: each way with its own note. */
export function leaveOutGroups(g: Unknown): Array<{ rowIds: string[]; note: string }> {
  const sides = [[g.into, "From"], [g.out, "To"]] as const;
  return sides.flatMap(([ids, way]) => (ids.length ? [{ rowIds: [...ids], note: `${way} an account ending ${g.last4}, not in HOA Connect` }] : []));
}

// ── The list ────────────────────────────────────────────────────────────────

const rowCount = (item: AnswerItem) => item.pairs?.length ?? item.rowIds.length;
/** Most money first, then most rows, then id. */
const byMoney = (a: AnswerItem, b: AnswerItem) => b.totalCents - a.totalCents || rowCount(b) - rowCount(a) || a.id.localeCompare(b.id);

const plain = { question: null, asked: false, whole: true, suggestion: null, category: null, held: null, homeChoice: null, ready: false, loan: false, bank: false };

export function answerList(year: YearAnswer, putAway: ReadonlySet<string>): { items: AnswerItem[]; waiting: Waiting[]; nameless: number; away: number } {
  const byId = new Map(year.rows.map((r) => [r.id, r]));
  const rowsOf = (ids: readonly string[]) => ids.map((id) => byId.get(id)!).filter(Boolean);
  const sumOf = (ids: readonly string[]) => rowsOf(ids).reduce((s, r) => s + Math.abs(toCents(r.amount)), 0);
  const isAway = (id: string) => putAway.has(`${year.year}|${id}`);
  const questions = pastQuestions({ rows: year.rows, charges: new Map(Object.entries(year.charges ?? {})) });
  const lenders = lendersOf(year);
  const items: AnswerItem[] = [];

  /** An `amount` or `assessment` question is its own item. */
  const ofQuestion = (q: Question, kind: "amount" | "assessment"): AnswerItem => ({
    ...plain,
    id: q.id,
    kind,
    rowIds: q.rowIds,
    totalCents: q.totalCents,
    direction: q.direction,
    label: `${many(q.rowIds.length)} deposits of ${money((q.amountCents ?? 0) / 100)}`,
    question: q,
    asked: true,
  });

  // An open assessment question keeps its rows: the payees do not show them (D3).
  const assessments = questions.filter((q) => q.kind === "assessment");
  const taken = new Set(assessments.filter((q) => !isAway(q.id)).flatMap((q) => q.rowIds));
  items.push(...assessments.map((q) => ofQuestion(q, "assessment")));

  const sizes = new Map(groupByPayee(year.rows).map((g) => [g.id, g.rowIds.length]));
  for (const g of groupByPayee(year.rows.filter((r) => !taken.has(r.id)))) {
    const rows = rowsOf(g.rowIds);
    const found = questions.find((q) => q.id === `home|${g.id}` || q.id === `payee|${g.id}` || q.id === `repeat|${g.id}`);
    const bank = g.id.startsWith("bank|");
    const kind = g.direction === "in" ? ("home" as const) : ("payee" as const);
    const made: Question = {
      id: `${kind}|${g.id}`,
      kind,
      title: kind === "home" ? `What is the money from ${g.label}?` : `What was the money to ${g.label} for?`,
      who: g.label,
      direction: g.direction,
      rowIds: [...g.rowIds],
      totalCents: g.totalCents,
      fromMonth: rows.map((r) => r.date.slice(0, 7)).sort()[0]!,
    };
    const suggestion = (g.suggestion as PastRow["suggestion"]) ?? null;
    const held = heldText(rows);
    const loan = looksLikeLoan(rows, lenders);
    const categories = new Set(found?.kind === "payee" ? rowsOf(found.rowIds).map((r) => r.suggestion?.category ?? null) : []);
    items.push({
      id: g.id,
      kind: "payee",
      rowIds: g.rowIds,
      totalCents: g.totalCents,
      direction: g.direction,
      label: g.label,
      question: found ?? (bank ? null : made),
      asked: !!found,
      whole: g.rowIds.length === sizes.get(g.id),
      suggestion,
      category: categories.size === 1 ? [...categories][0]! : null,
      held,
      homeChoice: g.homeChoice,
      ready: !!suggestion && !held && !loan && savesAsItStands(rows, year),
      loan,
      bank,
    });
  }

  items.push(...questions.filter((q) => q.kind === "amount").map((q) => ofQuestion(q, "amount")));

  const { pairs, waiting, unknown } = transfersOf(year.rows, year.accounts);
  if (pairs.length) {
    items.push({
      ...plain,
      id: "transfers",
      kind: "transfers",
      rowIds: pairs.flatMap((p) => [p.id, p.otherRow]),
      totalCents: pairs.reduce((s, p) => s + toCents(p.amount), 0),
      direction: null,
      label: "Moved between your own accounts",
      pairs,
    });
  }
  for (const g of unknown) {
    const rowIds = [...g.into, ...g.out];
    items.push({
      ...plain,
      id: `unknown|${g.last4}`,
      kind: "unknown",
      rowIds,
      totalCents: sumOf(rowIds),
      direction: !g.out.length ? "in" : !g.into.length ? "out" : null,
      label: unknownText(g),
      unknown: g,
    });
  }

  const here = items.filter((i) => !isAway(i.id));
  return { items: here.sort(byMoney), waiting, nameless: year.rows.filter(isStillToExplain).length, away: items.length - here.length };
}

/** The places already given are kept; new items go last, by money. */
export function inOrder(items: readonly AnswerItem[], order: readonly string[]): AnswerItem[] {
  const at = new Map(order.map((id, i) => [id, i]));
  const place = (i: AnswerItem) => at.get(i.id) ?? order.length;
  return [...items].sort((a, b) => place(a) - place(b) || byMoney(a, b));
}

// ── The short choices ───────────────────────────────────────────────────────

export type ChoiceKey = "label" | "home" | "vendor" | "loan" | "own" | "income" | "all";
export interface Choice {
  key: ChoiceKey;
  label: string;
}

const own: Choice = { key: "own", label: "Our Own Account" };
/** Each question's short answers, in order. */
export const QUESTION_CHOICES: Readonly<Record<Question["kind"], Choice[]>> = {
  amount: [],
  assessment: [{ key: "label", label: "Label Them" }],
  home: [{ key: "home", label: "A Home" }, { key: "income", label: "Other Income" }, { key: "loan", label: "A Loan" }, own],
  payee: [{ key: "vendor", label: "A Company or Person" }, { key: "loan", label: "A Loan Payment" }, own],
  repeat: [{ key: "income", label: "Laundry or Other Income" }, { key: "home", label: "An Owner" }, { key: "loan", label: "A Loan" }, own],
};

/** What "What it is" starts as. */
export const startingNote = (kind: Question["kind"] | undefined): string => (kind === "repeat" ? "Laundry" : "");

/** A payee's choices. The other items have none, and neither have the bank's own. A phone has no full form. */
export function choicesFor(item: AnswerItem, phone: boolean): Choice[] {
  if (item.kind !== "payee" || item.bank || !item.question) return [];
  const short = QUESTION_CHOICES[item.question.kind];
  return phone ? [...short] : [...short, { key: "all", label: "All Choices" }];
}

/** What is chosen, and filled in, when an item opens. `choice` is null where there is nothing to choose. */
export function firstChoice(item: AnswerItem, phone: boolean): { choice: ChoiceKey | null; unit: string; category: string; vendor: string; note: string } {
  const blank = { unit: "", category: "", vendor: "", note: "" };
  if (item.kind === "assessment") return { ...blank, choice: "label" };
  if (item.kind !== "payee") return { ...blank, choice: null };
  if (item.bank) return { ...blank, choice: phone ? null : "all" };
  const keys = choicesFor(item, phone).map((c) => c.key);
  const first = { ...blank, choice: keys[0]!, note: startingNote(item.question?.kind), category: item.category ?? "" };
  const s = item.suggestion;
  if (item.loan) return { ...blank, choice: "loan", vendor: s?.vendor ?? "" };
  if (item.asked || (!s && !item.held)) return first;
  const filled: { choice: ChoiceKey; unit: string; category: string; vendor: string; note: string } | null =
    s?.kind === "owner_payment" ? { ...blank, choice: "home", unit: s.unit ?? "" }
    : s?.kind === "expense" ? { ...blank, choice: "vendor", category: s.category ?? "", vendor: s.vendor ?? "" }
    : s?.kind === "other_income" ? { ...blank, choice: "income", note: s.note ?? "" }
    : null;
  if (!phone) return { ...(filled ?? blank), choice: "all" };
  return filled && keys.includes(filled.choice) ? filled : first;
}

/** What a sentence may be about, the open item first. */
export function sayItems(items: readonly AnswerItem[], openId: string | null): Array<{ itemId: string; kind: Question["kind"]; rowIds: string[] }> {
  return [...items.filter((i) => i.id === openId), ...items.filter((i) => i.id !== openId)]
    .flatMap((i) => (i.question ? [{ itemId: i.id, kind: i.question.kind, rowIds: i.question.rowIds }] : []))
    .slice(0, SAY_MAX_QUESTIONS);
}
