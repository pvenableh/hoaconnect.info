/**
 * "Send Reminder Now" — pure (docs/plan-payments-easy.md 4.3, replacing the
 * composer stopgaps of docs/plan-ux-rollout.md W10.1 and W11.1). A person asks
 * for a reminder by hand; these rules say who it reaches and why a household
 * is left out, with the automatic reminders' own words and rules:
 *
 *   Dues (`planDuesRemindNow`): a household is the member its charges bill (or,
 *   with no member, the charge's unit). It is reminded of its open charges
 *   with something remaining, minus
 *     - a charge with a bank payment on its way (spec-payments-exact §3),
 *     - a charge whose home's paid-ahead credit has not posted (PB.A),
 *     - everything while QuickBooks leads (spec-quickbooks Decided 12),
 *     - anyone already reminded of that charge today (a hand reminder or the
 *       tick's, read from `hoa_reminder_log` on the community's clock).
 *   Recipients are the tick's (`duesRecipients`: billed member, owners, a
 *   representative with billing on, tenants only with the rule's `tenants`).
 *   The stage words follow the oldest charge: past due, due today, or due on.
 *
 *   Meetings (`planMeetingRemindNow`): the meeting's audience, as the tick
 *   reads it, minus anyone already reminded of it today; only a published,
 *   scheduled meeting still ahead.
 *
 * The key is the tick's shape with a `now.<day>` anchor, so a hand reminder
 * never takes the tick's key (the scheduled stage still goes out) and two hand
 * reminders on one day collide on the log's UNIQUE key.
 *
 * Pure: no Vue, no Directus, no H3.
 */
import { fromAbsolute, toCalendarDate, toZoned } from "@internationalized/date";
import {
  daysBetween,
  duesRecipients,
  formatDay,
  formatMoney,
  formatTime,
  formatWhen,
  instant,
  localDay,
  memberClock,
  reminderClock,
  zoneGroup,
  reminderKey,
  type ChargeInput,
  type ReminderClock,
  type MeetingInput,
  type Reminder,
  type ReminderLine,
} from "./rules";
import type { ResolvedReminderSettings } from "./settings";

const ALL: Reminder["channels"] = ["bell", "push", "email"];

/** Why a household (or a meeting) got no reminder. */
export type RemindSkipReason = "nothing_owed" | "on_its_way" | "paid_ahead" | "quickbooks" | "no_account" | "reminded_today";

export const REMIND_SKIP_WORDS: Record<RemindSkipReason, string> = {
  nothing_owed: "Nothing is owed",
  on_its_way: "A bank payment is on its way",
  paid_ahead: "Paid ahead: their credit has not posted yet",
  quickbooks: "QuickBooks sends this community's reminders",
  no_account: "No one in the household has an app account",
  reminded_today: "Already reminded today",
};

/** The community's calendar day of `asOf`, as `YYYYMMDD`. */
export function localDayAnchor(asOf: Date, timeZone: string): string {
  const d = toCalendarDate(fromAbsolute(asOf.getTime(), timeZone));
  return `${d.year}${String(d.month).padStart(2, "0")}${String(d.day).padStart(2, "0")}`;
}

/** The instant the community's day of `asOf` began: the "today" a dedupe reads the log from. */
export function startOfLocalDay(asOf: Date, timeZone: string): Date {
  return toZoned(toCalendarDate(fromAbsolute(asOf.getTime(), timeZone)), timeZone).toDate();
}

/** `entity|recipient`: how the log's rows from today are looked up. */
export const loggedPair = (entityId: string, userId: string) => `${entityId}|${userId}`;

// ── Dues ────────────────────────────────────────────────────────────────────

/** A charge as the remind route reads it: the tick's input, plus its household. */
export interface RemindCharge extends ChargeInput {
  /** The billed `hoa_members` id. */
  memberId: string | null;
  unitId: string | null;
}

export interface DuesRemindInput {
  /** Every charge the asked households or ids name, open or not. */
  charges: readonly RemindCharge[];
  /** Charge ids that have a pending (bank) payment. */
  onTheirWay: ReadonlySet<string>;
  /** Charge ids whose home's paid-ahead credit is waiting to post (PB.A): no notice goes. */
  held?: ReadonlySet<string>;
  quickbooksLeads: boolean;
  /** `loggedPair(chargeId, userId)` of every dues reminder logged today. */
  remindedToday: ReadonlySet<string>;
  org: { timeZone: string; graceDays: number };
  settings: ResolvedReminderSettings;
  asOf: Date;
}

