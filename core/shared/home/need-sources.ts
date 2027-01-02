// The stack's source adapters (docs/plan-home-hybrid.md (a), step 2): each maps
// a row type the app already reads to `NeedItem`s with a tier and a verb. Pure:
// callers pass `now`. The row shapes are structural (the fields read here), so
// shared code does not import app composables.
//
// "Waiting on someone else is not a need": a resident's own open request is a
// tile, never a card, so `fromUpNext` drops request rows.
import { approvalHeadline } from "../money/approval-headline";
import { waitingOnWords, type WaitingPerson } from "../money/waiting-on";
import type { AckNotice } from "./acknowledgments";
import type { HomeTask } from "./board-team-home";
import type { SignForm } from "./forms";
import type { ManagerRequest } from "./manager-home";
import type { NeedItem, NeedTier } from "./needs";
import type { HomeRole } from "./roles";
import type { SetupIssue } from "./setup-health";
import type { TeamQueueRow } from "./team-queue";
import { fromAbsolute, toCalendarDate } from "@internationalized/date";
import { daysBetween, localDay } from "../reminders/rules";
import type { UpNextItem } from "./up-next";

const DAY = 86_400_000;
/** "Due soon" is within this many days, or past. */
export const DUE_SOON_DAYS = 3;
/** An approval that waits only on you this long is blocking. */
export const APPROVAL_STALE_DAYS = 7;
/** A manager's request older than this is past its SLA. */
export const MANAGER_SLA_DAYS = 3;
/** RSVP cards look this far ahead. */
export const RSVP_DAYS = 14;

const parse = (v: string | null | undefined) => (v ? Date.parse(v.length === 10 ? `${v}T00:00:00Z` : v) : NaN);
const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/**
 * Whole days from today to the due day (negative: past). "Today" is the
 * reader's own calendar day, never UTC's: in New York UTC is a day ahead every
 * evening, and a card then read "Overdue 20 days" over "19 days overdue".
 */
export function daysUntil(due: string | null | undefined, now: Date, timeZone = deviceZone()): number | null {
  const day = localDay(due, timeZone);
  if (!day) return null;
  return daysBetween(toCalendarDate(fromAbsolute(now.getTime(), timeZone)), day);
}

/** Days since an instant, never negative. */
export function ageDays(at: string | null | undefined, now: Date): number | null {
  const t = parse(at);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((now.getTime() - t) / DAY));
}

const weekday = (t: number) => new Date(t).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
const shortDay = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "Overdue 3 days", "Due today", "Due tomorrow", "Due Friday", "Due Dec 20". */
export function dueEyebrow(due: string | null | undefined, now: Date, verb = "Due", timeZone = deviceZone()): string {
  const d = daysUntil(due, now, timeZone);
  if (d == null) return "No date";
  if (d < 0) return `Overdue ${plural(-d, "day")}`;
  if (d === 0) return `${verb} today`;
  if (d === 1) return `${verb} tomorrow`;
  const day = localDay(due, timeZone)!;
  const t = Date.UTC(day.year, day.month - 1, day.day);
  return d < 7 ? `${verb} ${weekday(t)}` : `${verb} ${shortDay(t)}`;
}

/** Tier 1 when due within DUE_SOON_DAYS or past it, else 2. */
const dueTier = (due: string | null | undefined, now: Date): NeedTier => {
  const d = daysUntil(due, now);
  return d != null && d <= DUE_SOON_DAYS ? 1 : 2;
};

/**
 * A stored name read mid-sentence: only its first letter drops, and not when the
 * first word is an acronym ("HOA dues"). Months, places and people keep their
 * capitals ("monthly dues — November 2026").
 */
export const midSentence = (name: string) =>
  /^[A-Z][a-z]/.test(name) ? name.charAt(0).toLowerCase() + name.slice(1) : name;

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

/* ---- Owner / tenant: dues, votes, meetings (the Up next rows) ----------- */

