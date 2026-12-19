/**
 * The opening record as GET /api/org/money/opening answers it (package 4.11,
 * docs/spec-payments-desk.md §21), and the screen's small helpers.
 */
import type { StatementLine } from "#core/shared/money/opening";
import type { PaidAheadHome } from "#core/shared/money/paid-ahead";
import { failureReason } from "#core/shared/failure-reason";

export interface OpeningFundRow { id: string; name: string; kind: string | null; status: string; enteredCents: number; openingNowCents: number }
export interface OpeningAdjustmentRow {
  id: string;
  kind: "fund" | "statement" | "owner";
  status: "proposed" | "posted" | "rejected" | "withdrawn";
  fundId: string | null;
  fund: string | null;
  amountCents: number;
  feesCents: number;
  memberId: string | null;
  household: string | null;
  year: number | null;
  reason: string;
  documentId: string | null;
  documentLabel: string;
  postedAt: string | null;
  dateCreated: string | null;
  requestedBy: string | null;
  mine: boolean;
  phrase: string;
  approval: { id: string; state: string; progress: string; approvedBy: string[] } | null;
}
/** A paid-ahead list (PB.A): one approval for many homes. */
export interface PaidAheadListRow {
  approvalId: string;
  status: "proposed" | "posted" | "rejected" | "withdrawn";
  hold: boolean;
  /** May this viewer switch the hold (PB.9c)? */
  canHold: boolean;
  count: number;
  totalCents: number;
  phrase: string;
  requestedBy: string | null;
  mine: boolean;
  dateCreated: string | null;
  postedAt: string | null;
  documentId: string | null;
  approval: { id: string; state: string; progress: string; approvedBy: string[] };
  lines: Array<{ id: string; unitId: string | null; home: string; household: string | null; cents: number; reason: string; status: string }>;
}
export interface OpeningAnswer {
  state: "none" | "draft" | "open";
  canWrite: boolean;
  quickbooksLeads: boolean;
  today: string;
  startDate: string | null;
  suggestedStart: string;
  note: string | null;
  openedAt: string | null;
  openedBy: string | null;
  statementLines: StatementLine[];
  statementTotalCents: number;
  files: Array<{ id: string; label: string }>;
  funds: OpeningFundRow[];
  underReviewOpenedCents: number;
  underReviewCents: number;
  availableCents: number;
  negativeLine: string | null;
  plan: { refusals: Array<{ reason: string; ids: string[]; words: string }>; inside: { payments: number; expenses: number; transfers: number }; insideWords: string | null; firstOfMonth: boolean } | null;
  adjustedSince: Array<{ id: string; fundId: string | null; fund: string | null; cents: number; postedAt: string | null }>;
  adjustments: OpeningAdjustmentRow[];
  paidAhead: {
    lists: PaidAheadListRow[];
    summary: string | null;
    defaultDocumentId: string | null;
    homes: PaidAheadHome[];
  };
  /** Balances on your first day (5.2): the newest import with balance lines, and the lists sent. */
  balances?: {
    import: { id: string; fileName: string; lines: number; dateCreated: string | null } | null;
    lists: Array<{ approvalId: string; credit: boolean; homes: number; totalCents: number; status: "proposed" | "posted" | "rejected" | "withdrawn"; postedAt: string | null; progress: string | null; mine: boolean }>;
  };
  bankAccounts: Array<{ id: string; name: string; mask: string | null }>;
  households: Array<{ id: string; name: string | null; units: Array<{ id: string; label: string }> }>;
}

export { usd as centsUsd, longDay } from "#core/shared/money/opening";

/** "1,234.50" or "$1,234.50" → cents; null when it is not a number. */
export function toCents(v: string | number | null | undefined): number | null {
  if (v == null || v === "") return null;
  const n = Number(String(v).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

/** Cents → "1234.50" for an input. */
export const toField = (c: number): string => (c / 100).toFixed(2);

export const fileUrl = (orgId: string, id: string) => `/api/org/money/opening/files/${encodeURIComponent(id)}?orgId=${encodeURIComponent(orgId)}`;

/** Upload one statement or document; answers its file id. */
export async function uploadOpeningFile(orgId: string, file: File): Promise<string> {
  const form = new FormData();
  form.append("orgId", orgId);
  form.append("file", file, file.name);
  const r = await $fetch<{ fileId: string }>("/api/org/money/opening/files", { method: "POST", body: form });
  return r.fileId;
}

export const errorText = (e: unknown): string =>
  (failureReason(e, "That didn't work. Try again."));

export const STATUS_TONE: Record<string, "neutral" | "good" | "warn" | "bad" | "info"> = { proposed: "warn", posted: "good", rejected: "bad", withdrawn: "neutral" };
export const STATUS_LABEL: Record<string, string> = { proposed: "Waiting for the board", posted: "Posted", rejected: "Rejected", withdrawn: "Withdrawn" };