export interface HouseholdPlan {
  /** `m:<member id>`, `u:<unit id>` or `c:<charge id>`. */
  key: string;
  memberId: string | null;
  /** Every asked charge of this household. */
  chargeIds: string[];
  /** The charges the reminder names (open, not on their way). */
  remindedChargeIds: string[];
  /** User ids that get it. */
  recipients: string[];
  outcome: "send" | "skip";
  reason?: RemindSkipReason;
  /** One per (charge, recipient), grouped per recipient. Empty on a skip. */
  reminders: Reminder[];
}

const OPEN_CHARGE = new Set(["active", "partially_paid", "overdue"]);
const STAGE_RANK = { before: 0, due: 1, overdue: 2 } as const;
type DuesStage = keyof typeof STAGE_RANK;

/** Past due once the day is behind, due today on the day, else due on. Grace is the tick's business. */
export function duesStageNow(dueDate: string | null, asOf: Date, timeZone: string): DuesStage {
  const due = localDay(dueDate, timeZone);
  if (!due) return "due";
  const after = daysBetween(due, toCalendarDate(fromAbsolute(asOf.getTime(), timeZone)));
  return after > 0 ? "overdue" : after === 0 ? "due" : "before";
}

const householdKey = (c: RemindCharge) => (c.memberId ? `m:${c.memberId}` : c.unitId ? `u:${c.unitId}` : `c:${c.id}`);

export function planDuesRemindNow(input: DuesRemindInput): HouseholdPlan[] {
  const { org, asOf } = input;
  const tenants = input.settings.rules.dues.tenants;
  const anchor = `now.${localDayAnchor(asOf, org.timeZone)}`;
  const households = new Map<string, RemindCharge[]>();
  for (const c of input.charges) households.set(householdKey(c), [...(households.get(householdKey(c)) ?? []), c]);

  const plans: HouseholdPlan[] = [];
  for (const [key, charges] of households) {
    const plan: HouseholdPlan = {
      key,
      memberId: charges.find((c) => c.memberId)?.memberId ?? null,
      chargeIds: charges.map((c) => c.id),
      remindedChargeIds: [],
      recipients: [],
      outcome: "skip",
      reminders: [],
    };
    plans.push(plan);
    const skip = (reason: RemindSkipReason) => void (plan.reason = reason);

    const owed = charges.filter((c) => OPEN_CHARGE.has(c.status ?? "") && c.amountRemaining > 0);
    if (!owed.length) {
      skip("nothing_owed");
      continue;
    }
    if (input.quickbooksLeads) {
      skip("quickbooks");
      continue;
    }
    const clearing = owed.filter((c) => !input.onTheirWay.has(c.id));
    if (!clearing.length) {
      skip("on_its_way");
      continue;
    }
    const open = clearing.filter((c) => !input.held?.has(c.id));
    if (!open.length) {
      skip("paid_ahead");
      continue;
    }

    // Who gets which charge, minus what they were reminded of today.
    const pairs: Array<{ charge: RemindCharge; userId: string; audience: Reminder["audience"] }> = [];
    let anyone = false;
    for (const c of open) {
      for (const [userId, audience] of duesRecipients(c, tenants)) {
        anyone = true;
        if (!input.remindedToday.has(loggedPair(c.id, userId))) pairs.push({ charge: c, userId, audience });
      }
    }
    if (!anyone) {
      skip("no_account");
      continue;
    }
    if (!pairs.length) {
      skip("reminded_today");
      continue;
    }

    // The oldest charge sets the words for the whole household.
    const stage = pairs
      .map((p) => duesStageNow(p.charge.dueDate, asOf, org.timeZone))
      .reduce((a, b) => (STAGE_RANK[b] > STAGE_RANK[a] ? b : a), "before" as DuesStage);
    for (const { charge: c, userId, audience } of pairs) {
      const due = localDay(c.dueDate, org.timeZone);
      const dueWords = due ? formatDay(due) : "";
      const line: ReminderLine = { label: c.label, amount: formatMoney(c.amountRemaining), due: dueWords };
      plan.reminders.push({
        key: reminderKey("dues", c.id, stage, anchor, userId),
        rule: "dues",
        stage,
        enabled: true,
        entity: { collection: "payment_requests", id: c.id },
        member: userId,
        audience,
        template: "reminder-dues",
        vars: {
          amount: line.amount,
          due: dueWords,
          due_iso: due ? due.toString() : "",
          label: c.label,
          amount_value: String(c.amountRemaining),
        },
        lines: [line],
        urgency: stage === "overdue" ? "high" : stage === "due" ? "normal" : "low",
        channels: ALL,
        essential: true,
        category: "payment",
        group: `dues-now:${key}:${userId}`,
        ...(audience === "billed" && c.memberId ? { billedMember: c.memberId } : {}),
      });
    }
    plan.outcome = "send";
    plan.reason = undefined;
    plan.recipients = [...new Set(pairs.map((p) => p.userId))];
    plan.remindedChargeIds = [...new Set(pairs.map((p) => p.charge.id))];
  }
  return plans;
}

