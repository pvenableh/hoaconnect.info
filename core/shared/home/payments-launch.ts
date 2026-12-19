// "Go live with payments" (package 5.4, docs/spec-payments-onboarding.md §5):
// the steps left before owners pay, in the same shape as setupProgress. Pure:
// every step but two is derived from data the community already has. The two a
// person takes ("Letter sent", "Owners invited") and "No Old Balances" are the
// stored marks in `hoa_organizations.payments_launch`. Nothing here sends or
// invites anything.

import { nextDueDate, type ScheduleLike } from "../billing/engine";
import { lateFeeHistoryOf } from "../billing/late-fee-history";
import { paidAheadHomes } from "../money/paid-ahead";
import { moduleOn } from "./setup-progress";
import { lawLabel, rulesLawOf } from "../law/governing-law";
import { localIsoDate } from "../org-timezone";

export type LaunchStepKey =
  | "payouts"
  | "funds"
  | "law"
  | "homes"
  | "owned_since"
  | "books"
  | "balances"
  | "dues"
  | "fees"
  | "kit"
  | "letter_sent"
  | "owners_invited"
  | "first_payment";

/** What a person marks. "no_old_balances" belongs to the balances step. */
export const LAUNCH_MARK_KEYS = ["letter_sent", "owners_invited", "no_old_balances"] as const;
export type LaunchMarkKey = (typeof LAUNCH_MARK_KEYS)[number];
export const LAUNCH_NOTE_MAX = 200;

/** Which steps block "live". `law` is shown and ticked once set, but stays optional (spec-fund-routing §3.2). */
export const LAUNCH_REQUIRED: Readonly<Record<LaunchStepKey, boolean>> = {
  payouts: true,
  funds: true,
  law: false,
  homes: true,
  owned_since: false,
  books: true,
  balances: true,
  dues: true,
  fees: false,
  kit: true,
  letter_sent: true,
  owners_invited: false,
  first_payment: true,
};

export interface LaunchMark {
  /** The day it happened (YYYY-MM-DD). */
  at: string;
  /** The user who marked it. */
  by: string;
  note?: string | null;
}
export type LaunchMarks = Partial<Record<LaunchMarkKey, LaunchMark>>;

/** `payments_launch` as stored (an object, or JSON of one): known, well-formed marks only. */
export function launchMarksOf(raw: unknown): LaunchMarks {
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return {};
    }
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: LaunchMarks = {};
  for (const key of LAUNCH_MARK_KEYS) {
    const m = (v as Record<string, any>)[key];
    if (m && typeof m === "object" && typeof m.at === "string" && m.by) {
      out[key] = { at: m.at, by: String(m.by), note: typeof m.note === "string" && m.note ? m.note : null };
    }
  }
  return out;
}

/** The org fields the checklist reads. */
export interface PaymentsLaunchOrg {
  declared_units?: number | null;
  modules?: Record<string, unknown> | null;
  connect_onboarding_status?: string | null;
  connect_payouts_enabled?: boolean | null;
  stripe_connect_account_id?: string | null;
  payments_test_mode?: boolean | null;
  books_start_date?: string | null;
  payments_launch?: unknown;
  late_fee_history?: unknown;
  collection_rules_preset?: string | null;
  governing_law?: string | null;
  state?: string | null;
  regime?: string | null;
}

/** The community's rows, read by the route in one batch. */
export interface PaymentsLaunchRows {
  /** Active homes. */
  units: ReadonlyArray<{ id: unknown; unit_number?: unknown }>;
  links: Parameters<typeof paidAheadHomes>[0];
  funds: ReadonlyArray<{ name?: string | null; kind?: string | null; status?: string | null }>;
  /** Active payment schedules. */
  schedules: ReadonlyArray<ScheduleLike & { member?: unknown; status?: string | null }>;
  /** `owner` opening adjustments, proposed (waiting) or posted. */
  balances: ReadonlyArray<{ status?: string | null; unit?: unknown; amount?: unknown; fees_amount?: unknown; posted_at?: string | null }>;
  /** The current launch kit, or null. */
  kit: { previewed_at?: string | null; no_code?: unknown } | null;
  /** Succeeded payments that are not credit memos. */
  payments: ReadonlyArray<{ received_on?: string | null; date_created?: string | null }>;
}

export interface LaunchViewer {
  userId: string;
  isAdmin: boolean;
  /** Admin or the Treasurer: may mark a step. False in the demo. */
  canMark: boolean;
}

