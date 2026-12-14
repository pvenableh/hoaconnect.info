/**
 * Autopay timing and notices (docs/spec-payments-exact.md §4; plan §10 item 5;
 * Reg E 12 CFR 1005.10(b) and (d)). Pure: no Directus, no clock, no Stripe.
 *
 * - A run happens on a charge's due date, never early, and takes the member's
 *   open charges in scope that are due on or before that day.
 * - Scope `dues` (default) is monthly dues and their late fees and interest; `all` is every
 *   charge. The ceiling is a calendar-month total (plan §10 item 5): a run that
 *   would take the month's autopay past it charges nothing and tells the owner
 *   and the treasurer. The month counts every autopay charge of the member's,
 *   under this authorization or an earlier one.
 * - Every amount compared or shown (the ceiling, "changed", a notice) is the
 *   total charged, the processing fee included (spec-payments-owner §4.6). The
 *   caller prices it (`price`); without a price the charges' sum stands.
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
import { nextDueDate, type ChargeLike, type MethodLike, type ScheduleLike } from "./engine";
import { QuoteError, quote, type CardFunding, type FeeSettings, type Quote } from "./quote";
import { chargeIdsFromMetadata } from "./charge-detail";
import { chargePartOf, type ApplyOrder } from "../funds/allocate";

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
  /** Dollars, the fee included. */
  total: number;
  totalCents: number;
  /** Without the fee. */
  subtotalCents: number;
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

/** What a run of these charges would cost with this method; null when it cannot be priced. */
export type PriceAutopay = (
  m: MethodLike,
  charges: ChargeLike[],
) => { subtotalCents: number; feeCents: number; totalCents: number } | null;

export interface AutopayOpts {
  /** Prices a run, so amounts include the fee. */
  price?: PriceAutopay;
  /** Charges with a bank payment on its way: never charged a second time. */
  onTheirWay?: Iterable<string>;
  /** Members already attempted today (the worker knows; the engine does not). */
  alreadyCharged?: Iterable<string>;
  /** Payment plans the owner chose autopay for (`payment_plans.autopay`): their charges are in scope (spec-payment-plans §6). */
  plansOnAutopay?: Iterable<string>;
}

/** The community's side of a price (spec-payments-exact §1.1). */
export interface AutopayPriceContext {
  cardFunding?: CardFunding;
  communityState: string | null;
  fee: FeeSettings;
  order: ApplyOrder;
  operatingFundId: string | null;
}

export type AutopayChargeRow = ChargeLike & { fund?: unknown; date_created?: string | null; title?: string | null };

/**
 * The quote for an autopay run: exactly these charges, with the saved method's
 * type. Held credit was applied to the charges already, so it is not netted
 * again. The worker and the owner's screen price through this.
 */
export function autopayQuote(charges: AutopayChargeRow[], type: "card" | "us_bank_account" | null | undefined, ctx: AutopayPriceContext): Quote | null {
  const fundId = (f: unknown): string | null =>
    f && typeof f === "object" ? String((f as { id?: unknown }).id ?? "") || null : f ? String(f) : null;
  try {
    return quote({
      charges: charges.map((c) => ({
        id: c.id,
        fundId: fundId(c.fund),
        remainingCents: cents(c.amount_remaining),
        dueDate: c.due_date ?? null,
        requestType: c.request_type,
        part: chargePartOf(c.metadata),
        createdAt: c.date_created ?? null,
        title: String(c.title ?? ""),
        source: c.source ?? null,
      })),
      chargeIds: charges.map((c) => c.id),
      heldCreditCents: 0,
      method: type === "us_bank_account" ? "us_bank_account" : "card",
      cardFunding: ctx.cardFunding ?? "unknown",
      communityState: ctx.communityState,
      fee: ctx.fee,
      order: ctx.order,
      operatingFundId: ctx.operatingFundId,
    });
  } catch (e) {
    if (e instanceof QuoteError) return null;
    throw e;
  }
}

/** A Stripe PaymentIntent as far as the record of past runs needs it. */
export interface AutopayIntentLike {
  status: string;
  amount?: number | null;
  metadata?: Record<string, string> | null;
}