// ── Meetings ────────────────────────────────────────────────────────────────

export type MeetingRemindRefusal = "not_published" | "not_scheduled" | "past";

export const MEETING_REFUSAL_WORDS: Record<MeetingRemindRefusal, string> = {
  not_published: "Residents can't see this meeting yet. Publish it first.",
  not_scheduled: "Only a scheduled meeting can be reminded.",
  past: "This meeting has already started.",
};

export interface MeetingRemindPlan {
  refused?: MeetingRemindRefusal;
  /** Who gets it now. */
  recipients: string[];
  /** In the audience but already reminded today. */
  alreadyReminded: number;
  reminders: Reminder[];
}

/**
 * A meeting's reminder by hand: the "day" reminder's words ("Reminder: Board
 * meeting Thu, Nov 12 at 7:00 PM"), whatever the distance, with every channel.
 */
export function planMeetingRemindNow(
  m: MeetingInput,
  opts: { asOf: Date; timeZone: string; remindedToday: ReadonlySet<string>; memberTimeZones?: Record<string, string> },
): MeetingRemindPlan {
  const none = (refused: MeetingRemindRefusal): MeetingRemindPlan => ({ refused, recipients: [], alreadyReminded: 0, reminders: [] });
  if (!m.published) return none("not_published");
  if (m.status && m.status !== "scheduled") return none("not_scheduled");
  const starts = instant(m.startsAt);
  if (!Number.isFinite(starts) || starts <= opts.asOf.getTime()) return none("past");

  const clock = reminderClock(opts.asOf, opts.timeZone, 0);
  const attachments = (m.attachments ?? []).map((n) => n.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
  // Each person reads the time on their own clock, as the scheduled reminder does.
  const varsFor = (c: ReminderClock) => ({
    title: m.title,
    when: formatWhen(starts, c),
    time: formatTime(starts, c.timeZone, c.ownZone === true),
    date: formatDay(toCalendarDate(fromAbsolute(starts, c.timeZone))),
    location: m.location || "",
    attachments,
  });
  const shared = varsFor(clock);
  const ownVars = (member: string) => {
    const own = memberClock(clock, opts.memberTimeZones, member);
    return own === clock ? shared : varsFor(own);
  };
  const anchor = `now.${localDayAnchor(opts.asOf, opts.timeZone)}`;
  const audience = [...new Set(m.audienceUserIds)];
  const fresh = audience.filter((u) => !opts.remindedToday.has(loggedPair(m.id, u)));
  return {
    recipients: fresh,
    alreadyReminded: audience.length - fresh.length,
    reminders: fresh.map((member) => ({
      key: reminderKey("meeting", m.id, "day", anchor, member),
      rule: "meeting",
      stage: "day",
      enabled: true,
      entity: { collection: "hoa_meetings", id: m.id },
      member,
      audience: "member",
      template: "reminder-meeting",
      vars: ownVars(member),
      urgency: "normal",
      channels: ALL,
      essential: false,
      category: "meeting",
      group: `meeting-now:${m.id}${zoneGroup(memberClock(clock, opts.memberTimeZones, member))}`,
    })),
  };
}
