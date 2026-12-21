/**
 * Changing setup (docs/spec-payment-options.md §6.5). Nothing dated before the
 * start is rewritten: only the difference between our books and the figure the
 * admin confirms is written, dated the start date. No difference, no row. Pure;
 * money in cents.
 */
import { periodsFor, type ScheduleLike } from "../billing/engine";
import { presetFor, SETUP_NAMES, type PaymentOptions, type PaymentSetup, type PayMethodKey } from "./options";

export interface ChangeHousehold {
  memberId: string;
  unitId: string | null;
  label: string;
  name: string;
  /** What our books say the day before the start: + is owed. */
  oursCents: number;
  /** What the system that led says, when one did. */
  theirsCents: number | null;
}

export interface ChangeRow extends ChangeHousehold {
  /** The unit, or the household when it has none: what `confirmed` is keyed by. */
  key: string;
  confirmedCents: number;
  differenceCents: number;
}

export type ChangeBlocker = "same_setup" | "quickbooks_connected" | "quickbooks_decides" | "autopay_active";

export interface ChangePlanInput {
  from: PaymentSetup;
  to: PaymentSetup;
  start: string;
  today: string;
  households: ChangeHousehold[];
  /** Admin-confirmed figures by row key, in cents. */
  confirmed?: Record<string, number>;
  /** A QuickBooks link that is not frozen. */
  quickbooksLinked: boolean;
  activeAutopay: number;
  /** The methods on now, for the words of what changes. */
  methods: PaymentOptions["methods"];
}

export interface SetupChangePlan {
  from: PaymentSetup;
  to: PaymentSetup;
  start: string;
  rows: ChangeRow[];
  /** Rows that become a balance-forward charge. */
  charges: ChangeRow[];
  /** Rows that become a credit the board approves. */
  credits: ChangeRow[];
  blockers: Array<{ code: ChangeBlocker; message: string }>;
  changes: string[];
  /** A change is applied by a person on or after its day. */
  tooEarly: boolean;
}

const usesQuickbooks = (s: PaymentSetup) => s === "quickbooks_app_bills" || s === "quickbooks_bookkeeper_bills";

export function changeBlockers(
  i: Pick<ChangePlanInput, "from" | "to" | "quickbooksLinked" | "activeAutopay"> & Partial<Pick<ChangePlanInput, "methods">>,
): SetupChangePlan["blockers"] {
  const out: SetupChangePlan["blockers"] = [];
  if (i.from === i.to) out.push({ code: "same_setup", message: "That is the setup you have now." });
  if (i.quickbooksLinked && usesQuickbooks(i.from)) {
    if (!usesQuickbooks(i.to)) out.push({ code: "quickbooks_connected", message: "Disconnect QuickBooks first. What was copied is kept." });
    else if (i.from !== i.to) out.push({ code: "quickbooks_decides", message: "Who bills is chosen in Setup › QuickBooks." });
  }
  // Autopay stops with billing, and with online payment (as PATCH ways-to-pay refuses it).
  const onlineStops = !!i.methods?.online && !methodsAfter(i.from, i.to, i.methods).online;
  if ((i.to === "other_system" || onlineStops) && i.activeAutopay > 0) {
    out.push({ code: "autopay_active", message: `${i.activeAutopay} ${i.activeAutopay === 1 ? "household has" : "households have"} autopay on. End autopay first.` });
  }
  return out;
}

const METHOD_WORDS: Record<PayMethodKey, [string, string]> = {
  zelle: ["Members can pay by Zelle.", "Zelle stops."],
  check: ["Members can pay by check.", "Checks stop."],
  bill_pay: ["Members can pay by bank bill pay.", "Bank bill pay stops."],
  online: ["Online payments start.", "Online payments stop."],
  quickbooks_link: ["Members see their QuickBooks invoice link.", "QuickBooks invoice links stop."],
  external: ["Members see your management company's link.", "The management company's link is no longer shown."],
};

/**
 * The methods after a change: one still on the old preset's value takes the new
 * preset's; one the community set itself is kept; what the new setup never
 * offers is off.
 */
export function methodsAfter(from: PaymentSetup, to: PaymentSetup, current: PaymentOptions["methods"]): PaymentOptions["methods"] {
  const before = presetFor(from, []).methods;
  const after = presetFor(to, []).methods;
  const out = { ...current };
  for (const key of Object.keys(out) as PayMethodKey[]) if (current[key] === before[key]) out[key] = after[key];
  if (to === "other_system") return { ...out, online: false, quickbooks_link: false, external: true };
  if (to === "quickbooks_bookkeeper_bills") out.online = false;
  if (to === "hoa_connect") out.quickbooks_link = false;
  return out;
}

export function changeWords(from: PaymentSetup, to: PaymentSetup, current: PaymentOptions["methods"]): string[] {
  const next = methodsAfter(from, to, current);
  const out = [`${SETUP_NAMES[from]} becomes ${SETUP_NAMES[to]}.`];
  for (const key of Object.keys(METHOD_WORDS) as PayMethodKey[]) {
    if (next[key] !== current[key]) out.push(METHOD_WORDS[key][next[key] ? 0 : 1]);
  }
  if (to === "other_system") out.push("Billing stops here: no new charges, late fees, interest, reminders or autopay.");
  if (from === "other_system") out.push("Billing starts again with the first period on or after the start date. The periods between are not billed.");
  return out;
}

export function planSetupChange(i: ChangePlanInput): SetupChangePlan {
  const rows: ChangeRow[] = i.households.map((h) => {
    const key = h.unitId ?? h.memberId;
    const confirmedCents = i.confirmed?.[key] ?? h.theirsCents ?? h.oursCents;
    return { ...h, key, confirmedCents, differenceCents: confirmedCents - h.oursCents };
  });
  return {
    from: i.from,
    to: i.to,
    start: i.start,
    rows,
    charges: rows.filter((r) => r.differenceCents > 0),
    credits: rows.filter((r) => r.differenceCents < 0),
    blockers: changeBlockers(i),
    changes: changeWords(i.from, i.to, i.methods),
    tooEarly: i.start > i.today,
  };
}

/**
 * The `last_generated_period` that skips every period starting before `start`,
 * or null when the schedule is already past it (billing resumes from the start).
 */
export function watermarkBefore(schedule: ScheduleLike, start: string): string | null {
  const day = new Date(`${start}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 1);
  const before = day.toISOString().slice(0, 10);
  const last = periodsFor({ ...schedule, generate_days_ahead: 0, last_generated_period: null }, before).at(-1);
  return last && last.key > (schedule.last_generated_period ?? "") ? last.key : null;
}