/** `timeZone`: the zone the rows were built in (buildUpNext), so both lines of a dues card count the same days. */
export function fromUpNext(rows: readonly UpNextItem[], hat: HomeRole, now: Date, timeZone = deviceZone()): NeedItem[] {
  const out: NeedItem[] = [];
  for (const r of rows) {
    if (r.kind === "dues") {
      const due = new Date(r.at).toISOString().slice(0, 10);
      const d = daysUntil(due, now, timeZone) ?? 0;
      const tier: NeedTier = d < 0 ? 0 : d <= DUE_SOON_DAYS ? 1 : 2;
      const amount = r.title.split(" · ")[0] ?? r.title;
      out.push({
        key: r.key,
        source: "dues",
        hat,
        tier,
        due,
        eyebrow: d < 0 ? `Overdue ${plural(-d, "day")}` : dueEyebrow(due, now, "Due", timeZone),
        title: r.title.includes(" · ") ? `${amount} ${midSentence(r.title.slice(amount.length + 3))}` : r.title,
        detail: r.sub,
        verb: r.payable === false ? { label: "How to pay", kind: "link" } : { label: `Pay ${amount.replace(/\.00$/, "")}`, kind: "sheet", money: true },
        snoozable: tier !== 0,
        route: r.route,
        ref: r,
      });
    } else if (r.kind === "poll") {
      const closes = new Date(r.at).toISOString();
      const left = (r.at - now.getTime()) / DAY;
      out.push({
        key: r.key,
        source: "poll",
        hat,
        tier: left <= DUE_SOON_DAYS ? 1 : 2,
        due: closes,
        eyebrow: r.sub,
        title: r.title.replace(/^Vote: /, "Vote on "),
        verb: { label: "Vote", kind: "sheet" },
        snoozable: true,
        route: r.route,
        ref: r,
      });
    } else if (r.kind === "meeting") {
      if (r.at - now.getTime() > RSVP_DAYS * DAY) continue;
      out.push({
        key: r.key,
        source: "meeting",
        hat,
        tier: 3,
        due: new Date(r.at).toISOString(),
        eyebrow: r.sub,
        title: `${r.title} — will you come?`,
        verb: { label: "RSVP", kind: "sheet" },
        snoozable: true,
        route: r.route,
        ref: r,
      });
    }
    // kind "request": the person's own request waits on someone else; a tile, not a card.
  }
  return out;
}

/* ---- Board / admin: money approvals ------------------------------------ */

export interface ApprovalRowLike {
  id: string;
  kind: string;
  progress?: string | null;
  canDecide: boolean;
  waiting_on: WaitingPerson[];
  subject: any;
  date_created?: string | null;
}

export function fromApprovals(rows: readonly ApprovalRowLike[], hat: HomeRole, viewerId: string | null | undefined, now: Date): NeedItem[] {
  return rows
    .filter((a) => a.canDecide)
    .map((a) => {
      const age = ageDays(a.date_created, now);
      const onlyYou = !!viewerId && a.waiting_on.length === 1 && a.waiting_on[0]!.userId === viewerId;
      const stale = onlyYou && (age ?? 0) > APPROVAL_STALE_DAYS;
      const amount = Number(a.subject?.amount);
      const detail = [
        Number.isFinite(amount) && a.subject?.amount != null ? money(amount) : null,
        a.waiting_on.length ? `waiting on ${waitingOnWords(a.waiting_on, viewerId)}` : a.progress,
      ]
        .filter(Boolean)
        .join(" · ");
      return {
        key: `approval:${a.id}`,
        source: "approval",
        hat,
        tier: stale ? 0 : 2,
        age,
        eyebrow: stale ? `Waiting on you ${plural(age ?? 0, "day")}` : age ? `Waiting ${plural(age, "day")}` : "Waiting on you",
        title: approvalHeadline(a.kind as any, a.subject),
        detail: detail || null,
        verb: { label: "Review & approve", kind: "sheet", money: true },
        snoozable: !stale,
        route: "/approvals",
        ref: a,
      } satisfies NeedItem;
    });
}

/* ---- Residents: notices to acknowledge, forms to sign ------------------ */

export function fromAcknowledgments(notices: readonly AckNotice[], hat: HomeRole, now: Date): NeedItem[] {
  return notices.map((n) => ({
    key: `ack:${n.id}`,
    source: "acknowledge",
    hat,
    tier: dueTier(n.ack_due, now),
    due: n.ack_due ?? null,
    eyebrow: n.ack_due ? dueEyebrow(n.ack_due, now) : "Please acknowledge",
    title: `Acknowledge: ${n.title || "Notice"}`,
    verb: { label: "Acknowledge", kind: "instant" },
    snoozable: true,
    route: "/announcements",
    ref: n,
  }));
}

export function fromForms(forms: readonly SignForm[], hat: HomeRole, now: Date): NeedItem[] {
  return forms.map((f) => ({
    key: `form:${f.id}`,
    source: "sign",
    hat,
    tier: dueTier(f.due_date, now),
    due: f.due_date ?? null,
    eyebrow: f.due_date ? dueEyebrow(f.due_date, now) : "Needs your signature",
    title: `Sign the ${f.title || "form"}`,
    verb: { label: "Sign", kind: "sheet" },
    snoozable: true,
    route: null,
    ref: f,
  }));
}

