/**
 * Books rule 23: the worksheet stays out of the books (docs/spec-past-books.md
 * §9, package PB.7; the spec calls it "rule 21", a number the pay links took
 * first). Pure. "Not used" (0 checked) for a community with no Past Years.
 *
 *   (a) a row's lines add up to the row
 *   (b) every imported statement adds up
 *   (c) no money row points at an uploaded row: no payment recorded from it
 *       (`bank_row:<row>:<n>`) nor any allocation of that payment, no charge
 *       made from it, and the row matched to nothing; and no row before the
 *       start is matched to a deposit dated on or after it
 *   (d) each posted adjustment asked from a past year has a snapshot whose
 *       amount equals it
 *   (e) no uploaded row is dated on or after the start
 */
import { cents } from "./charge-corrections";
import { adjustmentOf } from "./opening";

type Ref = string | { id?: unknown } | null | undefined;
const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;
const day = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null);

export interface PastBooksRows {
  years: Array<{ id: string; year?: unknown }>;
  /** Uploaded rows, and rows matched to a deposit. */
  rows: Array<{ id: string; date?: string | null; amount?: unknown; source?: string | null; match_kind?: string | null; deposit?: Ref; transfer?: Ref; expense?: Ref; payout?: Ref; removed_at?: string | null }>;
  /** Every line, with its row's amount nested. */
  lines: Array<{ id: string; amount?: unknown; row?: Ref | { id?: unknown; amount?: unknown } }>;
  imports: Array<{ id: string; state?: string | null; adds_up?: boolean | null; gap?: unknown; period_start?: string | null; period_end?: string | null }>;
}

export interface PastBooksRuleInput {
  pastBooks?: PastBooksRows | null;
  startDate: string | null;
  transactions: ReadonlyArray<{ id: string; dedupe_key?: string | null; deposit?: Ref }>;
  allocations: ReadonlyArray<{ id: string; transaction?: Ref }>;
  charges: ReadonlyArray<{ id: string; title?: string | null; source_id?: unknown }>;
  deposits: ReadonlyArray<{ id: string; deposit_date?: string | null }>;
  adjustments: ReadonlyArray<Record<string, unknown>>;
}

type Collection = "bank_transactions" | "bank_row_lines" | "bank_statement_imports" | "payment_transactions" | "payment_allocations" | "payment_requests" | "opening_adjustments";
export interface PastBooksFailure {
  message: string;
  rows: Array<{ collection: Collection; id: string }>;
}

