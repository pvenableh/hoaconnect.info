/**
 * One home's pay links in one line, for the desk's "Pay link" row
 * (docs/spec-pay-link.md §6.3). Pure.
 */
import { formatCalendarDay } from "../calendar-day";
import { featureOn } from "../finance/levels";

export interface PayLinkHistoryRow {
  date_created?: string | null;
  expires_at: string;
  revoked_at?: string | null;
  opened_count?: number | null;
  paid_count?: number | null;
}

export interface PayLinkStatus {
  state: "active" | "none" | "off";
  words: string;
}

const day = (iso: string) => formatCalendarDay(iso.slice(0, 10), { month: "short", day: "numeric" });
const times = (n: number) => (n === 1 ? "once" : `${n} times`);

export function payLinkStatus(rows: PayLinkHistoryRow[], modules: unknown, now: Date): PayLinkStatus {
  if (!featureOn(modules, "pay_links")) return { state: "off", words: "Turned off" };
  const current = rows.filter((r) => Date.parse(r.expires_at) > now.getTime());
  const live = current.filter((r) => !r.revoked_at);
  if (!live.length) return current.length ? { state: "off", words: "Turned off" } : { state: "none", words: "No link yet" };
  const newest = [...live].sort((a, b) => b.expires_at.localeCompare(a.expires_at))[0]!;
  const opened = live.reduce((s, r) => s + (Number(r.opened_count) || 0), 0);
  const paid = live.reduce((s, r) => s + (Number(r.paid_count) || 0), 0);
  return {
    state: "active",
    words: [
      "Active",
      newest.date_created ? `sent ${day(newest.date_created)}` : null,
      opened ? `opened ${times(opened)}` : "not opened yet",
      paid ? `paid ${times(paid)}` : null,
      `works until ${day(newest.expires_at)}`,
    ]
      .filter(Boolean)
      .join(" · "),
  };
}
