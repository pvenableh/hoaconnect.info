/**
 * The figures and charts of one project (docs/spec-project-story.md §6). Pure.
 */
import { wizardKindLabel } from "./phases";
import { inCents, type ProjectPayment } from "./payments";

export interface SpendPoint {
  /** YYYY-MM-DD. */
  date: string;
  /** Paid that day, and everything paid by then, in dollars. */
  paid: number;
  total: number;
}

/** The running total, one point a day something was paid. */
export function spendOverTime(payments: readonly Pick<ProjectPayment, "date" | "amount">[] | null | undefined): SpendPoint[] {
  const days = new Map<string, number>();
  for (const p of payments ?? []) if (p.date) days.set(p.date, (days.get(p.date) ?? 0) + inCents(p.amount));
  let run = 0;
  return [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, cents]) => ({ date, paid: cents / 100, total: (run += cents) / 100 }));
}

const KIND_WORDS: Record<string, [string, string]> = {
  meeting: ["Meeting", "Meetings"],
  payment: ["Payment day", "Payment days"],
  inspection: ["Inspection", "Inspections"],
  milestone: ["Milestone", "Milestones"],
  phase: ["Work", "Work"],
  other: ["Other", "Other"],
  // A wizard's dates (wizardKindLabel).
  Start: ["Start", "Starts"],
  Notice: ["Notice", "Notices"],
  Warranty: ["Warranty", "Warranties"],
};

/** How many of each kind of event there are, most first. */
export function eventsByKind(events: readonly { type?: string | null; kind_hint?: string | null }[] | null | undefined): { kind: string; label: string; count: number }[] {
  const n = new Map<string, number>();
  for (const e of events ?? []) {
    const kind = wizardKindLabel(e) ?? (e.type && e.type in KIND_WORDS ? e.type : e.type ? "other" : "phase");
    n.set(kind, (n.get(kind) ?? 0) + 1);
  }
  return [...n]
    .map(([kind, count]) => ({ kind, count, label: KIND_WORDS[kind]![count === 1 ? 0 : 1] }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** "4.5 years", "6 months", "3 weeks", "1 day": how long it ran, both days counted. Null without both or when they are the wrong way round. */
export function spanWords(from: string | null | undefined, to: string | null | undefined): string | null {
  const a = Date.parse(String(from ?? "").slice(0, 10));
  const b = Date.parse(String(to ?? "").slice(0, 10));
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return null;
  const days = Math.round((b - a) / 864e5) + 1;
  const say = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  if (days < 14) return say(days, "day");
  if (days < 60) return say(Math.round(days / 7), "week");
  const months = Math.round(days / 30.44);
  if (months < 24) return say(months, "month");
  return say(Math.round(months / 6) / 2, "year");
}

/** What each vendor was paid, by vendor id; "" holds what names no vendor. */
export function paidByVendor(payments: readonly Pick<ProjectPayment, "vendorId" | "amount">[] | null | undefined): Map<string, number> {
  const cents = new Map<string, number>();
  for (const p of payments ?? []) cents.set(p.vendorId ?? "", (cents.get(p.vendorId ?? "") ?? 0) + inCents(p.amount));
  return new Map([...cents].map(([id, c]) => [id, c / 100]));
}

/** An axis top at or above `max`, and its even steps from zero. */
export function moneyTicks(max: number): number[] {
  if (!(max > 0)) return [0];
  const rough = max / 4;
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * size).find((s) => s >= rough)!;
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => Math.round(i * step * 100) / 100);
}

/** A web address as a link, or null when it is not one. */
export function webLink(v: string | null | undefined): string | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * A smooth line through every point (monotone cubic, Fritsch-Carlson): it never
 * rises above or dips below the points it joins, so a running total never
 * appears to fall, or to pass the budget before it did. `x` must increase.
 */
export function smoothPath(pts: readonly { x: number; y: number }[]): string {
  if (!pts.length) return "";
  const r = (n: number) => Math.round(n * 100) / 100;
  const slope = pts.slice(1).map((p, i) => (p.y - pts[i]!.y) / Math.max(1e-6, p.x - pts[i]!.x));
  const tan = pts.map((_, i) => {
    const a = slope[i - 1];
    const b = slope[i];
    if (a == null || b == null) return a ?? b ?? 0;
    if (a * b <= 0) return 0;
    return Math.sign(a) * Math.min(Math.abs(a + b) / 2, 3 * Math.abs(a), 3 * Math.abs(b));
  });
  return pts.slice(1).reduce((d, p, i) => {
    const q = pts[i]!;
    const third = (p.x - q.x) / 3;
    return `${d}C${r(q.x + third)},${r(q.y + tan[i]! * third)} ${r(p.x - third)},${r(p.y - tan[i + 1]! * third)} ${r(p.x)},${r(p.y)}`;
  }, `M${r(pts[0]!.x)},${r(pts[0]!.y)}`);
}
