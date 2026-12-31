/**
 * Review with the Assistant (docs/plan-past-books-worksheet.md §2.2a,
 * docs/spec-past-books.md §13 `POST review`, PB.8a). Pure.
 *
 *   - `stripForReview`: what PB.8's `stripIdentifiers` takes out (account,
 *     card, routing, reference, confirmation and trace numbers, emails), and
 *     check numbers too. Labelling never needs a check number: a home is found
 *     by the payer's name, a kind by the wording, the months by the amount.
 *   - `reviewPayload`: the one message the model reads. Only the rows asked
 *     about, the homes with their owners and remembered payer names, the funds,
 *     the past rates, and how earlier rows were labelled. No id leaves: rows,
 *     homes and funds go as short keys (`R1`, `H1`, `F1`) and come back as them.
 *   - `reviewFrom`: the model's tool call made safe: every key checked, every
 *     word stripped again, one suggestion a row, rows outside the review
 *     dropped. It labels nothing: a person accepts, edits or rejects.
 *
 * Money is cents inside, dollars in the payload.
 */
import { stripIdentifiers } from "./statement-pdf";
import { LINE_KINDS, LOAN_KINDS, type LineKind } from "./row-lines";
import { EXPENSE_CATEGORY_KEYS } from "../finance/categories";

// ── Stripping ───────────────────────────────────────────────────────────────

/** "CHECK 1042", "CHK #1042", "CK NO. 88", "CHEQUE 1042": the word stays, the number goes. */
const CHECK = /\b(check|chk|ck|cheque)\b\.?\s*(?:no\.?|nbr|num(?:ber)?)?\s*#?\s*\d{1,4}\b/gi;
/** A lone "#1042" (a check or item number), but not "Unit #12" or "Apt #3". */
const HASH = /(?<!\b(?:unit|apt|apartment|lot|home|suite|ste|bldg|building)\.?\s*)#\s?\d{1,4}\b/gi;

/** A description fit for the assistant: no account, card, routing, reference or check number. */
export function stripForReview(text: string | null | undefined): string {
  return stripIdentifiers(text).replace(CHECK, "$1").replace(HASH, " ").replace(/\s+/g, " ").trim();
}

// ── The payload ─────────────────────────────────────────────────────────────

/** At most this many rows in one review: the answer must fit one reply. */
export const REVIEW_MAX_ROWS = 250;
/** At most this many earlier labels sent as examples. */
export const REVIEW_MAX_EXAMPLES = 150;

export interface ReviewRow {
  id: string;
  date: string;
  amountCents: number;
  /** The bank's words for the row. */
  name: string;
  /** "Operating checking", never its number. */
  account: string | null;
}

export interface ReviewHome {
  id: string;
  label: string;
  /** Owners and when they owned it (YYYY-MM-DD or null). */
  owners: ReadonlyArray<{ name: string; from: string | null; to: string | null }>;
  /** Payer names the board already confirmed for this home. */
  knownNames: readonly string[];
}

export interface ReviewFund {
  id: string;
  name: string;
}

export interface ReviewRate {
  fromMonth: string;
  stream: string;
  title: string;
  amountCents: number;
  frequency: string;
  /** "every home", "Units 3A, 3B". */
  who: string;
}

/** An earlier row already labelled: its words and what it was. */
export interface ReviewExample {
  name: string;
  homeId: string | null;
  kind: LineKind;
  category: string | null;
}

export interface ReviewKeys {
  rows: Map<string, string>;
  homes: Map<string, string>;
  funds: Map<string, string>;
}

const dollars = (c: number) => Math.round(c) / 100;
const clean = (s: string | null | undefined, max = 120) => stripForReview(s).slice(0, max);

