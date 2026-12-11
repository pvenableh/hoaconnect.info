/**
 * Autopay timing and notices (docs/spec-payments-exact.md §4; plan §10 item 5;
 * Reg E 12 CFR 1005.10(b) and (d)). Pure: no Directus, no clock, no Stripe.
 *
 * - A run happens on a charge's due date, never early, and takes the member's
 *   open charges in scope that are due on or before that day.
 * - Scope `dues` (default) is monthly dues and their late fees; `all` is every
 *   charge. The ceiling is a calendar-month total (plan §10 item 5): a run that
 *   would take the month's autopay past it charges nothing and tells the owner
 *   and the treasurer.
 * - A run whose amount differs from the previous run under the same
 *   authorization (or the first run) needs a written notice at least 10 days
 *   ahead. Sent late, the run moves to notice + 10 days, and the charges it
 *   holds are not late meanwhile (`held`). Every run gets a 3-day reminder.
 * - A failed run is retried once, 3 days later, and the owner is told it
 *   failed and when it will be tried again; a failed retry stops and tells the
 *   owner and the treasurer. A retry is not a changed amount.
 * - The charges a run takes today are not late today: the worker posts late
 *   fees before it charges (`held`).
 *
 * Notices are decided from what was already sent (`history.notices`), so a
 * second pass the same day sends nothing.
 */
import type { ChargeLike, MethodLike } from "./engine";

export type AutopayScope = "dues" | "all";
export type AutopayNoticeKind = "ten_day" | "three_day" | "failed_retry" | "failed_stop" | "over_ceiling";

/** One autopay attempt under an authorization, read from Stripe's PaymentIntents. */
export interface AutopayAttempt {
  member: string;
  /** The day it ran. A retry carries the day of the run it retries in `retryOf`. */
  date: string;
  retryOf?: string | null;
  status: "succeeded" | "processing" | "failed";
  amountCents: number;
  charges: string[];
  authorizedAt?: string | null;
}

/** A notice already sent; stamped on the charges it names. */
export interface AutopayNoticeRecord {
  member: string;
  kind: AutopayNoticeKind;
  /** The run the notice announced (ten_day, three_day) or the failed run's day (failed_retry, failed_stop). */
  runOn: string;
  amountCents: number;
  charges: string[];
  sentOn: string;
}

export interface AutopayHistory {
  attempts?: AutopayAttempt[];
  notices?: AutopayNoticeRecord[];
}

export interface AutopayRun {
  member: string;
  method: string;
  /** Charge ids, oldest due first. */
  charges: string[];
  /** Dollars. */
  total: number;
  totalCents: number;
  /** The run's day, the `<D>` of the idempotency key. */
  runOn: string;
  /** The day of the failed run this one retries; null for a first run. */
  retryOf: string | null;
}

export interface AutopayNotice {
  kind: AutopayNoticeKind;
  member: string;
  method: string;
  runOn: string;
  amountCents: number;
  charges: string[];
  /** over_ceiling and failed_stop also go to the treasurer. */
  to: "owner" | "owner_and_treasurer";
}

export interface AutopayPlan {
  runs: AutopayRun[];
  notices: AutopayNotice[];
  /** Charges waiting on an autopay notice, or charged today: due, but not late. */
  held: string[];
}

export interface AutopayOpts {
  /** Charges with a bank payment on its way: never charged a second time. */
  onTheirWay?: Iterable<string>;
  /** Members already attempted today (the worker knows; the engine does not). */
  alreadyCharged?: Iterable<string>;
}

export const RETRY_AFTER_DAYS = 3;
export const NOTICE_DAYS = 10;
export const REMINDER_DAYS = 3;

const cents = (n: unknown): number => Math.round(Number(n ?? 0) * 100);
const OPEN = new Set(["active", "partially_paid", "overdue"]);
const isOpen = (c: ChargeLike): boolean => OPEN.has(c.status ?? "") && Number(c.amount_remaining ?? 0) > 0;

