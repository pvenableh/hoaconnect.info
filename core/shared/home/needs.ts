// The home's stack (docs/plan-home-hybrid.md (a)): every source a role reads
// becomes a `NeedItem`, and one pure ranker decides the order. Pure on purpose:
// no Directus, no clock (callers pass `now`), so the order is a unit test.
//
// Tiers, highest first:
//   0 Blocking      broken, or money at risk (billing, an overdue balance, an
//                   approval waiting only on you for over a week)
//   1 Due soon      a date within three days, or past it
//   2 Waiting on you no date pressure
//   3 Soft          worth doing (RSVP, unread, area-queue counts)
//
// Order: tier, then overdue, then soonest due, then oldest, ties to the higher
// hat (`HOME_ROLE_ORDER`). Tier 3 never sits on top while tiers 0 to 2 have
// anything (the tier sort says so), and an admin's or manager's tier-3 item is
// never a card at all: it is listed under See all, and the stack reads caught up.
import { HOME_ROLE_ORDER, type HomeRole } from "./roles";

export type NeedTier = 0 | 1 | 2 | 3;

/** What the card's filled button does. `sheet` opens (never commits); `instant`
 *  completes with Undo; `link` goes to a page. */
export interface NeedVerb {
  label: string;
  kind: "sheet" | "instant" | "link";
  /** Pay, approve, record a payment: never completes on a swipe. */
  money?: boolean;
  /** Decline, cancel, delete: never on a swipe. */
  destructive?: boolean;
}

export interface NeedItem {
  /** Stable identity of the FACT (the stacks' factKey rule): de-dup by it. */
  key: string;
  /** Which adapter made it: the gatherer routes the verb by it. */
  source: string;
  /** Whose responsibility. */
  hat: HomeRole;
  tier: NeedTier;
  /** ISO date or instant the item is due. */
  due?: string | null;
  /** Days it has waited (larger is older). */
  age?: number | null;
  /** Why now: "Due Friday", "Waiting 6 days", "Payment failed". */
  eyebrow: string;
  /** A plain sentence. */
  title: string;
  detail?: string | null;
  verb: NeedVerb;
  /** false for tier 0: it comes back next visit. */
  snoozable: boolean;
  /** Org-relative route for a `link` verb, and for "open it" from See all. */
  route?: string | null;
  /** The source row, for the sheet the verb opens. */
  ref?: unknown;
}

/** The word on a card when a person holds two or more hats. */
export const HAT_LABEL: Record<HomeRole, string> = {
  admin: "Admin",
  manager: "Manager",
  board: "Board",
  team: "Team",
  owner: "Your home",
  tenant: "Your home",
};

const hatRank = (h: HomeRole) => {
  const i = HOME_ROLE_ORDER.indexOf(h);
  return i < 0 ? HOME_ROLE_ORDER.length : i;
};

const at = (v: string | null | undefined) => {
  if (!v) return NaN;
  return Date.parse(v.length === 10 ? `${v}T00:00:00Z` : v);
};

/** Is the item past its due moment? A date-only due counts the whole day. */
export function isNeedOverdue(item: Pick<NeedItem, "due">, now: Date): boolean {
  const t = at(item.due);
  if (!Number.isFinite(t)) return false;
  const end = item.due!.length === 10 ? t + 86_400_000 : t;
  return end <= now.getTime();
}

/** One item per key: the most urgent copy wins (lower tier, then higher hat). */
export function dedupeNeeds(items: readonly NeedItem[]): NeedItem[] {
  const best = new Map<string, NeedItem>();
  for (const it of items) {
    const was = best.get(it.key);
    if (!was || it.tier < was.tier || (it.tier === was.tier && hatRank(it.hat) < hatRank(was.hat))) best.set(it.key, it);
  }
  return [...best.values()];
}

/** The ranked list: de-duplicated, then tier, overdue, soonest due, oldest, hat. */
export function rankNeeds(items: readonly NeedItem[], now: Date): NeedItem[] {
  return dedupeNeeds(items).sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    const ao = isNeedOverdue(a, now) ? 0 : 1;
    const bo = isNeedOverdue(b, now) ? 0 : 1;
    if (ao !== bo) return ao - bo;
    const ad = at(a.due);
    const bd = at(b.due);
    const ah = Number.isFinite(ad);
    const bh = Number.isFinite(bd);
    if (ah && bh && ad !== bd) return ad - bd;
    if (ah !== bh) return ah ? -1 : 1;
    const aa = a.age ?? -1;
    const ba = b.age ?? -1;
    if (aa !== ba) return ba - aa;
    return hatRank(a.hat) - hatRank(b.hat);
  });
}

/** An admin's or manager's soft item is listed, never dealt as a card. */
export const isListOnly = (item: Pick<NeedItem, "tier" | "hat">) => item.tier === 3 && (item.hat === "admin" || item.hat === "manager");

/**
 * Split a ranked list into the cards (the stack) and the soft rows that only
 * See all shows. The stack being empty is "caught up".
 */
export function splitNeeds(ranked: readonly NeedItem[]): { cards: NeedItem[]; listOnly: NeedItem[] } {
  const cards: NeedItem[] = [];
  const listOnly: NeedItem[] = [];
  for (const it of ranked) (isListOnly(it) ? listOnly : cards).push(it);
  return { cards, listOnly };
}