export function reviewPayload(input: {
  rows: readonly ReviewRow[];
  homes: readonly ReviewHome[];
  funds: readonly ReviewFund[];
  rates: readonly ReviewRate[];
  examples: readonly ReviewExample[];
  fundsOn: boolean;
}): { payload: Record<string, unknown>; keys: ReviewKeys } {
  const keys: ReviewKeys = { rows: new Map(), homes: new Map(), funds: new Map() };
  const homeKey = new Map<string, string>();
  input.homes.forEach((h, i) => {
    keys.homes.set(`H${i + 1}`, h.id);
    homeKey.set(h.id, `H${i + 1}`);
  });
  input.funds.forEach((f, i) => keys.funds.set(`F${i + 1}`, f.id));

  const rows = input.rows.slice(0, REVIEW_MAX_ROWS).map((r, i) => {
    keys.rows.set(`R${i + 1}`, r.id);
    return { key: `R${i + 1}`, date: r.date.slice(0, 10), amount: dollars(r.amountCents), words: clean(r.name), ...(r.account ? { account: clean(r.account, 60) } : {}) };
  });
  const seen = new Set<string>();
  const examples: Array<Record<string, unknown>> = [];
  for (const e of input.examples) {
    const words = clean(e.name);
    const home = e.homeId ? (homeKey.get(e.homeId) ?? null) : null;
    const id = `${words}|${home}|${e.kind}|${e.category}`;
    if (!words || seen.has(id)) continue;
    seen.add(id);
    examples.push({ words, kind: e.kind, ...(home ? { home } : {}), ...(e.category ? { category: e.category } : {}) });
    if (examples.length >= REVIEW_MAX_EXAMPLES) break;
  }
  return {
    keys,
    payload: {
      rows,
      homes: input.homes.map((h, i) => ({
        key: `H${i + 1}`,
        label: clean(h.label, 40),
        owners: h.owners.map((o) => ({ name: clean(o.name, 80), ...(o.from ? { from: o.from.slice(0, 10) } : {}), ...(o.to ? { to: o.to.slice(0, 10) } : {}) })),
        ...(h.knownNames.length ? { payerNames: [...new Set(h.knownNames.map((n) => clean(n, 80)).filter(Boolean))].slice(0, 10) } : {}),
      })),
      ...(input.fundsOn ? { funds: input.funds.map((f, i) => ({ key: `F${i + 1}`, name: clean(f.name, 60) })) } : {}),
      rates: input.rates.map((r) => ({ from: r.fromMonth, kind: r.stream, title: clean(r.title, 60), amount: dollars(r.amountCents), every: r.frequency, who: clean(r.who, 80) })),
      labelledBefore: examples,
      expenseCategories: [...EXPENSE_CATEGORY_KEYS],
    },
  };
}

// ── The tool ────────────────────────────────────────────────────────────────

export const REVIEW_TOOL_NAME = "suggest_labels";

/**
 * What the assistant may suggest a row is; "unexplained" is the split's leftover, never a suggestion, and a
 * loan line needs a loan, which the assistant is not told of.
 */
export const REVIEW_KINDS = LINE_KINDS.filter((k) => k !== "unexplained" && !LOAN_KINDS.has(k));

export const REVIEW_TOOL = {
  name: REVIEW_TOOL_NAME,
  description: "Record your suggested label for each row you can explain, and anything the board should look at.",
  input_schema: {
    type: "object",
    properties: {
      suggestions: {
        type: "array",
        items: {
          type: "object",
          properties: {
            row: { type: "string", description: "The row's key, e.g. R12." },
            kind: { type: "string", enum: REVIEW_KINDS },
            home: { type: "string", description: "The home's key (H3) for an owner payment, paid ahead or owner refund." },
            category: { type: "string", description: "For an expense: one of expenseCategories." },
            fund: { type: "string", description: "The fund's key (F1), only when the words say which fund." },
            months: { type: "array", items: { type: "string" }, description: "YYYY-MM months an owner payment is for, only when the words or the amount say so." },
            note: { type: "string", description: "For other income or not ours: a few words on what it is." },
            reason: { type: "string", description: "One short sentence the board can check: why this home or kind." },
          },
          required: ["row", "kind", "reason"],
        },
      },
      look_at: {
        type: "array",
        items: {
          type: "object",
          properties: {
            rows: { type: "array", items: { type: "string" } },
            text: { type: "string", description: "One sentence: what looks wrong and why." },
          },
          required: ["text"],
        },
      },
    },
    required: ["suggestions"],
  },
} as const;

