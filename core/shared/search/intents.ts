/**
 * Quick answers: a typed question that names a stored fact gets the fact
 * (docs/plan-ai-access.md §3.4). No model call, no credits. Every answer is
 * built from the community's own rows, already narrowed by the owning module's
 * rule, and links to the page that holds them.
 *
 * Each intent: its patterns, the module it needs, the reads it needs (`FactKey`,
 * loaded by GET /api/search only when the question matches), and a formatter
 * that returns null when there is nothing true to say.
 *
 * Pure: no Directus, no H3, no clock (callers pass `now`).
 */
import { askDate } from "../ai/ask";
import { creditByMember, OPEN_CHARGE_STATUSES } from "../money/member-balance";
import { countsInBalance, creditRowsFor } from "../quickbooks/owner-view";
import { dueSplit } from "../home/glances";
import { meetingVisibleTo } from "../meetings/audience";
import { featureIsOn } from "../features/feature-state";
import type { SearchViewer } from "./viewer";
import { plainText } from "./terms";
import { fundBalances } from "../funds/balances";
import { coveredFeesFromRows } from "../reporting/covered-fees";
import { monthName } from "../finance/month-totals";
import { summariseMoney } from "../money/summary";
import { localIsoDate, orgTimeZone } from "../org-timezone";
import { canSeeDecision, pastDeadline } from "../decisions/access";

type Row = Record<string, any>;

export type FactKey =
  | "meetings"
  | "charges"
  | "allocations"
  | "terms"
  | "managers"
  | "requests"
  | "announcements"
  | "pastDue"
  | "openRequests"
  | "funds"
  | "fundAllocations"
  | "fundExpenses"
  | "fundTransfers"
  | "fundFeeTransactions"
  | "monthAllocations"
  | "monthCharges"
  | "decisions"
  | "leases"
  | "bills";

/** The rows an answer may be built from. A read that did not run is absent. */
export type SearchFacts = Partial<Record<FactKey, Row[]>> & { org?: Row | null };

export interface Answer {
  intent: IntentId;
  title: string;
  text: string;
  /** Org-relative path. */
  to: string;
  date?: string;
}

export type IntentId =
  | "next_meeting"
  | "latest_minutes"
  | "my_balance"
  | "next_due_date"
  | "monthly_dues"
  | "where_to_pay"
  | "late_fee"
  | "office_holder"
  | "board_members"
  | "manager_contact"
  | "community_address"
  | "file_request"
  | "my_requests"
  | "latest_announcement"
  | "update_profile"
  | "find_documents"
  | "past_due"
  | "open_requests"
  | "fund_balance"
  | "needs_attention"
  | "dues_collected"
  | "next_vote"
  | "leases_expiring"
  | "bills_due";

interface AnswerContext {
  facts: SearchFacts;
  viewer: SearchViewer;
  q: string;
  now: Date;
}

export interface QuickIntent {
  id: IntentId;
  /** A question this intent answers; prompts may send it as typed. */
  example: string;
  patterns: RegExp[];
  /** The org module that must be on. */
  module?: string;
  /**
   * "member": only an active member has this fact (their own rows).
   * "money": every member's charges (admin or `money:read`).
   * "requests": the requests this person works (admin or a request grant).
   * "board": every unit's records (admin or a board seat, as GET /api/hoa/units/records).
   */
  requires?: "member" | "money" | "requests" | "board";
  reads: FactKey[];
  answer: (ctx: AnswerContext) => Omit<Answer, "intent"> | null;
}

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const orgOf = (facts: SearchFacts): Row => facts.org ?? {};
const fullName = (r: Row | null | undefined) => [r?.first_name, r?.last_name].filter(Boolean).join(" ");

/**
 * A stored meeting time as written. A value with no offset is already the
 * community's wall clock; one with an offset is shown in the community's zone.
 */
export function meetingWhen(value: string | null | undefined, timeZone?: string | null): string {
  const v = String(value ?? "");
  const zoned = /(Z|[+-]\d{2}:?\d{2})$/.test(v);
  const at = new Date(zoned ? v : `${v.length === 10 ? `${v}T00:00:00` : v}Z`);
  if (!Number.isFinite(at.getTime())) return "a date to be announced";
  const hasTime = v.length > 10 && !/T00:00(:00)?/.test(v);
  const options: Intl.DateTimeFormatOptions = {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    ...(hasTime ? { hour: "numeric", minute: "2-digit" } : {}),
    timeZone: zoned ? timeZone || "UTC" : "UTC",
  };
  try {
    return new Intl.DateTimeFormat("en-US", options).format(at);
  } catch {
    return new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(at);
  }
}

