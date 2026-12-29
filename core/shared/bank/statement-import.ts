/**
 * Reading an uploaded bank statement (docs/spec-past-books.md §2). Pure.
 *
 *   - `readCsvStatement`: a CSV export with a column map (date and its
 *     format, description, one signed amount or debit and credit, an optional
 *     running balance). Quoted cells, commas and quotes inside quotes, `$`,
 *     thousands commas, `(12.00)` negatives. A trailing total line (no date)
 *     is left out, never read as a row.
 *   - `readOfxStatement`: OFX/QFX, SGML 1.x or XML 2.x. `STMTTRN` rows,
 *     `LEDGERBAL` as the closing balance, opening = closing − Σ rows. The
 *     account number is never kept: only its last four, to compare with the
 *     account's mask.
 *   - PDF (PB.8): `statement-pdf.ts` reads the assistant's reply into the
 *     same shape, so the same proof decides.
 *   - `proveImport`: rule 3, the add-up proof. Opening + every row stored on
 *     the account in the period + the rows this import writes = closing.
 *   - `balanceJump`: where a running balance stops following the rows.
 *   - `dedupeImport` (§2.3): per account, by (date, cents) and position among
 *     rows of that key; on a linked account the feed wins from its horizon.
 *
 * Money is cents, money in positive (the feed's sign). Dates are YYYY-MM-DD.
 */

export type DateFormat = "MM/DD/YYYY" | "YYYY-MM-DD" | "M/D/YY";
export const DATE_FORMATS: readonly DateFormat[] = ["MM/DD/YYYY", "YYYY-MM-DD", "M/D/YY"];

/** Which column is which, by header name (as the file's header row spells it). */
export interface ColumnMap {
  date: string;
  dateFormat: DateFormat;
  description: string;
  /** One signed column (money in positive)… */
  amount?: string | null;
  /** …or a debit (money out) and a credit (money in) column. */
  debit?: string | null;
  credit?: string | null;
  balance?: string | null;
  /** The check or deposit slip number, and the bank's own type for the row: kept on the row's note. */
  check?: string | null;
  bankType?: string | null;
}

/** One statement row. `n` is its 1-based line in the file after the header (OFX: its place among the rows). */
export interface StatementRow {
  n: number;
  date: string;
  cents: number;
  name: string;
  /** The statement's balance after this row, when the file has one. */
  balanceCents: number | null;
  /** OFX only. */
  fitid?: string | null;
  /** The check or slip number, and the bank's own type, as the file has them. */
  check?: string | null;
  bankType?: string | null;
}

export type StatementProblem = { line: number; reason: "bad_date" | "bad_amount" | "no_amount" | "bad_balance" | "missing_fitid"; text: string };

export interface ReadStatement {
  format: "csv" | "ofx" | "pdf";
  /** Rows in date order (oldest first; a file in newest-first order is turned round). */
  rows: StatementRow[];
  /** Rows that could not be read. A statement with any is refused. */
  problems: StatementProblem[];
  /** Lines left out as not rows (a total, a blank). */
  skipped: number[];
  openingCents: number | null;
  closingCents: number | null;
  periodStart: string | null;
  periodEnd: string | null;
  /** OFX: the last four of BANKACCTID. */
  accountLast4: string | null;
  /** CSV: rows the bank has not finished (a blank balance at the newest end). Not in `rows`. */
  pending?: StatementRow[];
}

/** The longest description kept: `bank_transactions.name` holds 200, and a longer one refuses the whole request. */
export const NAME_MAX = 200;

// ── Small readers ───────────────────────────────────────────────────────────

/** CSV text into rows of cells: quotes, doubled quotes, commas and line breaks inside quotes, CRLF. */
export function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      out.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    out.push(row);
  }
  return out;
}

/** The header row's names, for the column map. */
export function csvHeaders(text: string): string[] {
  const first = parseCsv(text).find((r) => r.some((c) => c.trim()));
  return (first ?? []).map((c) => c.trim());
}