export interface LaunchContextFacts {
  /** The community's own day. */
  today: string;
  /**
   * The community's zone: a timestamp (a payment's `date_created`, a balance's
   * `posted_at`) is read as a day on its clock, never as a UTC day. Absent: UTC.
   */
  timeZone?: string | null;
  /** Where email goes while HOA Connect is private; null when it is not. */
  privateTo: readonly string[] | null;
  viewer: LaunchViewer;
  /** A user's display name, for who marked a step. */
  nameOf: (userId: string) => string | null;
}

export interface LaunchStep {
  key: LaunchStepKey;
  label: string;
  detail: string;
  required: boolean;
  done: boolean;
  /** Org-relative path that completes it. */
  path: string;
  /** The mark a person makes on this step, when there is one. */
  mark: LaunchMarkKey | null;
  /** Who marked it, and the day. */
  by: string | null;
  at: string | null;
  note: string | null;
  canMark: boolean;
  canUndo: boolean;
}

export interface PaymentsLaunch {
  steps: LaunchStep[];
  required: { done: number; of: number };
  /** The first required step still open. */
  next: { key: LaunchStepKey; label: string; path: string } | null;
  /** Every required step is done. */
  done: boolean;
  /** The first payment's day, once there is one. */
  liveSince: string | null;
  /** The community's own day: the latest a mark may be dated. */
  today: string;
}