/* ---- Admin / board: who has not acknowledged or signed ----------------- */

export interface TrackedLike {
  id: string;
  title: string;
  due: string | null;
  missing: number;
  reached?: number;
}

/** Tracking rows become cards only when due within three days and people are missing. */
export function fromTracking(rows: readonly TrackedLike[], what: "ack" | "form", hat: HomeRole, now: Date): NeedItem[] {
  return rows
    .filter((r) => r.missing > 0 && r.due && (daysUntil(r.due, now) ?? 99) <= DUE_SOON_DAYS)
    .map((r) => ({
      key: `${what}-track:${r.id}`,
      source: `${what}-tracking`,
      hat,
      tier: 1 as const,
      due: r.due,
      eyebrow: dueEyebrow(r.due, now),
      title: `${r.title}: ${plural(r.missing, "household")} ${what === "ack" ? "haven't acknowledged" : "haven't signed"}`,
      detail: r.reached ? `${r.reached - r.missing} of ${r.reached} have` : null,
      // Opens the who-has-not sheet the tracking lists already have; forms have no page of their own.
      verb: { label: "See who", kind: "sheet" as const },
      snoozable: true,
      route: what === "ack" ? "/admin/announcements" : null,
      ref: r,
    }));
}

/* ---- Admin / board: vendor contracts about to renew or end --------------- */

export interface ContractDueLike {
  id: string;
  vendorId: string;
  vendor: string;
  title: string;
  stage: "soon" | "opens" | "closing" | "missed" | "ends";
  due: string;
  /** It carries on by itself after that day. */
  renews: boolean;
  line: string;
}

/** The last days to give notice are tier 1; the rest wait without pressure. It opens the vendor. */
export function fromContracts(rows: readonly ContractDueLike[], hat: HomeRole, now: Date): NeedItem[] {
  return rows.map((c) => ({
    key: `contract:${c.id}:${c.stage}`,
    source: "contract",
    hat,
    tier: c.stage === "closing" ? (1 as const) : (2 as const),
    due: c.due,
    eyebrow: dueEyebrow(c.due, now, c.stage !== "missed" && c.stage !== "ends" ? "Give notice by" : c.renews ? "Renews after" : "Ends"),
    title: `${c.vendor}: ${c.title}`,
    detail: c.line,
    verb: { label: "Open contract", kind: "link" as const },
    snoozable: true,
    route: `/admin/vendors/${c.vendorId}`,
    ref: c,
  }));
}

/* ---- Admin / board: project dates coming up or late -------------------- */

export interface ProjectDateLike {
  id: string;
  projectId: string;
  project: string;
  title: string;
  kind: string | null;
  /** The step's first day, or for a late one its last. */
  date: string;
  late: boolean;
}

const PROJECT_VERBS: Record<string, string> = { start: "Starts", payment: "Pay by", finish: "Ends", warranty: "Warranty ends", notice: "Give notice by" };

/** Late ones and those within a few days are tier 1. It opens the project. */
export function fromProjectDates(rows: readonly ProjectDateLike[], hat: HomeRole, now: Date): NeedItem[] {
  return rows.map((r) => ({
    key: `project-date:${r.id}`,
    source: "project-date",
    hat,
    tier: r.late ? (1 as const) : dueTier(r.date, now),
    due: r.date,
    eyebrow: dueEyebrow(r.date, now, PROJECT_VERBS[r.kind ?? ""] ?? "Due"),
    title: `${r.project}: ${r.title}`,
    detail: r.late ? "Not marked done" : null,
    verb: { label: "Open project", kind: "link" as const },
    snoozable: true,
    route: `/projects/${r.projectId}`,
    ref: r,
  }));
}

/* ---- Team: my tasks, my area's queue ----------------------------------- */

export function fromTasks(tasks: readonly (HomeTask & { area?: string | null })[], hat: HomeRole, now: Date): NeedItem[] {
  return tasks
    .filter((t) => t.status !== "completed")
    .map((t) => ({
      key: `task:${t.id}`,
      source: "task",
      hat,
      tier: dueTier(t.due_date, now),
      due: t.due_date ?? null,
      eyebrow: dueEyebrow(t.due_date, now),
      title: t.title || "Task",
      detail: t.area ?? null,
      verb: { label: "Mark done", kind: "instant" as const },
      snoozable: true,
      route: "/tasks",
      ref: t,
    }));
}