/** "$1,234.56", "-12", "(12.00)", "12.00-", "1 234,00" is not accepted. Null for an empty cell; NaN for a cell that is not money. */
export function parseMoney(raw: string | null | undefined): number | null {
  let s = String(raw ?? "").trim();
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  if (s.endsWith("-")) {
    negative = !negative;
    s = s.slice(0, -1).trim();
  }
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1).trim();
  } else if (s.startsWith("+")) s = s.slice(1).trim();
  s = s.replace(/^\$/, "").replace(/^-/, () => {
    negative = !negative;
    return "";
  });
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$|^\.\d{1,2}$/.test(s)) return Number.NaN;
  const [whole = "0", frac = ""] = s.replace(/,/g, "").split(".");
  const c = Number(whole || "0") * 100 + Number((frac + "00").slice(0, 2));
  return negative ? -c : c;
}

const pad = (n: number) => String(n).padStart(2, "0");
const validDay = (y: number, m: number, d: number): string | null => {
  if (!(y >= 1900 && y <= 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
};

/** A statement date in `fmt` as YYYY-MM-DD; null when it is not one. Two-digit years are 20YY (19YY above 69). */
export function parseStatementDate(raw: string | null | undefined, fmt: DateFormat): string | null {
  const s = String(raw ?? "").trim();
  if (fmt === "YYYY-MM-DD") {
    const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s);
    return m ? validDay(Number(m[1]), Number(m[2]), Number(m[3])) : null;
  }
  const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/.exec(s);
  if (!m) return null;
  let y = Number(m[3]);
  if (m[3]!.length === 2) y += y > 69 ? 1900 : 2000;
  if (fmt === "MM/DD/YYYY" && m[3]!.length !== 4) return null;
  return validDay(y, Number(m[1]), Number(m[2]));
}

const cleanName = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, NAME_MAX);

/** Rows oldest first. A file in newest-first order is turned round, so a running balance still follows. */
export function inDateOrder(rows: StatementRow[]): StatementRow[] {
  if (rows.length > 1 && rows[0]!.date > rows[rows.length - 1]!.date) rows = rows.slice().reverse();
  // Stable within a day: file order (after turning round) is the bank's order.
  return rows.map((r, i) => ({ r, i })).sort((a, b) => (a.r.date < b.r.date ? -1 : a.r.date > b.r.date ? 1 : a.i - b.i)).map((x) => x.r);
}

// ── CSV ─────────────────────────────────────────────────────────────────────

/** What is wrong with a column map for these headers; null when it fits. */
export function columnMapProblem(map: Partial<ColumnMap> | null | undefined, headers: readonly string[]): string | null {
  if (!map || typeof map !== "object") return "Choose which column is which.";
  const has = (c: unknown) => typeof c === "string" && headers.includes(c);
  if (!has(map.date)) return "Choose the date column.";
  if (!DATE_FORMATS.includes(map.dateFormat as DateFormat)) return "Choose how the dates are written.";
  if (!has(map.description)) return "Choose the description column.";
  const signed = map.amount != null && map.amount !== "";
  const split = (map.debit != null && map.debit !== "") || (map.credit != null && map.credit !== "");
  if (signed === split) return "Choose one amount column, or a debit and a credit column.";
  if (signed && !has(map.amount)) return "Choose the amount column.";
  if (split && !(has(map.debit) && has(map.credit))) return "Choose both the debit and the credit column.";
  if (map.balance != null && map.balance !== "" && !has(map.balance)) return "Choose the balance column, or none.";
  return null;
}

/** `map` without a check or bank type column that this file does not have. They are optional, so one is never a problem. */
export function withKnownColumns(map: ColumnMap, headers: readonly string[]): ColumnMap {
  const out = { ...map };
  if (!out.check || !headers.includes(out.check)) delete out.check;
  if (!out.bankType || !headers.includes(out.bankType)) delete out.bankType;
  return out;
}