const day = (v: unknown): string => String(v ?? "").slice(0, 10);
const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const cents = (v: unknown) => Math.round(Number(v ?? 0) * 100) || 0;
const money = (c: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(c / 100);

/** "Dec 20, 2026" for a calendar day. */
export function launchDay(iso: string): string {
  const [y, m, d] = day(iso).split("-").map(Number);
  if (!y || !m || !d) return "";
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

const REGIMES: Record<string, string> = { condominium: "Condominium", hoa: "Homeowners association", coop: "Cooperative" };

export function paymentsLaunch(org: PaymentsLaunchOrg | null | undefined, rows: PaymentsLaunchRows, ctx: LaunchContextFacts): PaymentsLaunch {
  const o = org ?? {};
  /** A moment as the community's day; a bare day as written. */
  const localDay = (v: unknown): string => {
    const s = String(v ?? "");
    if (!s || /^\d{4}-\d{2}-\d{2}$/.test(s) || !ctx.timeZone) return day(s);
    const at = new Date(s);
    return Number.isNaN(at.getTime()) ? day(s) : localIsoDate(ctx.timeZone, at);
  };
  const marks = launchMarksOf(o.payments_launch);
  const start = o.books_start_date ? day(o.books_start_date) : null;
  const steps: LaunchStep[] = [];

  const step = (key: LaunchStepKey, label: string, done: boolean, detail: string, path: string, mark: LaunchMarkKey | null = null) => {
    const m = mark ? marks[mark] : undefined;
    // Marked "No Old Balances" offers no second mark; the balances step offers it only while nothing waits or has posted.
    steps.push({
      key,
      label,
      detail,
      required: LAUNCH_REQUIRED[key],
      done,
      path,
      mark,
      by: m ? ctx.nameOf(m.by) : null,
      at: m?.at ?? null,
      note: m?.note ?? null,
      canMark: !!mark && !m && ctx.viewer.canMark,
      canUndo: !!m && (ctx.viewer.isAdmin || m.by === ctx.viewer.userId),
    });
  };
  const markedWords = (key: LaunchMarkKey) => {
    const m = marks[key]!;
    return [ctx.nameOf(m.by) ?? "Marked", launchDay(m.at), m.note].filter(Boolean).join(" · ");
  };

  // Payouts
  const payoutsOn = o.connect_onboarding_status === "active" && o.connect_payouts_enabled === true;
  const last4 = o.stripe_connect_account_id ? `••${String(o.stripe_connect_account_id).slice(-4)}` : "";
  step(
    "payouts",
    "Payouts connected",
    payoutsOn,
    payoutsOn
      ? `${o.payments_test_mode ? "Test account" : "Account"} ${last4} · payouts on`.replace("  ", " ")
      : o.connect_onboarding_status === "active"
        ? "Stripe has not turned payouts on yet"
        : o.connect_onboarding_status === "pending" || o.connect_onboarding_status === "restricted"
          ? "Stripe needs more information"
          : "Not connected",
    "/admin/settings/payments",
  );

  // Funds
  const funds = rows.funds.filter((f) => (f.status ?? "active") === "active");
  const operating = funds.some((f) => f.kind === "operating");
  const unnamed = funds.filter((f) => !String(f.name ?? "").trim()).length;
  step(
    "funds",
    "Funds and accounts named",
    operating && !unnamed,
    unnamed
      ? `${plural(unnamed, "fund")} without a name`
      : operating
        ? funds.map((f) => String(f.name).trim()).join(" · ")
        : "No Operating fund yet",
    "/admin/settings/funds",
  );

  // The law: done once `governing_law` is set; until then, what `state` and `regime` say.
  const followed = rulesLawOf(o);
  const onFile = [o.state?.trim(), o.regime ? REGIMES[o.regime] : null].filter(Boolean).join(" · ");
  step("law", "The law your community follows", !!followed, followed ? lawLabel(followed, o) : onFile || "Not set yet", "/admin/settings/organization");

  // Homes and owners
  const units = rows.units.length;
  const declared = Number(o.declared_units) > 0 ? Number(o.declared_units) : 0;
  const homeIds = new Set(rows.units.map((u) => idOf(u.id)));
  const owned = paidAheadHomes(rows.links, rows.units, new Map(), ctx.today).length;
  const noOwner = units - owned;
  const homesDone = units >= Math.max(declared, 1) && noOwner === 0;
  step(
    "homes",
    "Homes and owners in",
    homesDone,
    !units
      ? "No homes yet"
      : [
          declared && units < declared ? `${units} of ${declared} homes in` : plural(units, "home"),
          noOwner ? `${noOwner} without an owner` : "every home has an owner",
        ].join(" · "),
    "/admin/settings/building",
  );

  // Owners' start dates: every current owner link on an active home.
  const current = rows.links.filter(
    (l) =>
      (l.member_type ?? "owner") === "owner" &&
      l.status !== "archived" &&
      homeIds.has(idOf(l.unit_id)) &&
      (!l.end_date || day(l.end_date) >= ctx.today),
  );
  const undated = new Set(current.filter((l) => !l.start_date).map((l) => idOf(l.member_id))).size;
  step(
    "owned_since",
    "Owners' start dates",
    current.length > 0 && undated === 0,
    !current.length ? "No owners yet" : undated ? `${plural(undated, "owner")} without a date` : "Every owner has a date",
    "/admin/settings/building",
  );

  // Books
  step("books", "Books opened", !!start, start ? `From ${launchDay(start)}` : "Not open yet", "/admin/payments/opening");

  // Balances
  const waiting = rows.balances.filter((b) => b.status === "proposed");
  const posted = rows.balances.filter((b) => b.status === "posted");
  const balancesDone = waiting.length === 0 && (posted.length > 0 || !!marks.no_old_balances);
  let balanceWords: string;
  if (waiting.length) balanceWords = `${plural(waiting.length, "line")} waiting for the board`;
  else if (posted.length) {
    // What each home came to: owed, or a credit (it paid ahead). "2 homes · $140.50" read as if both owed.
    const net = new Map<string, number>();
    for (const b of posted) {
      const unit = idOf(b.unit);
      if (unit) net.set(unit, (net.get(unit) ?? 0) + cents(b.amount) + cents(b.fees_amount));
    }
    const owing = [...net.values()].filter((c) => c > 0);
    const credits = [...net.values()].filter((c) => c < 0).length;
    const approved = posted.map((b) => localDay(b.posted_at)).filter(Boolean).sort().at(-1);
    balanceWords = [
      owing.length ? `${plural(owing.length, "home")} owe${owing.length === 1 ? "s" : ""} ${money(owing.reduce((s, c) => s + c, 0))}` : "",
      credits ? `${plural(credits, "credit")}` : "",
      approved ? `approved ${launchDay(approved)}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
  } else if (marks.no_old_balances) balanceWords = `No old balances · ${markedWords("no_old_balances")}`;
  else balanceWords = "Add them, or say there are none";
  // What each owner owed on the first day: before the books open it comes in with the homes import
  // (its balance columns, on Setup's Building page); once they are open, the opening page has its
  // own "Balances on your first day" (Add Balances, from an import or a list) for the board to approve.
  step("balances", "Balances on your first day", balancesDone, balanceWords, start ? "/admin/payments/opening#first-day-balances" : "/admin/settings/building", "no_old_balances");
  const balances = steps.at(-1)!;
  if (waiting.length || posted.length) balances.canMark = false;

  // Dues: a schedule for the community (not one household's) whose first bill is on or after the first day.
  const firstBills = rows.schedules
    .filter((s) => !s.member && (s.status ?? "active") === "active")
    .map((s) => nextDueDate({ ...s, last_generated_period: null, status: "active" }))
    .filter((d): d is string => !!d)
    .sort();
  const firstBill = start ? firstBills.find((d) => d >= start) : undefined;
  step(
    "dues",
    "Dues set up",
    !!firstBill,
    firstBill
      ? `First bill due ${launchDay(firstBill)}`
      : !start
        ? "Open the books first"
        : firstBills.length
          ? `No schedule starts on or after ${launchDay(start)}`
          : "No dues schedule yet",
    "/admin/settings/dues",
  );

  // Late fees
  const feesSet = lateFeeHistoryOf(o.late_fee_history).length > 0 || !!o.collection_rules_preset;
  step("fees", "Late fees and interest", feesSet, feesSet ? "Set" : "Not set yet", "/admin/settings/payments");

  // Launch letter
  const noCode = Array.isArray(rows.kit?.no_code) ? rows.kit.no_code.length : 0;
  const kitDone = !!rows.kit?.previewed_at && noCode === 0;
  step(
    "kit",
    "Launch letter checked",
    kitDone,
    !rows.kit
      ? "Make the letters and preview one"
      : noCode
        ? `${plural(noCode, "household")} without a pay code`
        : rows.kit.previewed_at
          ? "Previewed"
          : "Preview one letter first",
    "/admin/payments/launch",
  );

  // Marked by a person
  step("letter_sent", "Letter sent", !!marks.letter_sent, marks.letter_sent ? markedWords("letter_sent") : "You mail the letters", "/admin/payments/launch", "letter_sent");
  step(
    "owners_invited",
    "Owners invited",
    !!marks.owners_invited,
    marks.owners_invited
      ? markedWords("owners_invited")
      : ctx.privateTo
        ? `HOA Connect is private: invitations would go only to ${ctx.privateTo.join(", ")}`
        : "You invite owners when you choose",
    // Invitations are sent from Members (its Invite and Pending tabs); the setup step only adds people.
    "/admin/members?tab=invite",
    "owners_invited",
  );

  // First payment
  const paid = start
    ? rows.payments
        .map((p) => (p.received_on ? day(p.received_on) : localDay(p.date_created)))
        .filter((d) => d >= start)
        .sort()[0]
    : undefined;
  // Only a payment on or after the books' first day counts: with the books not open, say so, not
  // "None yet" beside a Payments desk that shows money collected (a walk on Payments Test).
  // Receivables' Payments list shows the payment the step names, and records one when none came in;
  // the Payments desk opened on who owes, under its figures and charts.
  step("first_payment", "First payment received", !!paid, paid ? launchDay(paid) : start ? "None yet" : "Counts from your books' first day", "/admin/receivables?tab=payments");

  const req = steps.filter((s) => s.required);
  const next = req.find((s) => !s.done);
  return {
    steps,
    required: { done: req.filter((s) => s.done).length, of: req.length },
    next: next ? { key: next.key, label: next.label, path: next.path } : null,
    done: !next,
    liveSince: paid ?? null,
    today: ctx.today,
  };
}

/**
 * The list as the setup checklist shows it, under its own steps: one row per
 * fact. Payouts is the checklist's own "Payouts connected", so it goes. Dues
 * goes too, unless it says what the checklist's "First dues schedule" cannot:
 * the books are open and no schedule's first bill falls on or after that day.
 * Then it stays, named for that. Counts and next are worked out again from
 * what is left; `done` is the whole list's, so a hidden row still holds it.
 */
export function checklistLaunch(p: PaymentsLaunch): PaymentsLaunch {
  const steps = p.steps
    .filter((s) => {
      if (s.key === "payouts") return false;
      if (s.key !== "dues") return true;
      return !s.done && s.detail.startsWith("No schedule starts on or after");
    })
    .map((s) => (s.key === "dues" ? { ...s, label: "Dues start on your first day" } : s));
  const req = steps.filter((s) => s.required);
  const next = req.find((s) => !s.done);
  return {
    ...p,
    steps,
    required: { done: req.filter((s) => s.done).length, of: req.length },
    next: next ? { key: next.key, label: next.label, path: next.path } : null,
  };
}

/** Is the section shown at all? Only with payments on. */
export const showPaymentsLaunch = (modules: Record<string, unknown> | null | undefined): boolean => moduleOn(modules, "payments");

/** "8 of 9 done · next: Launch letter checked". */
export function launchFacts(p: Pick<PaymentsLaunch, "required" | "next">): string {
  return `${p.required.done} of ${p.required.of} done${p.next ? ` · next: ${p.next.label}` : ""}`;
}