/** The record of what ran, read from the community's autopay PaymentIntents. */
export function attemptsFromIntents(intents: AutopayIntentLike[]): AutopayAttempt[] {
  const out: AutopayAttempt[] = [];
  for (const pi of intents) {
    const md = pi.metadata ?? {};
    if (!md.member_id || !md.autopay_date) continue;
    out.push({
      member: md.member_id,
      date: md.autopay_date,
      retryOf: md.autopay_retry_of || null,
      status: pi.status === "succeeded" ? "succeeded" : pi.status === "processing" ? "processing" : "failed",
      // What Stripe charged, the fee included.
      amountCents: Number(pi.amount ?? md.autopay_subtotal_cents) || 0,
      charges: chargeIdsFromMetadata(md),
      authorizedAt: md.autopay_authorized_at || null,
    });
  }
  return out;
}

/** Notices already sent, as stamped on the charges they name (`metadata.autopay_notices`). */
export function noticesFromCharges(charges: Array<{ metadata?: unknown }>): AutopayNoticeRecord[] {
  const seen = new Map<string, AutopayNoticeRecord>();
  for (const c of charges) {
    let md = c.metadata as Record<string, unknown> | string | null | undefined;
    if (typeof md === "string") {
      try {
        md = JSON.parse(md) as Record<string, unknown>;
      } catch {
        md = null;
      }
    }
    const list = md && typeof md === "object" && Array.isArray(md.autopay_notices) ? (md.autopay_notices as AutopayNoticeRecord[]) : [];
    for (const n of list) seen.set(`${n.member}|${n.kind}|${n.runOn}|${n.amountCents}|${[...n.charges].sort().join(",")}`, n);
  }
  return [...seen.values()];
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

/**
 * In scope: `dues` is monthly dues and the late fees and interest on them
 * (desk spec §16 item 12), never collection costs; `all` is everything.
 * A payment plan's charge (`source: 'plan'`) is in scope for either scope
 * exactly when its plan is on autopay (spec-payment-plans §6, D-187), and so
 * are the fees and interest that hang off it.
 */
function inScope(c: ChargeLike, scope: AutopayScope, byId: Map<string, ChargeLike>, plans: ReadonlySet<string>): boolean {
  if (c.source === "plan") return plans.has(String(c.source_id ?? ""));
  if (c.request_type === "late_fee" || c.request_type === "interest") {
    const parent = byId.get(String(c.source_id ?? ""));
    if (parent?.source === "plan") return plans.has(String(parent.source_id ?? ""));
    if (scope === "all") return true;
    return parent?.request_type === "monthly_dues";
  }
  if (scope === "all") return true;
  return c.request_type === "monthly_dues";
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
  const plans = new Set(opts.plansOnAutopay ?? []);
  const chosen = chosenMethods(methods, new Set());
  const byId = new Map(charges.map((c) => [String(c.id), c]));
  const plan: AutopayPlan = { runs: [], notices: [], held: [] };
  const attemptedToday = new Set(opts.alreadyCharged ?? []);
  const sent = history.notices ?? [];

  for (const [member, m] of chosen) {
    const attempts = attemptsOf(history, m);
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
        const { totalCents, subtotalCents } = priced(opts.price, m, list);
        plan.runs.push({ member, method: m.id, charges: list.map((c) => c.id), total: totalCents / 100, totalCents, subtotalCents, runOn: today, retryOf: f.date });
        plan.held.push(...list.map((c) => c.id));
        attemptedToday.add(member);
      }
    }
    if (attemptedToday.has(member) || attempts.some((a) => !a.retryOf && a.date === today)) continue;

    // ── The next run ────────────────────────────────────────────────────────
    const next = nextGroup(today, m, charges, byId, history, clearing, blocked, opts.price, plans);
    if (!next) continue;
    const { ids, group, nominal, totalCents, subtotalCents } = next;

    // Over the owner's monthly ceiling: no charge; the owner and treasurer hear once.
    if (next.overCeiling) {
      if (nominal <= today && !notices.some((n) => n.kind === "over_ceiling" && n.amountCents === totalCents && sameSet(n.charges, ids))) {
        plan.notices.push({ kind: "over_ceiling", member, method: m.id, runOn: nominal, amountCents: totalCents, charges: ids, to: "owner_and_treasurer" });
      }
      continue;
    }

    const runOn = next.runOn;
    if (next.noticeNeeded) plan.notices.push({ kind: "ten_day", member, method: m.id, runOn, amountCents: totalCents, charges: ids, to: "owner" });
    if (runOn <= today) {
      plan.runs.push({ member, method: m.id, charges: ids, total: totalCents / 100, totalCents, subtotalCents, runOn: today, retryOf: null });
      plan.held.push(...ids);
      continue;
    }
    // Waiting on a notice: what is already due is not late.
    for (const c of group) if (c.due_date!.slice(0, 10) <= today) plan.held.push(c.id);
    if (nominal <= runOn && addDays(runOn, -REMINDER_DAYS) <= today && !notices.some((n) => n.kind === "three_day" && n.runOn === runOn && n.amountCents === totalCents && sameSet(n.charges, ids))) {
      plan.notices.push({ kind: "three_day", member, method: m.id, runOn, amountCents: totalCents, charges: ids, to: "owner" });
    }
  }
  return plan;
}