function dayNumber(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return Math.round(Date.UTC(y!, m! - 1, d!) / 86_400_000);
}
function addDays(iso: string, n: number): string {
  return new Date((dayNumber(iso) + n) * 86_400_000).toISOString().slice(0, 10);
}
/** YYYY-MM of a day. */
const monthOf = (iso: string): string => iso.slice(0, 7);
const sameSet = (a: string[], b: string[]): boolean => a.length === b.length && [...a].sort().join("|") === [...b].sort().join("|");

/** In scope: `dues` is monthly dues and the late fees on them; `all` is everything. */
function inScope(c: ChargeLike, scope: AutopayScope, byId: Map<string, ChargeLike>): boolean {
  if (scope === "all") return true;
  if (c.request_type === "monthly_dues") return true;
  if (c.request_type === "late_fee") return byId.get(String(c.source_id ?? ""))?.request_type === "monthly_dues";
  return false;
}

const byDue = (a: ChargeLike, b: ChargeLike): number => {
  const da = a.due_date ?? "";
  const db = b.due_date ?? "";
  return da < db ? -1 : da > db ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

/** The method a member's autopay runs through: active, autopay on, authorized in writing. */
function chosenMethods(methods: MethodLike[], skip: Set<string>): Map<string, MethodLike> {
  const chosen = new Map<string, MethodLike>();
  for (const m of methods) {
    if (!m.is_autopay || (m.status ?? "active") !== "active" || skip.has(m.member)) continue;
    // No signed authorization, no debit (1005.10(b)).
    if (!m.autopay_authorized_at) continue;
    if (!chosen.has(m.member)) chosen.set(m.member, m);
  }
  return chosen;
}

export function planAutopay(
  asOf: string,
  methods: MethodLike[],
  charges: ChargeLike[],
  history: AutopayHistory = {},
  opts: AutopayOpts = {},
): AutopayPlan {
  const today = asOf.slice(0, 10);
  const clearing = new Set(opts.onTheirWay ?? []);
  const chosen = chosenMethods(methods, new Set());
  const byId = new Map(charges.map((c) => [String(c.id), c]));
  const plan: AutopayPlan = { runs: [], notices: [], held: [] };
  const attemptedToday = new Set(opts.alreadyCharged ?? []);
  const sent = history.notices ?? [];

  for (const [member, m] of chosen) {
    const authorizedAt = m.autopay_authorized_at ?? null;
    const attempts = (history.attempts ?? [])
      .filter((a) => a.member === member && (a.authorizedAt ?? null) === authorizedAt)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const notices = sent.filter((n) => n.member === member);
    const blocked = new Set<string>();
    const openNow = (ids: string[]) => ids.filter((id) => {
      const c = byId.get(id);
      return !!c && isOpen(c) && !clearing.has(id);
    });

    // ── Failures: one retry, then stop ──────────────────────────────────────
    for (const f of attempts.filter((a) => !a.retryOf && a.status === "failed")) {
      const remaining = openNow(f.charges);
      if (!remaining.length) continue;
      remaining.forEach((id) => blocked.add(id));
      const retry = attempts.find((a) => a.retryOf === f.date);
      // The first failure: the owner hears it failed and when it is tried again.
      if (!retry && !notices.some((n) => n.kind === "failed_retry" && n.runOn === f.date)) {
        plan.notices.push({ kind: "failed_retry", member, method: m.id, runOn: f.date, amountCents: f.amountCents, charges: remaining, to: "owner" });
      }
      if (retry) {
        if (retry.status === "failed" && !notices.some((n) => n.kind === "failed_stop" && n.runOn === f.date)) {
          plan.notices.push({ kind: "failed_stop", member, method: m.id, runOn: f.date, amountCents: f.amountCents, charges: remaining, to: "owner_and_treasurer" });
        }
        continue;
      }
      if (today >= addDays(f.date, RETRY_AFTER_DAYS) && !attemptedToday.has(member)) {
        const list = remaining.map((id) => byId.get(id)!).sort(byDue);
        const totalCents = list.reduce((s, c) => s + cents(c.amount_remaining), 0);
        plan.runs.push({ member, method: m.id, charges: list.map((c) => c.id), total: totalCents / 100, totalCents, runOn: today, retryOf: f.date });
        plan.held.push(...list.map((c) => c.id));
        attemptedToday.add(member);
      }
    }
    if (attemptedToday.has(member) || attempts.some((a) => !a.retryOf && a.date === today)) continue;

    // ── The next run ────────────────────────────────────────────────────────
    const scope: AutopayScope = m.autopay_scope === "all" ? "all" : "dues";
    const eligible = charges
      .filter((c) => c.member === member && isOpen(c) && !clearing.has(c.id) && !blocked.has(c.id) && !!c.due_date && inScope(c, scope, byId))
      .sort(byDue);
    if (!eligible.length) continue;
    const first = eligible[0]!.due_date!.slice(0, 10);
    const nominal = first < today ? today : first;
    const group = eligible.filter((c) => c.due_date!.slice(0, 10) <= nominal);
    const ids = group.map((c) => c.id);
    const totalCents = group.reduce((s, c) => s + cents(c.amount_remaining), 0);
    if (totalCents <= 0) continue;

    // Over the owner's monthly ceiling: no charge; the owner and treasurer hear
    // once. What autopay already took (or is clearing) in the run's month counts.
    const ceiling = m.autopay_ceiling;
    const spentThisMonth = attempts
      .filter((a) => a.status !== "failed" && monthOf(a.date) === monthOf(nominal))
      .reduce((s, a) => s + a.amountCents, 0);
    if (ceiling != null && Number(ceiling) > 0 && spentThisMonth + totalCents > cents(ceiling)) {
      if (nominal <= today && !notices.some((n) => n.kind === "over_ceiling" && n.amountCents === totalCents && sameSet(n.charges, ids))) {
        plan.notices.push({ kind: "over_ceiling", member, method: m.id, runOn: nominal, amountCents: totalCents, charges: ids, to: "owner_and_treasurer" });
      }
      continue;
    }

    // Reg E 1005.10(d)(1): a changed amount (or the first run) needs 10 days' notice.
    const previous = [...attempts].reverse().find((a) => !a.retryOf);
    const needsTen = !previous || previous.amountCents !== totalCents;
    let runOn = nominal;
    if (needsTen) {
      const record = notices.find((n) => n.kind === "ten_day" && n.amountCents === totalCents && sameSet(n.charges, ids));
      if (record) {
        runOn = record.runOn > nominal ? record.runOn : nominal;
      } else {
        const earliest = addDays(today, NOTICE_DAYS);
        runOn = earliest > nominal ? earliest : nominal;
        plan.notices.push({ kind: "ten_day", member, method: m.id, runOn, amountCents: totalCents, charges: ids, to: "owner" });
      }
    }

    if (runOn <= today) {
      plan.runs.push({ member, method: m.id, charges: ids, total: totalCents / 100, totalCents, runOn: today, retryOf: null });
      plan.held.push(...ids);
      continue;
    }
    // Waiting on a notice: what is already due is not late.
    for (const c of group) if (c.due_date!.slice(0, 10) <= today) plan.held.push(c.id);
    if (addDays(runOn, -REMINDER_DAYS) <= today && !notices.some((n) => n.kind === "three_day" && n.runOn === runOn && n.amountCents === totalCents && sameSet(n.charges, ids))) {
      plan.notices.push({ kind: "three_day", member, method: m.id, runOn, amountCents: totalCents, charges: ids, to: "owner" });
    }
  }
  return plan;
}

/** The notices a worker pass sends today: 10-day, 3-day, over-ceiling, stopped. */
export function autopayNotices(
  methods: MethodLike[],
  charges: ChargeLike[],
  history: AutopayHistory,
  today: string,
  opts: AutopayOpts = {},
): AutopayNotice[] {
  return planAutopay(today, methods, charges, history, opts).notices;
}