export function readCsvStatement(text: string, map: ColumnMap): ReadStatement {
  const lines = parseCsv(text);
  const headerAt = lines.findIndex((r) => r.some((c) => c.trim()));
  const headers = (lines[headerAt] ?? []).map((c) => c.trim());
  const col = (name: string | null | undefined) => (name ? headers.indexOf(name) : -1);
  const at = { date: col(map.date), name: col(map.description), amount: col(map.amount), debit: col(map.debit), credit: col(map.credit), balance: col(map.balance), check: col(map.check), bankType: col(map.bankType) };

  const rows: StatementRow[] = [];
  const problems: StatementProblem[] = [];
  const skipped: number[] = [];
  const data = lines.slice(headerAt + 1);
  // The last line with any text: a total there is left out, not refused.
  let lastFilled = -1;
  data.forEach((cells, i) => {
    if (cells.some((c) => c.trim())) lastFilled = i;
  });

  data.forEach((cells, i) => {
    const n = i + 1;
    const cell = (k: number) => (k >= 0 ? (cells[k] ?? "") : "");
    if (!cells.some((c) => c.trim())) return void skipped.push(n);
    const date = parseStatementDate(cell(at.date), map.dateFormat);
    if (!date) {
      if (i === lastFilled) return void skipped.push(n);
      return void problems.push({ line: n, reason: "bad_date", text: cell(at.date).trim() });
    }
    let amount: number | null;
    if (at.amount >= 0) amount = parseMoney(cell(at.amount));
    else {
      const debit = parseMoney(cell(at.debit));
      const credit = parseMoney(cell(at.credit));
      if (Number.isNaN(debit) || Number.isNaN(credit)) amount = Number.NaN;
      else if (debit == null && credit == null) amount = null;
      else amount = (credit == null ? 0 : Math.abs(credit)) - (debit == null ? 0 : Math.abs(debit));
    }
    if (amount == null) return void problems.push({ line: n, reason: "no_amount", text: "" });
    if (Number.isNaN(amount)) return void problems.push({ line: n, reason: "bad_amount", text: (at.amount >= 0 ? cell(at.amount) : `${cell(at.debit)} ${cell(at.credit)}`).trim() });
    let balanceCents: number | null = null;
    if (at.balance >= 0) {
      const b = parseMoney(cell(at.balance));
      if (b != null && Number.isNaN(b)) return void problems.push({ line: n, reason: "bad_balance", text: cell(at.balance).trim() });
      balanceCents = b;
    }
    const extra = { check: cell(at.check).trim(), bankType: cell(at.bankType).trim() };
    rows.push({ n, date, cents: amount, name: cleanName(cell(at.name)), balanceCents, ...(extra.check ? { check: extra.check } : {}), ...(extra.bankType ? { bankType: extra.bankType } : {}) });
  });

  // The bank's newest rows may still be pending: no balance yet. Taken out before
  // the closing balance is read, which is the newest finished row's.
  const pending = at.balance >= 0 ? pendingRows(rows) : [];
  const ordered = inDateOrder(pending.length ? rows.filter((r) => !pending.includes(r)) : rows);
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  return {
    format: "csv",
    rows: ordered,
    problems,
    skipped,
    openingCents: first && first.balanceCents != null ? first.balanceCents - first.cents : null,
    closingCents: last && last.balanceCents != null ? last.balanceCents : null,
    periodStart: first?.date ?? null,
    periodEnd: last?.date ?? null,
    accountLast4: null,
    ...(pending.length ? { pending } : {}),
  };
}

/**
 * In file order, the unbroken run of blank balances at the newest end, when some
 * other row has a balance. The newest end is the top when the first row is dated
 * after the last, the bottom when before, and whichever end has the blanks when
 * the two are dated alike.
 */
function pendingRows(rows: readonly StatementRow[]): StatementRow[] {
  if (!rows.some((r) => r.balanceCents != null)) return [];
  const first = rows[0]!;
  const last = rows[rows.length - 1]!;
  const atTop = first.date > last.date || (first.date === last.date && first.balanceCents == null);
  const newestFirst = atTop ? rows : rows.slice().reverse();
  return newestFirst.slice(0, newestFirst.findIndex((r) => r.balanceCents != null));
}

// ── Rows left out ───────────────────────────────────────────────────────────

export interface LeftOut {
  /** Still pending at the bank. */
  pending: StatementRow[];
  /** Stray days of an earlier year. */
  earlier: StatementRow[];
  /** On or after the books' start. */
  later: StatementRow[];
}

const dayBefore = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * A statement without the rows dated before `from` and on or after `before`,
 * its balances moved by their sums so what is left still proves. A row keeps
 * its `n`, so its stored id does not change.
 */