const visibleMeetingRows = ({ facts, viewer }: AnswerContext) =>
  (facts.meetings ?? []).filter((m) => m.is_published === true && meetingVisibleTo(m, viewer.meeting));

const meetingsPath = (viewer: SearchViewer) => (viewer.admin ? "/admin/meetings" : viewer.meeting.works ? "/manage/meetings" : "/meetings");

/** The caller's open charges that count, and what is owed after their unapplied credit. */
function standing({ facts, now }: AnswerContext) {
  const leads = orgOf(facts).quickbooks_lead === true;
  const open = (facts.charges ?? [])
    .filter((c) => (OPEN_CHARGE_STATUSES as readonly string[]).includes(String(c.status)) && countsInBalance(leads, c))
    .sort((a, b) => String(a.due_date ?? "9999").localeCompare(String(b.due_date ?? "9999")));
  // Due now and billed ahead, split as Home and Payments split them.
  const { dueNow, upcoming } = dueSplit(open as any, now.getTime());
  const credit =
    creditByMember(creditRowsFor(leads, (facts.allocations ?? []) as any[]).map((a: Row) => ({ ...a, member: "me" })) as any).get("me") ?? 0;
  const cents = (n: number) => Math.round(n * 100) / 100;
  return { open, credit, owedNow: Math.max(0, cents(dueNow - credit)), later: cents(upcoming - Math.max(0, credit - dueNow)) };
}

/** A charge's due date has gone by (dates are YYYY-MM-DD, compared as the day in UTC). */
const pastDue = (c: Row, now: Date) => !!c.due_date && String(c.due_date).slice(0, 10) < now.toISOString().slice(0, 10);

const chargeLine = (c: Row, now: Date) =>
  `${c.title || "Charge"} ${money(Number(c.amount_remaining ?? 0))}${
    c.due_date ? (pastDue(c, now) ? `, past due since ${askDate(c.due_date)}` : `, due ${askDate(c.due_date)}`) : ""
  }`;

const OFFICES: Array<{ title: string; label: string; re: RegExp }> = [
  { title: "vice_president", label: "Vice President", re: /vice[\s-]?president|\bvp\b/i },
  { title: "president", label: "President", re: /president/i },
  { title: "treasurer", label: "Treasurer", re: /treasurer/i },
  { title: "secretary", label: "Secretary", re: /secretary/i },

];
const holderName = (t: Row) => fullName(typeof t.hoa_member === "object" ? t.hoa_member : null) || t.holder_name || null;
const officeLabel = (title: unknown) =>
  OFFICES.find((o) => o.title === title)?.label ?? (title === "director" ? "Director" : "Board member");

const OPEN_REQUEST_STATUSES = ["open", "in_progress", "waiting"];

