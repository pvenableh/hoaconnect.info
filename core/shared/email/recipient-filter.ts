/**
 * The detail page's recipient list: filter by what happened to each person, and search
 * by name or address. Works on the rows the page already holds (every recipient of the
 * email), so it makes no read; the totals above the list are not derived from it.
 */
import { recipientChip } from "./send-progress";

export interface RecipientRowLike {
  recipient_name?: string | null;
  recipient_email?: string | null;
  status?: string | null;
  suppressed_reason?: string | null;
  delivery_status?: string | null;
}

export interface StatusOption {
  /** The chip's wording, which is also the filter's key. */
  value: string;
  label: string;
  count: number;
}

export const ALL_STATUSES = "all";

/** One option per kind of outcome present, most common first, each with how many people. */
export function statusOptions(rows: readonly RecipientRowLike[]): StatusOption[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const label = recipientChip(row).label;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([label, count]) => ({ value: label, label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export function filterRecipients<T extends RecipientRowLike>(rows: readonly T[], status: string, query: string): T[] {
  const q = query.trim().toLowerCase();
  return rows.filter((row) => {
    if (status !== ALL_STATUSES && recipientChip(row).label !== status) return false;
    if (!q) return true;
    return (row.recipient_name ?? "").toLowerCase().includes(q) || (row.recipient_email ?? "").toLowerCase().includes(q);
  });
}