export function trimStatement(s: ReadStatement, cut: { from?: string | null; before?: string | null }): { statement: ReadStatement; leftOut: LeftOut } {
  const { from, before } = cut;
  const earlier = from ? s.rows.filter((r) => r.date < from) : [];
  const later = before ? s.rows.filter((r) => r.date >= before && !(from && r.date < from)) : [];
  const sum = (rows: readonly StatementRow[]) => rows.reduce((t, r) => t + r.cents, 0);
  const statement: ReadStatement = {
    ...s,
    rows: earlier.length || later.length ? s.rows.filter((r) => !earlier.includes(r) && !later.includes(r)) : s.rows,
    openingCents: s.openingCents == null ? null : s.openingCents + sum(earlier),
    closingCents: s.closingCents == null ? null : s.closingCents - sum(later),
    periodStart: earlier.length ? from! : s.periodStart,
    periodEnd: later.length ? dayBefore(before!) : s.periodEnd,
  };
  return { statement, leftOut: { pending: s.pending ?? [], earlier, later } };
}

// ── OFX / QFX ───────────────────────────────────────────────────────────────

export const looksLikeOfx = (text: string): boolean => /OFXHEADER|<OFX>/i.test(text.slice(0, 4000));

/** A leaf element's value: `<TAG>value` (SGML, no closing tag) or `<TAG>value</TAG>` (XML). */
function ofxValue(block: string, tag: string): string | null {
  const m = new RegExp(`<${tag}>([^<\\r\\n]*)`, "i").exec(block);
  if (!m) return null;
  const v = m[1]!.trim();
  return v ? decodeEntities(v) : null;
}

const decodeEntities = (s: string) =>
  s.replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&apos;|&#39;/gi, "'").replace(/&nbsp;/gi, " ");

/** An OFX date (YYYYMMDD[HHMMSS[.XXX][[-5:EST]]]) as YYYY-MM-DD: the bank's own day, no zone shift. */
export function ofxDate(raw: string | null | undefined): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(String(raw ?? "").trim());
  return m ? validDay(Number(m[1]), Number(m[2]), Number(m[3])) : null;
}

export function readOfxStatement(text: string): ReadStatement {
  const rows: StatementRow[] = [];
  const problems: StatementProblem[] = [];
  const blocks = text.split(/<STMTTRN>/i).slice(1).map((b) => b.split(/<\/STMTTRN>|<\/BANKTRANLIST>/i)[0]!);
  blocks.forEach((block, i) => {
    const n = i + 1;
    const date = ofxDate(ofxValue(block, "DTPOSTED"));
    if (!date) return void problems.push({ line: n, reason: "bad_date", text: ofxValue(block, "DTPOSTED") ?? "" });
    const amount = parseMoney(ofxValue(block, "TRNAMT"));
    if (amount == null || Number.isNaN(amount)) return void problems.push({ line: n, reason: "bad_amount", text: ofxValue(block, "TRNAMT") ?? "" });
    const fitid = ofxValue(block, "FITID");
    if (!fitid) return void problems.push({ line: n, reason: "missing_fitid", text: "" });
    const name = ofxValue(block, "NAME") ?? ofxValue(block, "PAYEE") ?? "";
    const memo = ofxValue(block, "MEMO") ?? "";
    const check = ofxValue(block, "CHECKNUM");
    const bankType = ofxValue(block, "TRNTYPE");
    rows.push({ n, date, cents: amount, name: cleanName(name && memo && !name.includes(memo) ? `${name} ${memo}` : name || memo), balanceCents: null, fitid, ...(check ? { check } : {}), ...(bankType ? { bankType } : {}) });
  });
  const ledger = text.split(/<LEDGERBAL>/i)[1] ?? "";
  const closing = ledger ? parseMoney(ofxValue(ledger, "BALAMT")) : null;
  const closingCents = closing == null || Number.isNaN(closing) ? null : closing;
  const ordered = inDateOrder(rows);
  const sum = ordered.reduce((s, r) => s + r.cents, 0);
  const list = text.split(/<BANKTRANLIST>/i)[1] ?? "";
  const acct = ofxValue(text, "ACCTID");
  return {
    format: "ofx",
    rows: ordered,
    problems,
    skipped: [],
    openingCents: closingCents == null ? null : closingCents - sum,
    closingCents,
    periodStart: ofxDate(ofxValue(list, "DTSTART")) ?? ordered[0]?.date ?? null,
    periodEnd: ofxDate(ofxValue(list, "DTEND")) ?? ordered[ordered.length - 1]?.date ?? null,
    accountLast4: acct ? acct.replace(/\D/g, "").slice(-4) || null : null,
  };
}

// ── The proof (rule 3) ──────────────────────────────────────────────────────