export const INTENTS: QuickIntent[] = [
  {
    id: "next_meeting",
    example: "When is the next meeting?",
    patterns: [/\b(next|upcoming)\b.*\bmeeting\b/i, /\bwhen\b.*\bmeeting\b(?!.*\bminutes\b)/i],
    module: "meetings",
    reads: ["meetings"],
    answer: (ctx) => {
      const type = /\b(annual|special|board)\b/i.exec(ctx.q)?.[1]?.toLowerCase();
      const from = ctx.now.getTime() - 12 * 3_600_000;
      const upcoming = visibleMeetingRows(ctx)
        .filter((m) => m.status !== "canceled" && m.status !== "completed" && Date.parse(m.meeting_date ?? "") >= from)
        .sort((a, b) => Date.parse(a.meeting_date) - Date.parse(b.meeting_date));
      const m = upcoming.find((x) => x.type === type) ?? upcoming[0];
      const to = meetingsPath(ctx.viewer);
      if (!m) return { title: "Next meeting", text: "No upcoming meeting is posted.", to };
      const when = meetingWhen(m.meeting_date, orgOf(ctx.facts).timezone);
      return { title: m.title || "Next meeting", text: [when, m.location].filter(Boolean).join(" · "), to, date: m.meeting_date };
    },
  },
  {
    id: "latest_minutes",
    example: "Where are the latest minutes?",
    patterns: [/\b(latest|last|recent|where|read)\b.*\bminutes\b/i, /\bminutes\b.*\b(last|latest)\b/i],
    module: "meetings",
    reads: ["meetings"],
    answer: (ctx) => {
      const m = visibleMeetingRows(ctx)
        .filter((x) => plainText(x.minutes))
        .sort((a, b) => Date.parse(b.meeting_date ?? "") - Date.parse(a.meeting_date ?? ""))[0];
      if (!m) return null;
      return {
        title: `Minutes: ${m.title || "Meeting"}`,
        text: `Posted for the meeting on ${askDate(m.meeting_date)}.`,
        to: meetingsPath(ctx.viewer),
        date: m.meeting_date,
      };
    },
  },
  {
    id: "my_balance",
    example: "What do I owe?",
    patterns: [
      /\b(what|how much)\b.*\bdo i (still )?owe\b/i,
      /\bdo i owe\b|\bi owe\b/i,
      /\bmy (current )?(balance|account|bill)\b/i,
      /\bam i (late|behind|past due|paid up)\b/i,
    ],
    module: "payments",
    requires: "member",
    reads: ["charges", "allocations"],
    answer: (ctx) => {
      const { open, credit, owedNow, later } = standing(ctx);
      const next = open[0] ? ` ${pastDue(open[0], ctx.now) ? "Oldest" : "Next"}: ${chargeLine(open[0], ctx.now)}.` : "";
      const ahead = later > 0 ? ` ${money(later)} more is billed and due later.` : "";
      const text = owedNow > 0
        ? `You owe ${money(owedNow)} now.${ahead}${next}`
        : later > 0
          ? `Nothing is due now.${ahead}${next}`
          : credit > 0 && !open.length
            ? `You hold a credit of ${money(credit)}.`
            : "Nothing is owed on your account.";
      return { title: "Your balance", text, to: "/payments" };
    },
  },
  {
    id: "next_due_date",
    example: "When are my dues due?",
    patterns: [
      /\bwhen\b.*\b(dues|assessment|payment|fees?)\b.*\bdue\b/i,
      /\bwhen\b.*\b(do|must) i pay\b/i,
      /\b(next|upcoming)\b.*\b(payment|dues|due date)\b/i,
    ],
    module: "payments",
    requires: "member",
    reads: ["charges", "allocations"],
    answer: (ctx) => {
      const { open } = standing(ctx);
      return {
        title: "Your next payment",
        text: open[0] ? `${chargeLine(open[0], ctx.now)}.` : "There is no open charge on your account.",
        to: "/payments",
        ...(open[0]?.due_date ? { date: open[0].due_date } : {}),
      };
    },
  },
  {
    id: "monthly_dues",
    example: "How much are the monthly dues?",
    patterns: [
      /\bhow much\b(?!.*\b(collected|received|came in|brought in|taken in|paid in)\b).*\b(dues|assessments?|monthly fees?|hoa fees?)\b/i,
      /\bwhat (are|is) (the |our )?(monthly )?(dues|hoa fee)\b/i,
    ],
    module: "payments",
    reads: [],
    answer: ({ facts }) => {
      const dues = Number(orgOf(facts).default_monthly_dues ?? 0);
      return dues > 0
        ? { title: "Monthly dues", text: `The community's standard monthly dues are ${money(dues)}. Your own charges are under Payments.`, to: "/payments" }
        : null;
    },
  },
  {
    id: "where_to_pay",
    example: "Where do I pay my dues?",
    patterns: [/\b(where|how)\b.*\bpay\b(?!.*\blate\b)/i],
    module: "payments",
    reads: [],
    answer: ({ facts }) => ({
      title: "How to pay",
      text: plainText(orgOf(facts).payment_instructions) || "Your charges and the ways to pay them are under Payments.",
      to: "/payments",
    }),
  },
  {
    id: "late_fee",
    example: "What is the late fee?",
    patterns: [/\blate (fee|charge|penalty)\b/i, /\bif i pay late\b/i, /\bgrace period\b/i],
    module: "payments",
    reads: [],
    answer: ({ facts }) => {
      const org = orgOf(facts);
      const amount = Number(org.late_fee_amount ?? 0);
      if (org.late_fee_enabled !== true || !(amount > 0)) return null;
      const fee = org.late_fee_kind === "percent" ? `${amount}% of the charge` : money(amount);
      const grace = Number(org.payment_grace_period_days ?? 0);
      return { title: "Late fee", text: `The late fee is ${fee}${grace > 0 ? `, after a ${grace}-day grace period` : ""}.`, to: "/payments" };
    },
  },
  {
    id: "office_holder",
    example: "Who is the board president?",
    patterns: [/\bwho\b.*\b(president|vp|treasurer|secretary)\b/i],
    module: "board",
    reads: ["terms"],
    answer: ({ facts, q }) => {
      const office = OFFICES.find((o) => o.re.test(q));
      if (!office) return null;
      const names = (facts.terms ?? []).filter((t) => t.title === office.title).map(holderName).filter(Boolean);
      return names.length ? { title: office.label, text: names.join(", "), to: "/board" } : null;
    },
  },
  {
    id: "board_members",
    example: "Who is on the board?",
    patterns: [/\bwho\b.*\b(on|is|are)\b.*\bboard\b(?!\s+meeting)/i, /\bboard (members|of directors)\b/i],
    module: "board",
    reads: ["terms"],
    answer: ({ facts, q }) => {
      // One office asked for is the office_holder answer alone.
      if (OFFICES.some((o) => o.re.test(q))) return null;
      const list = (facts.terms ?? []).flatMap((t) => (holderName(t) ? [`${holderName(t)} (${officeLabel(t.title)})`] : []));
      return list.length ? { title: "The board", text: list.join(", "), to: "/board" } : null;
    },
  },
  {
    id: "manager_contact",
    example: "Who do I contact about a problem?",
    patterns: [
      /\b(property manager|management company|the manager)\b/i,
      /\bwho (do|can|should) i (contact|call|email|talk to)\b/i,
      /\bcontact (the )?(office|hoa|association|management)\b/i,
    ],
    reads: ["managers"],
    answer: ({ facts }) => {
      const org = orgOf(facts);
      const people = (facts.managers ?? [])
        .flatMap((m) => (fullName(m) ? [m.manager_title ? `${fullName(m)}, ${m.manager_title}` : fullName(m)] : []));
      const reach = [org.phone, org.email].filter(Boolean);
      const text = [...people, ...reach].join(" · ");
      return text ? { title: people.length ? "Property manager" : "Contact the community", text, to: "/requests" } : null;
    },
  },
  {
    id: "community_address",
    example: "What is the community's address?",
    patterns: [/\b(address)\b.*\b(community|association|hoa|building|office)\b/i, /\b(community|association|hoa|office)('s)? (mailing )?address\b/i],
    reads: [],
    answer: ({ facts }) => {
      const org = orgOf(facts);
      const address = [org.street_address, org.city, [org.state, org.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
      return address ? { title: "Address", text: address, to: "/" } : null;
    },
  },
  {
    id: "file_request",
    example: "How do I file a maintenance request?",
    patterns: [
      /\b(how|where)\b.*\b(file|submit|make|report|put in|open)\b.*\b(request|repair|maintenance|violation|issue|problem|complaint)\b/i,
      /\b(report|request) (a |an )?(leak|repair|violation|problem|issue|maintenance)\b/i,
    ],
    module: "requests",
    reads: [],
    answer: () => ({
      title: "File a request",
      text: "Open Requests and choose New request. You can follow its status there.",
      to: "/requests?ask=1",
    }),
  },
  {
    id: "my_requests",
    example: "What is the status of my requests?",
    patterns: [/\bmy (open )?(requests?|tickets?|work orders?)\b/i, /\bstatus of my\b.*\b(request|repair|ticket)\b/i],
    module: "requests",
    requires: "member",
    reads: ["requests"],
    answer: ({ facts, viewer }) => {
      const mine = (facts.requests ?? []).filter((r) => String(r.submitted_by?.id ?? r.submitted_by) === viewer.userId);
      const open = mine.filter((r) => !["resolved", "closed", "completed", "rejected", "canceled"].includes(String(r.status)));
      const text = open.length
        ? `${open.length} open. Latest: ${open[0]!.title || "Request"} (${String(open[0]!.status ?? "").replace(/_/g, " ")}).`
        : "You have no open requests.";
      return { title: "Your requests", text, to: "/requests" };
    },
  },
  {
    id: "latest_announcement",
    example: "What was the latest announcement?",
    patterns: [/\b(latest|last|recent|newest)\b.*\b(announcement|newsletter|notice|news)\b/i, /\bany news\b/i],
    module: "email",
    reads: ["announcements"],
    answer: ({ facts }) => {
      const a = facts.announcements?.[0];
      return a
        ? {
            title: a.subject || "Announcement",
            text: `Sent ${askDate(a.sent_at)}.`,
            to: `/announcements/email/${encodeURIComponent(String(a.web_slug || a.id))}`,
            date: a.sent_at,
          }
        : null;
    },
  },
  {
    id: "update_profile",
    example: "How do I register my vehicle?",
    patterns: [
      /\b(update|change|add|edit|register)\b.*\bmy\b.*\b(phone|email|address|vehicle|car|pet|dog|cat|contact)\b/i,
      /\bregister (a |an )?(pet|dog|cat|vehicle|car)\b/i,
    ],
    requires: "member",
    reads: [],
    answer: () => ({
      title: "Your household",
      text: "Your contact details, vehicles and pets are on your profile. Changes go to the office to approve.",
      to: "/profile",
    }),
  },
  {
    id: "find_documents",
    example: "Where are the governing documents?",
    patterns: [/\bwhere\b.*\b(documents?|by-?laws|cc&?rs|declaration|governing)\b/i],
    module: "documents",
    reads: [],
    answer: () => ({ title: "Documents", text: "Published community documents are in Documents.", to: "/documents" }),
  },
  {
    id: "past_due",
    example: "Who is past due?",
    patterns: [
      /\b(who|which (units?|owners?|members?|homes?)|how many)\b.*\b(past due|overdue|delinquent|behind)\b/i,
      /\b(past due|overdue|delinquen(t|cy))\b.*\b(units?|owners?|accounts?|list|report|total)\b/i,
    ],
    module: "payments",
    requires: "money",
    reads: ["pastDue"],
    answer: ({ facts, now }) => {
      const leads = orgOf(facts).quickbooks_lead === true;
      const today = now.toISOString().slice(0, 10);
      const late = (facts.pastDue ?? []).filter(
        (c) =>
          (OPEN_CHARGE_STATUSES as readonly string[]).includes(String(c.status)) &&
          String(c.due_date ?? "9999") < today &&
          Number(c.amount_remaining ?? 0) > 0 &&
          countsInBalance(leads, c),
      );
      const who = new Map<string, { name: string; owed: number }>();
      for (const c of late) {
        const m = typeof c.member === "object" ? c.member : null;
        const key = String(c.unit?.id ?? c.unit ?? m?.id ?? c.member);
        const name = c.unit?.unit_number ? `Unit ${c.unit.unit_number}` : fullName(m) || "A member";
        const row = who.get(key) ?? { name, owed: 0 };
        row.owed += Number(c.amount_remaining ?? 0);
        who.set(key, row);
      }
      const rows = [...who.values()].sort((a, b) => b.owed - a.owed);
      const total = rows.reduce((n, r) => n + r.owed, 0);
      const text = rows.length
        ? `${rows.length} ${rows.length === 1 ? "account is" : "accounts are"} past due, ${money(total)} in all. ${rows
            .slice(0, 3)
            .map((r) => `${r.name} ${money(r.owed)}`)
            .join("; ")}${rows.length > 3 ? `; and ${rows.length - 3} more` : ""}.`
        : "No account is past due.";
      return { title: "Past due", text, to: "/admin/payments?tab=charges" };
    },
  },
  {
    id: "open_requests",
    example: "Which requests are open?",
    patterns: [
      /\b(which|what|how many|any|list)\b.*\b(requests?|tickets?|work orders?|violations?)\b.*\b(open|outstanding|pending|unresolved|waiting)\b/i,
      /\b(open|outstanding|pending|unresolved)\b\s+(maintenance )?(requests?|tickets?|work orders?|violations?)\b/i,
    ],
    module: "requests",
    requires: "requests",
    reads: ["openRequests"],
    answer: ({ facts, viewer, q }) => {
      // "Which violations are open?" is the violations alone.
      const violations = /\bviolations?\b/i.test(q) && !/\b(requests?|tickets?|work orders?)\b/i.test(q);
      const open = (facts.openRequests ?? []).filter(
        (r) =>
          OPEN_REQUEST_STATUSES.includes(String(r.status)) &&
          (viewer.requests === "all" || r.type === "violation") &&
          (!violations || r.type === "violation"),
      );
      const text = open.length
        ? `${open.length} open: ${open
            .slice(0, 4)
            .map((r) => `${r.title || "Request"} (${String(r.status ?? "").replace(/_/g, " ")})`)
            .join("; ")}${open.length > 4 ? `; and ${open.length - 4} more` : ""}.`
        : violations
          ? "No violation is open."
          : "No request is open.";
      const to = viewer.admin ? "/admin/requests" : "/manage/inquiries";
      return { title: violations ? "Open violations" : "Open requests", text, to };
    },
  },
  {
    id: "fund_balance",
    example: "What is in the reserve fund?",
    patterns: [
      /\b(reserves?|operating|special assessment)\b.*\bfunds?\b/i,
      /\bfund balances?\b/i,
      /\bhow much\b.*\b(in|is) (the |our )?(reserves?|operating|funds?)\b/i,
    ],
    module: "funds",
    requires: "money",
    reads: ["funds", "fundAllocations", "fundExpenses", "fundTransfers", "fundFeeTransactions"],
    answer: ({ facts, q }) => {
      const balances = fundBalances({
        funds: (facts.funds ?? []) as any,
        allocations: (facts.fundAllocations ?? []) as any,
        expenses: (facts.fundExpenses ?? []) as any,
        transfers: (facts.fundTransfers ?? []) as any,
        // Online payment fees the community covered (D-4): Operating's money out.
        coveredFees: coveredFeesFromRows(facts.fundFeeTransactions),
      }).filter((b) => b.status === "active");
      const kind = /\breserves?\b/i.test(q) ? "reserve" : /\boperating\b/i.test(q) ? "operating" : /special assessment/i.test(q) ? "special_assessment" : null;
      const named = kind ? balances.filter((b) => b.kind === kind) : balances;
      const label = (b: (typeof balances)[number]) => b.name || "A fund";
      const line = (b: (typeof balances)[number]) =>
        `${label(b)} holds ${money(b.balance)}${b.target != null ? ` (${Math.round((b.progress ?? 0) * 100)}% of its ${money(b.target)} target)` : ""}`;
      const to = "/admin/payments?tab=reports";
      if (!balances.length) return null;
      if (kind && !named.length) {
        const what = kind === "reserve" ? "reserve" : kind === "operating" ? "operating" : "special assessment";
        return { title: "Funds", text: `No ${what} fund is set up. ${balances.map(line).join("; ")}.`, to };
      }
      return { title: named.length === 1 ? label(named[0]!) : "Fund balances", text: `${named.map(line).join("; ")}.`, to };
    },
  },
  {
    // "What needs the board's attention?": the open requests and the past due
    // accounts together, each only for a caller its own intent allows.
    id: "needs_attention",
    example: "What needs the board's attention?",
    patterns: [
      /\b(needs?|requires?|deserves?)\b.*\battention\b/i,
      /\bon (the board'?s|our|my) (plate|desk|list)\b/i,
      /\bwhat should (i|we|the board) (work on|look at|handle|deal with)\b/i,
    ],
    reads: ["openRequests", "pastDue"],
    answer: (ctx) => {
      const { viewer, facts } = ctx;
      const part = (id: IntentId, may: boolean, module: string) => {
        if (!may || !featureIsOn(facts.org, module)) return null;
        return INTENTS.find((i) => i.id === id)!.answer(ctx);
      };
      const requests = part("open_requests", viewer.requests !== null, "requests");
      const late = part("past_due", viewer.money, "payments");
      if (!requests && !late) return null;
      // "No request is open." and "No account is past due." are left out of the list.
      const some = (a: typeof requests) => !!a && !a.text.startsWith("No ");
      const parts = [some(requests) && `Requests: ${requests!.text}`, some(late) && `Past due: ${late!.text}`].filter(Boolean);
      const to = (some(requests) ? requests : some(late) ? late : requests ?? late)!.to;
      return { title: "Needs attention", text: parts.length ? parts.join(" ") : "Nothing is waiting: no open request and no past due account.", to };
    },
  },
  {
    // Money in this month, as the Money hub counts it (summariseMoney).
    id: "dues_collected",
    example: "How much in dues was collected this month?",
    patterns: [
      /\b(collected|received|came in|brought in|taken in)\b.*\b(this|the) month\b/i,
      /\bhow much\b.*\b(dues|payments?|money|assessments?)\b.*\b(collected|received|came in|brought in|paid in)\b/i,
      /\b(dues|payments?) (collected|received)\b/i,
      /\bcollection rate\b/i,
    ],
    module: "payments",
    requires: "money",
    reads: ["monthAllocations", "monthCharges"],
    answer: ({ facts, now, q }) => {
      // This month only: a question about another period is not answered with this one's figure.
      const months = "january|february|march|april|june|july|august|september|october|november|december";
      if (new RegExp(`\\b(last|previous|past|year|annual|ytd|quarter|${months})\\b`, "i").test(q) && !/\bthis month\b/i.test(q)) return null;
      const org = orgOf(facts);
      const mode = org.stripe_mode === "live" || org.stripe_mode === "test" ? org.stripe_mode : null;
      const money$ = (rows: Row[] | undefined, keys: string[]) =>
        (rows ?? []).map((r) => ({ ...r, ...Object.fromEntries(keys.map((k) => [k, Number(r[k] ?? 0)])) }));
      const idOf = (v: unknown) => (v && typeof v === "object" ? String((v as Row).id ?? "") || null : v ? String(v) : null);
      const s = summariseMoney({
        today: localIsoDate(orgTimeZone(org), now),
        allocations: money$(facts.monthAllocations, ["amount"]).map((a) => ({ ...a, payment_request: idOf(a.payment_request) })) as any,
        charges: money$(facts.monthCharges, ["amount", "amount_remaining"]) as any,
        mode,
      });
      const month = monthName(s.month.key);
      const rate =
        s.rate.percent != null
          ? ` Of the ${money(s.rate.billed)} billed due in ${month.split(" ")[0]}, ${money(s.rate.collected)} is in (${s.rate.percent}%).`
          : "";
      return { title: `Collected in ${month}`, text: `${money(s.collected.amount)} collected so far in ${month}.${rate}`, to: "/admin/payments" };
    },
  },
  {
    // An open poll or ballot the caller may see (the Decisions page's rule).
    id: "next_vote",
    example: "When is the next vote?",
    patterns: [
      /\b(next|upcoming|open|current|any)\b.*\b(votes?|ballots?|polls?|elections?)\b/i,
      /\bwhen\b.*\b(vote|voting|ballot|election)\b/i,
      /\bwhat (are|is) (we|the community|owners) voting on\b/i,
    ],
    module: "polls",
    reads: ["decisions"],
    answer: ({ facts, viewer, now }) => {
      const who = { runs: viewer.admin || viewer.meeting.board, active: viewer.active, residency: viewer.meeting.residency, board: viewer.meeting.board };
      const open = (facts.decisions ?? [])
        .filter((d) => d.status === "open" && !pastDeadline(d as any, now) && canSeeDecision(d as any, who))
        .sort((a, b) => String(a.closes_at ?? "9999").localeCompare(String(b.closes_at ?? "9999")));
      const tz = orgOf(facts).timezone;
      const line = (d: Row) =>
        `${d.title || "A vote"} (${d.kind === "ballot" ? "ballot" : "poll"}), ${d.closes_at ? `closes ${meetingWhen(d.closes_at, tz)}` : "no closing date"}`;
      const text = open.length
        ? `${open.length} open: ${open.slice(0, 3).map(line).join("; ")}${open.length > 3 ? `; and ${open.length - 3} more` : ""}.`
        : "No vote is open right now.";
      return { title: open.length === 1 ? open[0]!.title || "Open vote" : "Open votes", text, to: "/polls", ...(open[0]?.closes_at ? { date: open[0].closes_at } : {}) };
    },
  },
  {
    // Active leases ending in the next 90 days, or past their end and still marked active.
    id: "leases_expiring",
    example: "Which leases are expiring soon?",
    patterns: [
      /\bleases?\b.*\b(expir\w*|end(s|ing)?|renew\w*|up|due)\b/i,
      /\b(expiring|ending|upcoming|renewing)\b.*\bleases?\b/i,
    ],
    module: "leases",
    requires: "board",
    reads: ["leases"],
    answer: ({ facts, now }) => {
      const today = localIsoDate(orgTimeZone(orgOf(facts)), now);
      const until = new Date(Date.parse(`${today}T00:00:00Z`) + 90 * 86_400_000).toISOString().slice(0, 10);
      const ending = (facts.leases ?? [])
        .filter((l) => l.status === "active" && l.end_date && String(l.end_date).slice(0, 10) <= until)
        .sort((a, b) => String(a.end_date).localeCompare(String(b.end_date)));
      const line = (l: Row) => {
        const unit = typeof l.unit === "object" && l.unit?.unit_number ? `Unit ${l.unit.unit_number}` : "A unit";
        const tenant = fullName(typeof l.tenant === "object" ? l.tenant : null);
        const day = String(l.end_date).slice(0, 10);
        return `${unit}${tenant ? ` (${tenant})` : ""} ${day < today ? "ended" : "ends"} ${askDate(day)}`;
      };
      const text = ending.length
        ? `${ending.length} ${ending.length === 1 ? "lease ends" : "leases end"} within 90 days: ${ending.slice(0, 4).map(line).join("; ")}${
            ending.length > 4 ? `; and ${ending.length - 4} more` : ""
          }.`
        : "No active lease ends in the next 90 days.";
      return { title: "Leases ending soon", text, to: "/admin/units" };
    },
  },
  {
    // Bills entered and not yet paid: approved ones are ready to pay, submitted ones wait on approval.
    id: "bills_due",
    example: "Which vendor bills are due?",
    patterns: [
      /\b(vendor|contractor|supplier)s?\b.*\b(bills?|invoices?)\b/i,
      /\b(bills|invoices|payables)\b.*\b(due|owed|unpaid|outstanding|open|to pay|waiting)\b/i,
      /\b(unpaid|outstanding|open)\s+(vendor )?(bills|invoices|expenses)\b/i,
      /\bwho do we owe\b/i,
    ],
    module: "expenses",
    requires: "money",
    reads: ["bills"],
    answer: ({ facts }) => {
      const unpaid = (facts.bills ?? [])
        .filter((b) => b.status === "approved" || b.status === "submitted")
        .sort((a, b) => (a.status === b.status ? String(a.expense_date ?? "9999").localeCompare(String(b.expense_date ?? "9999")) : a.status === "approved" ? -1 : 1));
      const total = unpaid.reduce((n, b) => n + Number(b.amount ?? 0), 0);
      const ready = unpaid.filter((b) => b.status === "approved").length;
      const line = (b: Row) =>
        `${b.vendor || b.title || "A bill"} ${money(Number(b.amount ?? 0))} (${b.status === "approved" ? "approved, to pay" : "waiting on approval"})`;
      const text = unpaid.length
        ? `${unpaid.length} unpaid, ${money(total)} in all; ${ready ? `${ready} approved to pay` : "none approved yet"}. ${unpaid.slice(0, 4).map(line).join("; ")}${
            unpaid.length > 4 ? `; and ${unpaid.length - 4} more` : ""
          }.`
        : "No bill is waiting to be paid.";
      return { title: "Unpaid bills", text, to: "/admin/expenses" };
    },
  },
];


/** The intents a question names, in table order; at most two. */
export function matchIntents(q: string): QuickIntent[] {
  const text = q.trim();
  return INTENTS.filter((i) => i.patterns.some((p) => p.test(text))).slice(0, 2);
}

/** Those of `matched` this caller and community may be answered. */
export function allowedIntents(matched: readonly QuickIntent[], viewer: SearchViewer, org: Row | null | undefined): QuickIntent[] {
  if (!viewer.active && !viewer.admin) return [];
  return matched.filter((i) => {
    if (i.module && !featureIsOn(org, i.module)) return false;
    if (i.requires === "member") return viewer.active;
    if (i.requires === "money") return viewer.money;
    if (i.requires === "requests") return viewer.requests !== null;
    if (i.requires === "board") return viewer.admin || viewer.ledger.isBoard;
    return true;
  });
}

export function resolveAnswers(q: string, facts: SearchFacts, viewer: SearchViewer, now = new Date()): Answer[] {
  return allowedIntents(matchIntents(q), viewer, facts.org).flatMap((intent) => {
    // A read the intent needs did not come back: say nothing rather than "none".
    if (intent.reads.some((k) => !facts[k])) return [];
    const answer = intent.answer({ facts, viewer, q: q.trim(), now });
    return answer ? [{ intent: intent.id, ...answer }] : [];
  });
}
