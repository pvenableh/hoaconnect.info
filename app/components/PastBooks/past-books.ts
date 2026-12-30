/**
 * What the Past Years screens read from /api/org/past-books
 * (docs/spec-past-books.md §13). Money is dollars on the wire.
 */
export interface PastImport {
  id: string;
  account: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  rowCount: number;
  opening: number | null;
  closing: number | null;
  state: "draft" | "imported" | "removed";
  file: string | null;
  /** The filed file's name and size (PB.10), for whoever may upload. */
  fileName?: string | null;
  fileSize?: number | null;
}

export interface PastAccount {
  id: string;
  name: string | null;
  mask: string | null;
  linked: boolean;
  statements: boolean;
  imports: PastImport[];
}

export interface PastAccountsAnswer {
  canUpload: boolean;
  startDate: string | null;
  /** YYYY-MM months that take no statement: closed, from another source or shared. */
  closedMonths?: string[];
  /** 1-12: the month the fiscal year begins. */
  fiscalStartMonth?: number;
  accounts: PastAccount[];
}

/** A `Date, Description, Amount` file of one statement or one fiscal year of an account. */
export const rowsCsvUrl = (orgId: string, accountId: string, of: { statement: string } | { year: number }) =>
  `/api/org/past-books/accounts/${encodeURIComponent(accountId)}/rows.csv?${new URLSearchParams({ orgId, ...("statement" in of ? { statement: of.statement } : { year: String(of.year) }) })}`;

export interface PreviewRow {
  line: number;
  date: string;
  amount: number;
  name: string;
}

export interface ColumnMapDraft {
  date: string;
  dateFormat: string;
  description: string;
  amount?: string | null;
  debit?: string | null;
  credit?: string | null;
  balance?: string | null;
  check?: string | null;
  bankType?: string | null;
}

export interface StatementPreview {
  state: "ready" | "needs_reading" | "needs_map" | "needs_balances" | "unreadable" | "no_start" | "after_start" | "year_refused" | "does_not_add_up";
  format: "csv" | "ofx" | "pdf" | null;
  headers: string[];
  columnMap: ColumnMapDraft | null;
  mapProblem: string | null;
  /** The bank whose layout named the columns. */
  bank?: string | null;
  startDate: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  opening: number | null;
  closing: number | null;
  balancesFromFile: boolean;
  rowCount: number;
  problems: Array<{ line: number; text: string }>;
  afterStart: PreviewRow[];
  /** Rows of the file that are not uploaded. */
  leftOut?: { pending: number; earlier: number; later: number };
  /** Rows of an earlier year's last days, and the day history would start on without them. */
  stray?: number;
  earlierFrom?: string | null;
  laterFrom?: string | null;
  years?: Array<{ year: number; reason: string; message: string }>;
  create: number;
  alreadyHere: number;
  notInFeed: PreviewRow[];
  notOnStatement: Array<{ id: string; date: string; amount: number; name: string | null }>;
  toWrite: number;
  feedFrom: string | null;
  proof: { addsUp: boolean; gap: number; jump: { text: string } | null } | null;
  /** A PDF that does not add up: the rows where its running balance jumps (`line`: place in the statement sent, 1-based). */
  doubt?: Array<{ line: number; date: string; amount: number }>;
  /** When no row can be named: the days whose printed ending balance the rows do not explain. */
  doubtDays?: Array<{ after: string | null; date: string; amount: number }>;
  warnings: string[];
}

/** What read-pdf answers: the statement as the assistant read it (stripped), and the last four digits it prints. */
export interface PdfReadAnswer {
  pdf: import("#core/shared/bank/statement-pdf").PdfStatement;
  last4: string | null;
  credits: number;
}