export interface NeedGroup {
  hat: HomeRole;
  label: string;
  items: NeedItem[];
}

/** See all for a multi-hat person: by hat, in role order, rank kept inside. Owner
 *  and tenant share "Your home". */
export function groupNeedsByHat(ranked: readonly NeedItem[]): NeedGroup[] {
  const groups = new Map<string, NeedGroup>();
  for (const hat of HOME_ROLE_ORDER) {
    for (const it of ranked) {
      if (it.hat !== hat) continue;
      const label = HAT_LABEL[hat];
      const g = groups.get(label) ?? { hat, label, items: [] };
      g.items.push(it);
      groups.set(label, g);
    }
  }
  return [...groups.values()];
}

/** The hat word shows only for a person with two or more hats (owner and tenant read as one). */
export function showsHatWord(roles: readonly HomeRole[]): boolean {
  return new Set(roles.map((r) => HAT_LABEL[r])).size > 1;
}

const HAT_NOUN: Record<HomeRole, string> = {
  admin: "Admin",
  manager: "Manager",
  board: "Board member",
  team: "Team",
  owner: "Owner",
  tenant: "Tenant",
};

/**
 * The line under the greeting, only with two or more hats: "Owner, unit 214 ·
 * Board member". `unit` names the residency's home; `managerTitle` replaces
 * "Manager" when the hat carries one.
 */
export function hatsLine(roles: readonly HomeRole[], o: { unit?: string | null; managerTitle?: string | null } = {}): string | null {
  if (roles.length < 2) return null;
  return roles
    .map((r) => {
      if ((r === "owner" || r === "tenant") && o.unit) return `${HAT_NOUN[r]}, unit ${o.unit}`;
      if (r === "manager" && o.managerTitle) return o.managerTitle;
      return HAT_NOUN[r];
    })
    .join(" · ");
}

/* ---- Caught up ---------------------------------------------------------- */

export interface CaughtUpFacts {
  /** Open requests moving with the team (admin). */
  openRequests?: number | null;
  /** Median hours to finish this month (manager). */
  medianHours?: number | null;
  /** Dollars owed past due across the community (board). */
  pastDue?: number | null;
  /** Open tasks due next week (team). */
  dueNextWeek?: number | null;
  /** The person's next dues (owner). */
  nextDues?: { amount: number; date: string } | null;
}

export interface CaughtUpLine {
  line: string;
  second?: string;
}

const money = (n: number) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const longDay = (d: string) =>
  new Date(d.length === 10 ? `${d}T00:00:00Z` : d).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

/** The caught-up card's sentence, in the widest hat's words. */
export function caughtUpLine(roles: readonly HomeRole[], facts: CaughtUpFacts = {}): CaughtUpLine {
  const top = HOME_ROLE_ORDER.find((r) => roles.includes(r));
  switch (top) {
    case "admin": {
      const n = facts.openRequests ?? 0;
      return n > 0
        ? { line: "You're all caught up.", second: `${n} request${n === 1 ? " is" : "s are"} moving with your team.` }
        : { line: "You're all caught up." };
    }
    case "manager":
      return facts.medianHours != null && facts.medianHours > 0
        ? { line: "Your queue is clear.", second: `Median ${Math.round(facts.medianHours)} h to finish this month.` }
        : { line: "Your queue is clear." };
    case "board":
      if (facts.pastDue == null) return { line: "Nothing needs the board right now." };
      return {
        line: "Nothing needs the board right now.",
        second: facts.pastDue > 0 ? `Owners owe ${money(facts.pastDue)} past due.` : "Every account is current.",
      };
    case "team": {
      const n = facts.dueNextWeek ?? 0;
      return n > 0
        ? { line: "No tasks are waiting on you.", second: `${n} ${n === 1 ? "is" : "are"} due next week.` }
        : { line: "No tasks are waiting on you." };
    }
    case "owner":
      return facts.nextDues
        ? { line: "You're all set.", second: `Next dues: ${money(facts.nextDues.amount)} on ${longDay(facts.nextDues.date)}.` }
        : { line: "You're all set." };
    case "tenant":
      return { line: "You're all set.", second: "If something in your home needs fixing, report it." };
    default:
      return { line: "You're all set." };
  }
}

/* ---- The caught-up card's one plan suggestion (admins only) ------------ */

export interface PlanSuggestion {
  key: "forms" | "ai" | "payments";
  line: string;
  action: string;
  path: string;
}

/** At most one, for an admin, when the stack is empty: the first thing the plan lacks. */
export function planSuggestion(
  roles: readonly HomeRole[],
  has: { forms?: boolean; ai?: boolean; payments?: boolean },
): PlanSuggestion | null {
  if (!roles.includes("admin")) return null;
  if (has.forms === false)
    return { key: "forms", line: "Collect signatures online with Forms to sign — on Plus.", action: "See plans", path: "/admin/settings/organization?tab=subscription" };
  if (has.payments === false)
    return { key: "payments", line: "Let owners pay dues online.", action: "Turn on payments", path: "/admin/settings/organization?tab=payments" };
  if (has.ai === false)
    return { key: "ai", line: "Get a weekly briefing from your assistant.", action: "See plans", path: "/admin/settings/organization?tab=subscription" };
  return null;
}
