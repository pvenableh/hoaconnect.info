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
  state: "draft" | "imported" | "removed";
  file: string | null;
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
  accounts: PastAccount[];
}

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
}

export interface StatementPreview {
  state: "ready" | "needs_map" | "needs_balances" | "unreadable" | "no_start" | "after_start" | "does_not_add_up";
  format: "csv" | "ofx" | null;
  headers: string[];
  columnMap: ColumnMapDraft | null;
  mapProblem: string | null;
  startDate: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  opening: number | null;
  closing: number | null;
  balancesFromFile: boolean;
  rowCount: number;
  problems: Array<{ line: number; text: string }>;
  afterStart: PreviewRow[];
  create: number;
  alreadyHere: number;
  notInFeed: PreviewRow[];
  notOnStatement: Array<{ id: string; date: string; amount: number; name: string | null }>;
  toWrite: number;
  feedFrom: string | null;
  proof: { addsUp: boolean; gap: number; jump: { text: string } | null } | null;
  warnings: string[];
}