const usd = (c: number): string => `${c < 0 ? "−" : ""}$${(Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The row a `bank_row:<row>:<n>` key names. */
const rowOfKey = (key: unknown): string | null => /^bank_row:([^:]+)(?::\d+)?$/.exec(String(key ?? ""))?.[1] ?? null;

export function pastBooksRule(input: PastBooksRuleInput): { checked: number; failures: PastBooksFailure[] } {
  const p = input.pastBooks;
  if (!p || !p.years.length) return { checked: 0, failures: [] };
  const failures: PastBooksFailure[] = [];
  const start = day(input.startDate);
  const bankRow = (id: string) => ({ collection: "bank_transactions" as const, id });
  const rows = p.rows.filter((r) => !r.removed_at);
  const uploaded = new Map(rows.filter((r) => r.source === "upload").map((r) => [String(r.id), r]));
  let checked = 0;

  // (a) Lines add up to their row.
  const byRow = new Map<string, { cents: number; rowCents: number | null; lines: string[] }>();
  for (const l of p.lines) {
    const rowId = idOf(l.row);
    if (!rowId) continue;
    const nested = l.row && typeof l.row === "object" && "amount" in l.row ? cents((l.row as { amount?: unknown }).amount) : null;
    const had = byRow.get(rowId) ?? { cents: 0, rowCents: nested, lines: [] };
    had.cents += cents(l.amount);
    had.lines.push(String(l.id));
    byRow.set(rowId, had);
  }
  for (const [rowId, r] of byRow) {
    checked++;
    if (r.rowCents != null && r.cents !== r.rowCents) {
      failures.push({ message: `A bank row of ${usd(r.rowCents)} has lines adding up to ${usd(r.cents)}`, rows: [bankRow(rowId), ...r.lines.map((id) => ({ collection: "bank_row_lines" as const, id }))] });
    }
  }

  // (b) Every imported statement adds up.
  for (const i of p.imports) {
    if (i.state !== "imported") continue;
    checked++;
    if (i.adds_up !== true) {
      failures.push({
        message: `The statement for ${day(i.period_start) ?? "?"} to ${day(i.period_end) ?? "?"} was imported but does not add up (out by ${usd(cents(i.gap))})`,
        rows: [{ collection: "bank_statement_imports", id: String(i.id) }],
      });
    }
  }

  // (c) Nothing in the books points at an uploaded row.
  const allocsOf = (txId: string) => input.allocations.filter((a) => idOf(a.transaction) === txId).map((a) => ({ collection: "payment_allocations" as const, id: String(a.id) }));
  for (const t of input.transactions) {
    const rowId = rowOfKey(t.dedupe_key);
    if (!rowId || !uploaded.has(rowId)) continue;
    failures.push({ message: "A payment was recorded from an uploaded statement row", rows: [bankRow(rowId), { collection: "payment_transactions", id: String(t.id) }, ...allocsOf(String(t.id))] });
  }
  for (const c of input.charges) {
    const rowId = idOf(c.source_id);
    if (rowId && uploaded.has(rowId)) failures.push({ message: `${c.title || "A charge"} was made from an uploaded statement row`, rows: [bankRow(rowId), { collection: "payment_requests", id: String(c.id) }] });
  }
  for (const r of uploaded.values()) {
    checked++;
    const matched = (r.match_kind && r.match_kind !== "none" && r.match_kind !== "ignored") || [r.deposit, r.transfer, r.expense, r.payout].some((x) => idOf(x));
    if (matched) failures.push({ message: `An uploaded statement row (${day(r.date)}, ${usd(cents(r.amount))}) is matched in the feed`, rows: [bankRow(String(r.id))] });
    // (e) Uploaded rows are always before the start.
    if (start && day(r.date) && day(r.date)! >= start) {
      failures.push({ message: `An uploaded statement row is dated ${day(r.date)}, on or after the start date ${start}`, rows: [bankRow(String(r.id))] });
    }
  }
  if (start) {
    const depositDay = new Map(input.deposits.map((d) => [String(d.id), day(d.deposit_date)]));
    for (const r of rows) {
      if (r.source === "upload" || !day(r.date) || day(r.date)! >= start) continue;
      const dep = idOf(r.deposit);
      const on = dep ? depositDay.get(dep) : null;
      if (!dep || !on || on < start) continue;
      const txs = input.transactions.filter((t) => idOf(t.deposit) === dep);
      failures.push({
        message: `A bank row from ${day(r.date)}, before the start, is matched to a deposit of ${on}`,
        rows: [bankRow(String(r.id)), ...txs.flatMap((t) => [{ collection: "payment_transactions" as const, id: String(t.id) }, ...allocsOf(String(t.id))])],
      });
    }
  }

  // (d) A posted adjustment from a past year carries its figures, of the same amount.
  for (const raw of input.adjustments) {
    if (!idOf(raw.past_year)) continue;
    const a = adjustmentOf(raw);
    if (a.status !== "posted") continue;
    checked++;
    const amount = a.amountCents + (a.kind === "owner" ? a.feesCents : 0);
    const snap = raw.worksheet_snapshot && typeof raw.worksheet_snapshot === "object" ? (raw.worksheet_snapshot as { amountCents?: unknown }) : null;
    const said = snap && Number.isInteger(Number(snap.amountCents)) ? Number(snap.amountCents) : null;
    if (said !== amount) {
      failures.push({
        message: said == null ? `An adjustment of ${usd(amount)} from Past Years has no figures` : `An adjustment of ${usd(amount)} from Past Years says ${usd(said)} in its figures`,
        rows: [{ collection: "opening_adjustments", id: a.id }],
      });
    }
  }
  return { checked, failures };
}
