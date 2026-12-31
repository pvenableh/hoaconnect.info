/**
 * The lender's list of payments, uploaded as CSV (docs/plan-loan-tracking.md
 * §4.3, LN.10). Pure. A list that does not add up is refused, naming the row.
 */
import { parseCsv, parseMoney } from "../bank/statement-import";
import { addDays, monthOf } from "./days";
import type { ScheduleLine } from "./types";

export type ScheduleRead = { lines: ScheduleLine[] } | { error: string };

const HEADINGS = {
  date: ["date", "due", "due date", "payment date"],
  interest: ["interest"],
  principal: ["principal"],
  payment: ["payment", "total", "amount", "payment amount"],
  balance: ["balance", "balance after", "remaining balance", "principal balance"],
} as const;

const MAX_LINES = 600;

function dayOf(raw: string): string | null {
  const s = raw.trim();
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  const iso = us ? `${us[3]}-${us[1]!.padStart(2, "0")}-${us[2]!.padStart(2, "0")}` : s;
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) && addDays(iso, 0) === iso ? iso : null;
}
const usd = (c: number) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

export function readSchedule(text: string): ScheduleRead {
  const rows = parseCsv(text);
  const head = (rows[0] ?? []).map((c) => c.trim().toLowerCase());
  const col = Object.fromEntries(Object.entries(HEADINGS).map(([k, names]) => [k, head.findIndex((h) => (names as readonly string[]).includes(h))])) as Record<keyof typeof HEADINGS, number>;
  if (col.date < 0 || col.interest < 0 || col.principal < 0) return { error: "The first row needs the headings Date, Interest and Principal." };

  const lines: ScheduleLine[] = [];
  let balance: number | null = null;
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i]!;
    if (!row.some((c) => c.trim())) continue;
    const bad = (why: string): ScheduleRead => ({ error: `Row ${i + 1}: ${why}` });
    const due = dayOf(row[col.date] ?? "");
    if (!due) return bad("the date can't be read.");
    const previous = lines[lines.length - 1];
    if (previous && monthOf(due) <= monthOf(previous.due)) return bad("the date is not in a later month than the row before.");
    const interest = parseMoney(row[col.interest]);
    const principal = parseMoney(row[col.principal]);
    if (interest == null || principal == null || !(interest >= 0) || !(principal >= 0)) return bad("interest and principal must both be amounts.");
    if (col.payment >= 0 && (row[col.payment] ?? "").trim()) {
      const payment = parseMoney(row[col.payment]);
      if (payment !== interest + principal) return bad(`${usd(interest)} interest and ${usd(principal)} principal don't add up to the payment.`);
    }
    if (col.balance >= 0) {
      const after = parseMoney(row[col.balance]);
      if (after == null || !(after >= 0)) return bad("the balance is not an amount.");
      if (balance != null && after !== balance - principal) return bad(`the balance should be ${usd(balance - principal)}.`);
      balance = after;
    }
    lines.push({ due, interest, principal });
    if (lines.length > MAX_LINES) return { error: `That list has more than ${MAX_LINES} payments.` };
  }
  return lines.length ? { lines } : { error: "That file has no payments in it." };
}