export function fromTeamQueue(rows: readonly TeamQueueRow[], hat: HomeRole): NeedItem[] {
  return rows
    .filter((r) => r.count > 0)
    .map((r) => ({
      key: `area:${r.area}`,
      source: "area-queue",
      hat,
      tier: 3 as const,
      eyebrow: "In your area",
      title: `${r.text} waiting`,
      detail: r.label,
      verb: { label: "Open", kind: "link" as const },
      snoozable: true,
      route: r.path,
      ref: r,
    }));
}

/* ---- Manager: the delegated queue -------------------------------------- */

export function fromManagerQueue(rows: readonly (ManagerRequest & { communityName?: string | null })[], hat: HomeRole, now: Date): NeedItem[] {
  return rows.map((r) => {
    const age = ageDays(r.date_created, now) ?? 0;
    const late = age > MANAGER_SLA_DAYS;
    const who =
      r.assigned_to && typeof r.assigned_to === "object"
        ? [r.assigned_to.first_name, r.assigned_to.last_name].filter(Boolean).join(" ") || "assigned"
        : r.assigned_to
          ? "assigned"
          : "unassigned";
    return {
      key: `request:${r.id}`,
      source: "manager-request",
      hat,
      tier: late ? 1 : 2,
      age,
      eyebrow: late ? `Past SLA · ${plural(age, "day")}` : age ? `Waiting ${plural(age, "day")}` : "New today",
      title: r.title || "Request",
      detail: [r.communityName, who].filter(Boolean).join(" · "),
      verb: { label: "Reply", kind: "sheet" },
      snoozable: true,
      route: `/manage/inquiries`,
      ref: r,
    } satisfies NeedItem;
  });
}

/* ---- Admin: setup health, with the billing rule ------------------------ */

const ISSUE_VERB: Record<SetupIssue["key"], string> = { plan: "Fix billing", site: "Verify domain", payouts: "Finish payouts" };

/**
 * Billing (a failed payment, a lapsed plan, a trial ending within a week) and
 * payouts that are off while payments are on are tier 0 and cannot be snoozed.
 * A trial with 8 to 14 days left (`trialDaysLeft`, which setupIssues does not
 * report) is tier 2. Anything else (a custom domain) is tier 2.
 */
export function fromSetupIssues(issues: readonly SetupIssue[], opts: { trialDaysLeft?: number | null } = {}): NeedItem[] {
  const out: NeedItem[] = issues.map((i) => {
    const blocking = i.key === "plan" || i.key === "payouts";
    const failed = i.key === "plan" && /payment failed/i.test(i.detail);
    // The eyebrow is the kind and how pressing it is; the sentence is said once,
    // as the title (payouts, domain) or as the detail under a plan action.
    const planTitle = failed ? "Update the card on file" : /trial/i.test(i.detail) ? "Choose a plan" : "Set up billing";
    return {
      key: `setup:${i.key}`,
      source: "setup",
      hat: "admin" as const,
      tier: blocking ? 0 : 2,
      eyebrow: `${i.label} · ${i.tone === "bad" ? "Action needed" : blocking ? "Needs setup" : "When you can"}`,
      title: i.key === "plan" ? planTitle : i.detail,
      detail: i.key === "plan" ? i.detail : undefined,
      verb: { label: failed ? "Update card" : i.key === "plan" && /trial/i.test(i.detail) ? "Choose a plan" : ISSUE_VERB[i.key], kind: "link" as const },
      snoozable: !blocking,
      route: i.path,
      ref: i,
    };
  });
  const left = opts.trialDaysLeft;
  if (left != null && left > 7 && left <= 14 && !issues.some((i) => i.key === "plan"))
    out.push({
      key: "setup:plan",
      source: "setup",
      hat: "admin",
      tier: 2,
      eyebrow: `Trial ends in ${left} days`,
      title: "Choose a plan",
      verb: { label: "Choose a plan", kind: "link" },
      snoozable: true,
      route: "/admin/settings/organization?tab=subscription",
    });
  return out;
}

/* ---- Admin: the stacks' Decide and Do ---------------------------------- */

export interface StackItemLike {
  key: string;
  factKey: string;
  pile: "decide" | "do" | "know";
  kind: "proposal" | "notice" | "channel" | "headline";
  title: string;
  sub: string;
  route?: string;
  routeLabel?: string;
  action?: { date_created?: string | null } | null;
  notice?: { id?: string | null; entityId?: string | null; priority?: string | null } | null;
  channel?: { count: number } | null;
}

/**
 * Decide (proposals, notices with a proposed action) are tier 2 sheets: the
 * proposal's own detail holds Propose, which bills, so nothing here does.
 * Do notices are tier 2 links (tier 1 when the notice is urgent); unread
 * channels are tier 3. Know goes to What's new, not the stack.
 */
