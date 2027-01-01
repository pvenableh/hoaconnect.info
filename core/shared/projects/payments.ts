/**
 * What a project cost (docs/spec-project-story.md §4). Pure.
 *
 * Paid is the past bank payments connected to the project plus its expenses;
 * the typed `actual_spend` only when there is neither. A past payment may be
 * connected in part, so one bank row can pay for two things.
 */

export interface ProjectPayment {
  id: string;
  /** The bank's date, YYYY-MM-DD. */
  date: string;
  /** Dollars, above zero. */
  amount: number;
  /** What it was for: "Roof contract". */
  label: string;
  stepId: string | null;
  /** Its bank payment has an invoice or a receipt on it; null when that was not read. */
  hasPaper: boolean | null;
  /** The vendor it is labelled with in Past Years, when there is just one. */
  vendorId: string | null;
}

/** A past bank payment that could be connected, as the sheet lists it. */
export interface PaymentChoice {
  rowId: string;
  date: string;
  name: string;
  /** What of it is not connected to a project yet. */
  left: number;
  total: number;
  /** Labelled with a vendor of this project. */
  suggested: boolean;
  vendor: string | null;
}

export const MAX_PAYMENT_LABEL = 120;

export const inCents = (v: unknown): number => Math.round((Number(v) || 0) * 100);

export interface CostGroup {
  label: string;
  amount: number;
  /** Of everything paid, 0 to 100. */
  pct: number;
}

export interface ProjectCost {
  paid: number;
  budget: number | null;
  /** Paid less budget; null without a budget. */
  over: number | null;
  /** Where the money went, largest first. Empty when only a typed total is known. */
  groups: CostGroup[];
}

export function projectCost(p: {
  payments?: readonly ProjectPayment[] | null;
  expense_total?: number | string | null;
  actual_spend?: number | string | null;
  budget_amount?: number | string | null;
}): ProjectCost {
  const by = new Map<string, { label: string; cents: number }>();
  const add = (label: string, cents: number) => {
    const key = label.trim().toLowerCase();
    const g = by.get(key) ?? { label: label.trim(), cents: 0 };
    g.cents += cents;
    by.set(key, g);
  };
  for (const x of p.payments ?? []) add(x.label, inCents(x.amount));
  const expenses = inCents(p.expense_total);
  if (expenses) add("Expenses", expenses);
  const linked = [...by.values()].reduce((n, g) => n + g.cents, 0);
  const paid = linked || inCents(p.actual_spend);
  const budget = inCents(p.budget_amount);
  return {
    paid: paid / 100,
    budget: budget ? budget / 100 : null,
    over: budget ? (paid - budget) / 100 : null,
    groups: [...by.values()]
      .sort((a, b) => b.cents - a.cents || a.label.localeCompare(b.label))
      .map((g) => ({ label: g.label, amount: g.cents / 100, pct: linked ? (g.cents / linked) * 100 : 0 })),
  };
}

/** What was paid for each step, by step id. */
export function paidByStep(payments: readonly ProjectPayment[] | null | undefined): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of payments ?? []) if (p.stepId) out.set(p.stepId, (inCents(out.get(p.stepId)) + inCents(p.amount)) / 100);
  return out;
}

/** What of a bank payment no project has yet, in dollars. */
export const leftOfRow = (rowAmount: unknown, connected: readonly unknown[]): number =>
  Math.max(0, Math.abs(inCents(rowAmount)) - connected.reduce<number>((n, a) => n + inCents(a), 0)) / 100;

/** What was typed fits a payment: every word in its name, vendor, date or amount. */
export function paymentMatches(c: Pick<PaymentChoice, "name" | "vendor" | "date" | "total">, typed: string): boolean {
  const text = `${c.name} ${c.vendor ?? ""} ${c.date} ${c.total.toFixed(2)}`.toLowerCase();
  return typed.toLowerCase().replace(/[$,]/g, "").split(/\s+/).filter(Boolean).every((w) => text.includes(w));
}