export const REVIEW_SYSTEM = [
  "You help a homeowners' association's board label old bank rows. You suggest; a person confirms every label.",
  "For each row in `rows` you can explain, suggest what it is. Skip a row you cannot explain: a wrong guess costs the board more than a gap.",
  "Homes: match the payer in the row's words to a home's owners (by date owned) or its payerNames, allowing nicknames (Bill for William), a spouse who shares the last name, an LLC or trust named for the owner, initials, a unit number in a memo (\"4B jan feb\"), and other spellings. Use `labelledBefore` as how the board labelled the same words before. If two homes fit, do not choose: put it in look_at.",
  "Kinds: an owner's payment is owner_payment; a vendor or utility is expense with one of expenseCategories; a bank charge is bank_fee; interest earned is bank_interest; money moved between the community's own accounts is transfer; money back to an owner is owner_refund; a row that is not the community's is not_ours.",
  "Months: give them only when the words name them or the amount equals whole months of the rate in force. Never split amounts or do sums: the app splits by fund from the rates.",
  "Reasons: one plain sentence a treasurer can check (\"Paid by Bill Smith; William Smith owns Unit 4B\"). Never repeat a number from the row's words.",
  "look_at: things to check, citing rows: a payment twice in one week, a home with a month missing, a round amount matching no rate, a payer who fits two homes.",
  "Record everything with the suggest_labels tool, once.",
].join("\n");

// ── The answer ──────────────────────────────────────────────────────────────

export interface ReviewSuggestion {
  rowId: string;
  kind: LineKind;
  unitId: string | null;
  fundId: string | null;
  category: string | null;
  months: string[] | null;
  note: string | null;
  reason: string;
}

export interface ReviewLookAt {
  rowIds: string[];
  text: string;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const text = (v: unknown, max: number) => (typeof v === "string" ? clean(v, max) : "");

/** The tool's input made safe; unknown keys dropped, one suggestion a row (the first). */
export function reviewFrom(input: unknown, keys: ReviewKeys): { suggestions: ReviewSuggestion[]; lookAt: ReviewLookAt[] } {
  const raw = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const suggestions: ReviewSuggestion[] = [];
  const done = new Set<string>();
  for (const s of Array.isArray(raw.suggestions) ? raw.suggestions : []) {
    if (!s || typeof s !== "object") continue;
    const rowId = keys.rows.get(String((s as any).row ?? "").trim().toUpperCase());
    const kind = (s as any).kind as LineKind;
    if (!rowId || done.has(rowId) || !(REVIEW_KINDS as readonly string[]).includes(kind)) continue;
    const reason = text((s as any).reason, 300);
    if (!reason) continue;
    const category = typeof (s as any).category === "string" ? (s as any).category.trim() : "";
    const months = Array.isArray((s as any).months) ? [...new Set<string>((s as any).months.map(String).filter((m: string) => MONTH.test(m)))].sort() : [];
    done.add(rowId);
    suggestions.push({
      rowId,
      kind,
      unitId: keys.homes.get(String((s as any).home ?? "").trim().toUpperCase()) ?? null,
      fundId: keys.funds.get(String((s as any).fund ?? "").trim().toUpperCase()) ?? null,
      category: kind === "expense" && (EXPENSE_CATEGORY_KEYS as readonly string[]).includes(category) ? category : null,
      months: kind === "owner_payment" && months.length ? months : null,
      note: text((s as any).note, 200) || null,
      reason,
    });
  }
  const lookAt: ReviewLookAt[] = [];
  for (const l of Array.isArray(raw.look_at) ? raw.look_at : []) {
    const words = text((l as any)?.text, 300);
    if (!words) continue;
    const rowIds = Array.isArray((l as any).rows) ? [...new Set<string>((l as any).rows.map((k: unknown) => keys.rows.get(String(k).trim().toUpperCase())).filter(Boolean))] : [];
    lookAt.push({ rowIds, text: words });
    if (lookAt.length >= 50) break;
  }
  return { suggestions, lookAt };
}