export function fromStackItems(items: readonly StackItemLike[], hat: HomeRole, now: Date): NeedItem[] {
  const out: NeedItem[] = [];
  for (const s of items) {
    if (s.pile === "know") continue;
    if (s.kind === "channel") {
      out.push({
        key: s.factKey,
        source: "unread",
        hat,
        tier: 3,
        eyebrow: "Unread",
        title: s.title,
        detail: s.sub,
        verb: { label: "Open", kind: "link" },
        snoozable: true,
        route: s.route ?? null,
        ref: s,
      });
      continue;
    }
    if (s.pile === "decide") {
      out.push({
        key: s.factKey,
        source: s.kind === "proposal" ? "proposal" : "notice-proposal",
        hat,
        tier: 2,
        age: ageDays(s.action?.date_created, now),
        eyebrow: "Proposed by your assistant",
        title: s.title,
        detail: s.sub,
        verb: { label: "Review", kind: "sheet" },
        snoozable: true,
        route: s.route ?? "/admin/ai",
        ref: s,
      });
      continue;
    }
    const urgent = s.notice?.priority === "urgent" || s.notice?.priority === "high";
    out.push({
      key: s.factKey,
      source: "notice",
      hat,
      tier: urgent ? 1 : 2,
      eyebrow: urgent ? "Needs attention" : "Worth a look",
      title: s.title,
      detail: s.sub,
      verb: { label: s.routeLabel || "Open", kind: "link" },
      snoozable: true,
      route: s.route ?? null,
      ref: s,
    });
  }
  return rollUpNoticeFamilies(out);
}

/**
 * A notice about one record, as its kind: "invoice-overdue-<id>" is of kind
 * "invoice-overdue". Null for a notice that is not about a single record.
 */
export function noticeFamily(n: { id?: string | null; entityId?: string | null } | null | undefined): string | null {
  const id = n?.id ?? "";
  const entity = n?.entityId ?? "";
  if (!id || !entity || !id.endsWith(`-${entity}`)) return null;
  return id.slice(0, -(entity.length + 1)) || null;
}

/**
 * How a roll-up of a known kind reads. No count: the Do pile is capped
 * (useStackItems, 12) before it gets here, so the number would be wrong; the
 * Past due tile carries the real one.
 */
const FAMILY_TITLE: Record<string, string> = {
  "invoice-overdue": "Overdue charges to follow up",
};

/**
 * Two or more Do notices of the same kind (one per overdue charge, say) are one
 * job: one card, not one each, so "1 of N" counts things to do rather than
 * rows. It keeps the most pressing one's place, tier and route; the rest go
 * with it (Later and Done act on the card).
 */
export function rollUpNoticeFamilies(items: readonly NeedItem[]): NeedItem[] {
  const families = new Map<string, NeedItem[]>();
  for (const it of items) {
    if (it.source !== "notice") continue;
    const fam = noticeFamily((it.ref as StackItemLike | undefined)?.notice);
    if (fam) families.set(fam, [...(families.get(fam) ?? []), it]);
  }
  const out: NeedItem[] = [];
  const done = new Set<string>();
  for (const it of items) {
    const fam = it.source === "notice" ? noticeFamily((it.ref as StackItemLike | undefined)?.notice) : null;
    const group = fam ? families.get(fam)! : null;
    if (!fam || !group || group.length < 2) {
      out.push(it);
      continue;
    }
    if (done.has(fam)) continue;
    done.add(fam);
    const lead = group.find((g) => g.tier === Math.min(...group.map((x) => x.tier))) ?? group[0]!;
    const title = FAMILY_TITLE[fam];
    out.push({
      ...lead,
      key: `notices:${fam}`,
      title: title ?? lead.title,
      detail: title ? `Starting with ${lead.title}` : "And others like it",
      ref: { ...(lead.ref as object), group },
    });
  }
  return out;
}

/** Unread conversations for anyone: tier 3, list only for admin and manager. */
export function fromUnread(channels: readonly { id: string; name: string; count: number; route: string }[], hat: HomeRole): NeedItem[] {
  return channels
    .filter((c) => c.count > 0)
    .map((c) => ({
      key: `chan:${c.id}`,
      source: "unread",
      hat,
      tier: 3 as const,
      eyebrow: "Unread",
      title: c.name,
      detail: `${plural(c.count, "unread message")}`,
      verb: { label: "Open", kind: "link" as const },
      snoozable: true,
      route: c.route,
      ref: c,
    }));
}
