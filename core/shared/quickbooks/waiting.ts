/**
 * Outbox rows and holds as the sentences Setup › QuickBooks shows
 * (docs/spec-quickbooks-push.md §3.5, §8). Pure.
 */
import { DECISIONS_FOR, type HoldDecision } from "./holds";
import { HOLD_WORDS, waitWords, type AccountRole, type HoldReason, type WayOut } from "./push-words";

export interface OutboxRow {
  id: string;
  kind: string;
  dedupe_key: string;
  status: string;
  reason?: string | null;
  label?: string | null;
  amount?: number | string | null;
  day?: string | null;
  next_try?: string | null;
}

export interface WaitingItem {
  id: string;
  status: string;
  label: string;
  amount: number | null;
  day: string | null;
  words: string;
  wayOut: WayOut[];
  nextTry: string | null;
}

/** A wait row does not store its role: the kind says which one it was. */
const ROLE_OF: Record<string, AccountRole> = { invoice: "item", money_back: "receivable", credit: "credit_item", fee: "fee", fund_transfer: "bank", payment: "clearing", payout: "clearing" };

export function waitingItem(r: OutboxRow): WaitingItem {
  const [code = "", detail = ""] = String(r.reason ?? "").split(":");
  const isWait = r.dedupe_key.startsWith("wait:");
  const subject = isWait ? (r.label ?? null) : code === "closed_period" ? (r.day ?? null) : code === "refused" && detail ? `QuickBooks error ${detail}.` : null;
  const role = code === "account_missing" && subject && (r.kind === "payment" || r.kind === "payout" || r.kind === "money_back") ? "bank" : (ROLE_OF[r.kind] ?? "clearing");
  const w = waitWords({ reason: code, subject, role });
  // "Write as a credit" is not built (spec §3.5): reopening the month is the way out.
  const wayOut = w.wayOut.filter((x) => x !== "write_as_credit");
  if (code === "closed_period") wayOut.push("try_again");
  return {
    id: r.id,
    status: r.status,
    label: isWait ? "" : (r.label ?? ""),
    amount: r.amount == null ? null : Number(r.amount),
    day: r.day ?? null,
    words: code ? w.words : "Waiting to be written to QuickBooks.",
    wayOut,
    nextTry: r.next_try ?? null,
  };
}

const RANK: Record<string, number> = { needs_person: 0, unknown: 1, sending: 2, waiting: 3, sent: 4, not_needed: 5 };

export function outboxView(rows: readonly OutboxRow[], limit = 100): { counts: Record<string, number>; rows: WaitingItem[] } {
  const counts: Record<string, number> = {};
  for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
  const shown = rows
    .filter((r) => r.status !== "sent" && r.status !== "not_needed")
    .sort((a, b) => (RANK[a.status] ?? 9) - (RANK[b.status] ?? 9) || String(a.day ?? "").localeCompare(String(b.day ?? "")))
    .slice(0, limit);
  return { counts, rows: shown.map(waitingItem) };
}

export interface HoldView {
  id: string;
  reason: HoldReason;
  words: string;
  label: string;
  amount: number | null;
  day: string | null;
  decisions: HoldDecision[];
  /** Ours, to show beside theirs. */
  ours: { amount: number; day: string | null; method: string | null } | null;
}

export function holdView(h: Record<string, any>): HoldView {
  const reason = h.reason as HoldReason;
  const t = h.transaction && typeof h.transaction === "object" ? h.transaction : null;
  return {
    id: String(h.id),
    reason,
    words: HOLD_WORDS[reason] ?? "Something in QuickBooks needs a look.",
    label: String(h.label ?? ""),
    amount: h.amount == null ? null : Number(h.amount),
    day: h.day ?? null,
    // A changed payment is never written again: it would be twice in QuickBooks.
    decisions: (DECISIONS_FOR[reason] ?? []).filter((d) => !(d === "restore" && reason === "changed_in_quickbooks" && h.qbo_entity === "Payment")),
    ours: t ? { amount: Number(t.amount ?? 0), day: String(t.received_on ?? t.date_created ?? "").slice(0, 10) || null, method: t.method ?? null } : null,
  };
}