export interface Proof {
  addsUp: boolean;
  /** closing − (opening + the rows): what the rows are short by. 0 when it adds up. */
  gapCents: number;
}

/**
 * Opening + Σ rows on the account in the period (stored rows, any source, not
 * removed or pending, plus the rows this import writes) = closing.
 */
export function proveImport(input: { openingCents: number; closingCents: number; rowCents: readonly number[] }): Proof {
  const sum = input.rowCents.reduce((s, c) => s + c, 0);
  const gapCents = input.closingCents - (input.openingCents + sum);
  return { addsUp: gapCents === 0, gapCents };
}

export interface BalanceJump {
  /** The last row the balance agreed with (its date); null when the very first row is out. */
  after: string | null;
  /** The row where it stopped agreeing. */
  line: number;
  date: string;
  /** How far the balance moved past what the rows explain. */
  jumpCents: number;
}

/** The first row whose running balance is not the one before plus its amount. Null when it follows, or the file has no balance. */
export function balanceJump(rows: readonly StatementRow[], openingCents?: number | null): BalanceJump | null {
  let prev: { balance: number; date: string | null } | null = openingCents == null ? null : { balance: openingCents, date: null };
  for (const r of rows) {
    if (r.balanceCents == null) return null;
    if (prev) {
      const expected = prev.balance + r.cents;
      if (r.balanceCents !== expected) return { after: prev.date, line: r.n, date: r.date, jumpCents: r.balanceCents - expected };
    }
    prev = { balance: r.balanceCents, date: r.date };
  }
  return null;
}

// ── Dedupe (§2.3) ───────────────────────────────────────────────────────────

/** A row already stored on the account: any source, not removed, not pending. */
export interface StoredRow {
  id: string;
  date: string;
  cents: number;
  source: "plaid" | "upload" | string | null;
  externalId?: string | null;
  dateCreated?: string | null;
}

/** An incoming row, with the id it would be stored under. */
export type IncomingRow = StatementRow & { externalId?: string | null };

export interface Dedupe<T extends IncomingRow = IncomingRow> {
  /** New rows, written. */
  create: T[];
  /** Rows already stored (by FITID, or the same key at the same position). */
  alreadyHere: T[];
  /** On a linked account, dated on or after the feed's horizon and not in the feed: written only when ticked. */
  notInFeed: T[];
  /** Feed rows in the statement's period the statement does not hold. */
  notOnStatement: StoredRow[];
}

const keyOf = (date: string, c: number) => `${String(date).slice(0, 10)}|${c}`;

/**
 * Per account. Key = (date, cents). Within the file, rows of one key are
 * numbered in file order; stored rows of that key by `date_created`, then
 * `id`. An incoming row whose key and number exist is already here. An OFX
 * row whose external id is stored is already here first. No near matching.
 *
 * `horizon`: the date of the oldest Plaid row on a linked account (null on an
 * unlinked one). Rows dated on or after it are never new by default.
 */
export function dedupeImport<T extends IncomingRow>(
  incoming: readonly T[],
  stored: readonly StoredRow[],
  opts: { horizon: string | null; periodStart?: string | null; periodEnd?: string | null },
): Dedupe<T> {
  const consumed = new Set<string>();
  const byExternal = new Map(stored.filter((s) => s.externalId).map((s) => [s.externalId!, s]));
  const here = new Set<T>();
  for (const r of incoming) {
    const s = r.externalId ? byExternal.get(r.externalId) : undefined;
    if (s && !consumed.has(s.id)) {
      consumed.add(s.id);
      here.add(r);
    }
  }
  const storedByKey = new Map<string, StoredRow[]>();
  const order = stored.slice().sort((a, b) => String(a.dateCreated ?? "").localeCompare(String(b.dateCreated ?? "")) || a.id.localeCompare(b.id));
  for (const s of order) {
    if (consumed.has(s.id)) continue;
    const k = keyOf(s.date, s.cents);
    storedByKey.set(k, [...(storedByKey.get(k) ?? []), s]);
  }
  const seen = new Map<string, number>();
  // File order (n), not date order, numbers rows of one key.
  for (const r of incoming.slice().sort((a, b) => a.n - b.n)) {
    if (here.has(r)) continue;
    const k = keyOf(r.date, r.cents);
    const k1 = (seen.get(k) ?? 0) + 1;
    seen.set(k, k1);
    const s = storedByKey.get(k)?.[k1 - 1];
    if (s) {
      consumed.add(s.id);
      here.add(r);
    }
  }
  const out: Dedupe<T> = { create: [], alreadyHere: [], notInFeed: [], notOnStatement: [] };
  for (const r of incoming) {
    if (here.has(r)) out.alreadyHere.push(r);
    else if (opts.horizon && r.date >= opts.horizon) out.notInFeed.push(r);
    else out.create.push(r);
  }
  if (opts.horizon) {
    const from = opts.periodStart ?? null;
    const to = opts.periodEnd ?? null;
    out.notOnStatement = order.filter(
      (s) => !consumed.has(s.id) && s.source !== "upload" && s.date >= opts.horizon! && (!from || s.date >= from) && (!to || s.date <= to),
    );
  }
  return out;
}