/** The attempts under the method's current authorization, oldest first. */
function attemptsOf(history: AutopayHistory, m: MethodLike): AutopayAttempt[] {
  const authorizedAt = m.autopay_authorized_at ?? null;
  return (history.attempts ?? [])
    .filter((a) => a.member === m.member && (a.authorizedAt ?? null) === authorizedAt)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** The price of these charges, else their sum with no fee. */
function priced(price: PriceAutopay | undefined, m: MethodLike, list: ChargeLike[]) {
  const p = price?.(m, list);
  if (p) return { subtotalCents: p.subtotalCents, feeCents: p.feeCents, totalCents: p.totalCents };
  const sum = list.reduce((s, c) => s + cents(c.amount_remaining), 0);
  return { subtotalCents: sum, feeCents: 0, totalCents: sum };
}

/**
 * What autopay keeps from being late on `asOf`, from stored rows only, for the
 * "will post" preview. The record of past runs is Stripe's and is not read.
 * `held`: a stored notice names the charge for a run still to come, so the
 * worker skips it. `mayBeHeld`: autopay would take or wait on the charge, and
 * only a past run (a failed one stops it) can say otherwise.
 */
export function autopayHoldsFromStored(
  asOf: string,
  methods: MethodLike[],
  charges: ChargeLike[],
  onTheirWay: Iterable<string> = [],
): { held: Set<string>; mayBeHeld: Set<string> } {
  const today = asOf.slice(0, 10);
  const notices = noticesFromCharges(charges as Array<{ metadata?: unknown }>);
  const planned = planAutopay(today, methods, charges, { notices }, { onTheirWay }).held;
  const announced = new Set(notices.filter((n) => (n.kind === "ten_day" || n.kind === "three_day") && n.runOn >= today).flatMap((n) => n.charges));
  const stopped = new Set(notices.filter((n) => n.kind === "failed_stop").flatMap((n) => n.charges));
  const held = new Set<string>();
  const mayBeHeld = new Set<string>();
  for (const id of planned) {
    if (stopped.has(id)) continue;
    (announced.has(id) ? held : mayBeHeld).add(id);
  }
  return { held, mayBeHeld };
}

/** Would `totalCents` on `day` take that calendar month's autopay past the ceiling? What ran (or is clearing) counts. */
function overCeiling(history: AutopayHistory, m: MethodLike, day: string, totalCents: number): boolean {
  const ceiling = Number(m.autopay_ceiling ?? 0);
  if (!(ceiling > 0)) return false;
  const spent = (history.attempts ?? [])
    .filter((a) => a.member === m.member && a.status !== "failed" && monthOf(a.date) === monthOf(day))
    .reduce((s, a) => s + a.amountCents, 0);
  return spent + totalCents > cents(ceiling);
}

/**
 * The next run of one member's method: the charges, their price, and the day it
 * can happen (a changed amount needs 10 days' notice, 1005.10(d)(1)).
 */
function nextGroup(
  today: string,
  m: MethodLike,
  charges: ChargeLike[],
  byId: Map<string, ChargeLike>,
  history: AutopayHistory,
  clearing: Set<string>,
  blocked: Set<string>,
  price: PriceAutopay | undefined,
  plans: ReadonlySet<string> = new Set(),
) {
  const scope: AutopayScope = m.autopay_scope === "all" ? "all" : "dues";
  const eligible = charges
    .filter((c) => c.member === m.member && isOpen(c) && !clearing.has(c.id) && !blocked.has(c.id) && !!c.due_date && inScope(c, scope, byId, plans))
    .sort(byDue);
  if (!eligible.length) return null;
  const first = eligible[0]!.due_date!.slice(0, 10);
  const nominal = first < today ? today : first;
  const group = eligible.filter((c) => c.due_date!.slice(0, 10) <= nominal);
  if (group.reduce((s, c) => s + cents(c.amount_remaining), 0) <= 0) return null;
  const ids = group.map((c) => c.id);
  const money = priced(price, m, group);
  const base = { ids, group, nominal, ...money };
  if (overCeiling(history, m, nominal, money.totalCents)) return { ...base, runOn: nominal, overCeiling: true, noticeNeeded: false };

  const previous = [...attemptsOf(history, m)].reverse().find((a) => !a.retryOf);
  let runOn = nominal;
  let noticeNeeded = false;
  if (!previous || previous.amountCents !== money.totalCents) {
    const record = (history.notices ?? []).find((n) => n.member === m.member && n.kind === "ten_day" && n.amountCents === money.totalCents && sameSet(n.charges, ids));
    if (record) {
      runOn = record.runOn > nominal ? record.runOn : nominal;
    } else {
      const earliest = addDays(today, NOTICE_DAYS);
      runOn = earliest > nominal ? earliest : nominal;
      noticeNeeded = true;
    }
  }
  return { ...base, runOn, overCeiling: false, noticeNeeded };
}

export type AutopayHeld = "over_ceiling" | "waiting_notice";

export interface NextAutopayRun {
  runOn: string;
  subtotalCents: number;
  feeCents: number;
  totalCents: number;
  chargeIds: string[];
  /** From a dues schedule: the charge is not posted yet, so the amount is "about". */
  estimate: boolean;
  held: AutopayHeld | null;
}

export type AutopaySchedule = ScheduleLike & { member?: string | null };

/**
 * What autopay will charge next (spec-payments-owner §4.2): the earliest due
 * day from today among open charges in scope; with none, the member's next
 * scheduled dues. `history` is the member's. Null when nothing is coming.
 */
export function nextAutopayRun(
  methods: MethodLike[],
  charges: ChargeLike[],
  history: AutopayHistory,
  today: string,
  price?: PriceAutopay,
  schedules: AutopaySchedule[] = [],
  onTheirWay: Iterable<string> = [],
  /** Payment plans on autopay (`AutopayOpts.plansOnAutopay`). */
  plansOnAutopay: Iterable<string> = [],
): NextAutopayRun | null {
  const day = today.slice(0, 10);
  const m = [...chosenMethods(methods, new Set()).values()][0];
  if (!m) return null;
  const byId = new Map(charges.map((c) => [String(c.id), c]));
  // A failed run's charges wait for its retry, not for the next run.
  const blocked = new Set(attemptsOf(history, m).filter((a) => !a.retryOf && a.status === "failed").flatMap((a) => a.charges));
  const next = nextGroup(day, m, charges, byId, history, new Set(onTheirWay), blocked, price, new Set(plansOnAutopay));
  if (next) {
    return {
      runOn: next.runOn,
      subtotalCents: next.subtotalCents,
      feeCents: next.feeCents,
      totalCents: next.totalCents,
      chargeIds: next.ids,
      estimate: false,
      held: next.overCeiling ? "over_ceiling" : next.runOn > next.nominal ? "waiting_notice" : null,
    };
  }

  // Nothing posted: what the member's own schedules bill next (dues, in both scopes).
  const upcoming = schedules
    .filter((s) => s.member === m.member && (s.status ?? "active") === "active")
    .flatMap((s) => {
      const due = nextDueDate(s);
      return due ? [{ s, due: due < day ? day : due }] : [];
    });
  if (!upcoming.length) return null;
  const runOn = upcoming.map((u) => u.due).sort()[0]!;
  const drafts: ChargeLike[] = upcoming
    .filter((u) => u.due === runOn)
    .map((u) => ({ id: `schedule:${u.s.id}`, member: m.member, request_type: "monthly_dues", status: "active", amount_remaining: Number(u.s.amount), due_date: runOn }));
  const money = priced(price, m, drafts);
  if (money.totalCents <= 0) return null;
  return { runOn, ...money, chargeIds: [], estimate: true, held: overCeiling(history, m, runOn, money.totalCents) ? "over_ceiling" : null };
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