/** The oldest Plaid row's date on a linked account; null when unlinked or the feed holds nothing. */
export function feedHorizon(stored: readonly StoredRow[], linked: boolean): string | null {
  if (!linked) return null;
  let min: string | null = null;
  for (const s of stored) if (s.source !== "upload" && (min == null || s.date < min)) min = s.date;
  return min;
}

/** The external id an uploaded row is stored under (§2.1): OFX by FITID, CSV and PDF by import and line. */
export function uploadExternalId(input: { format: "csv" | "ofx" | "pdf"; accountId: string; importId: string; n: number; fitid?: string | null }): string {
  return input.format === "ofx" && input.fitid ? `ofx:${input.accountId}:${input.fitid}` : `upload:${input.importId}:${input.n}`;
}

/** "$412.00" from cents, sign dropped. */
export const dollarsText = (c: number): string =>
  `$${(Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Mar 14" from YYYY-MM-DD. */
export const shortDay = (d: string): string => `${MONTHS[Number(d.slice(5, 7)) - 1] ?? ""} ${Number(d.slice(8, 10))}`;

/** "The balance jumps by $412.00 after Mar 14: a row may be missing." */
export function jumpText(j: BalanceJump): string {
  return `The balance jumps by ${dollarsText(j.jumpCents)} ${j.after ? `after ${shortDay(j.after)}` : `on ${shortDay(j.date)}`}: a row may be missing.`;
}

// ── Filing and linking (§2.2, §2.6) ─────────────────────────────────────────

const LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "Operating checking ••6789 · March 2026"; a longer period as "Jan – Dec 2025". */
export function statementTitle(name: string | null | undefined, mask: string | null | undefined, start: string, end: string): string {
  const account = `${name?.trim() || "Account"}${mask ? ` ••${mask}` : ""}`;
  const m = (d: string) => Number(d.slice(5, 7)) - 1;
  const [y1, y2] = [start.slice(0, 4), end.slice(0, 4)];
  const period =
    y1 === y2 && m(start) === m(end)
      ? `${LONG_MONTHS[m(end)]} ${y2}`
      : y1 === y2
        ? `${MONTHS[m(start)]} – ${MONTHS[m(end)]} ${y2}`
        : `${MONTHS[m(start)]} ${y1} – ${MONTHS[m(end)]} ${y2}`;
  return `${account} · ${period}`;
}

/**
 * The uploaded rows of an account that its linked account's feed already holds
 * (§2.2, by §2.3's rule): same (date, cents), numbered by `date_created` then
 * `id` on both sides. No near matching.
 */
export function pairTwins(uploaded: readonly StoredRow[], linked: readonly StoredRow[]): Array<{ uploadedId: string; linkedId: string }> {
  const inOrder = (rows: readonly StoredRow[]) =>
    rows.slice().sort((a, b) => String(a.dateCreated ?? "").localeCompare(String(b.dateCreated ?? "")) || a.id.localeCompare(b.id));
  const byKey = new Map<string, StoredRow[]>();
  for (const s of inOrder(linked)) byKey.set(keyOf(s.date, s.cents), [...(byKey.get(keyOf(s.date, s.cents)) ?? []), s]);
  const pairs: Array<{ uploadedId: string; linkedId: string }> = [];
  for (const u of inOrder(uploaded)) {
    const twin = byKey.get(keyOf(u.date, u.cents))?.shift();
    if (twin) pairs.push({ uploadedId: u.id, linkedId: twin.id });
  }
  return pairs;
}
