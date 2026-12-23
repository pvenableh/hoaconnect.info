/**
 * Who can see and check the books: the settings screen's logic (docs/spec-month-close.md §7; package Y.3). Pure.
 *
 * The five grants in plain words, the named sets (§7.3), the diff between what a
 * holder has and what the board chose, and the first write: a community with no
 * grant rows runs on the defaults (grants.ts), so the first change writes every
 * default out as rows first, or the defaults would vanish for everyone else.
 */
import { defaultGrants, grantsOf, isOfficerOrBoard, OVERSIGHT_GRANTS, type GrantRows, type OversightGrantName, type OversightPerson } from "./grants";

export const GRANT_WORDS: Record<OversightGrantName, { label: string; help: string }> = {
  books_view: { label: "See the books", help: "Read the statements, the month checks and the year-end files." },
  month_check: { label: "Check a month", help: "Type the bank's balance and mark a month as checked." },
  month_signoff: { label: "Sign off a month", help: "Sign off a checked month. Never the same person who checked it." },
  adjust_approve: { label: "Approve year-end entries", help: "Enter the year-end adjustments, and approve someone else's." },
  transfer_approve: { label: "Approve transfers", help: "Be one of the two people who approve a move of money between funds." },
};

/** A grant implies "see the books" (spec §7.1): choosing any other turns it on. */
export function withBooksView(grants: readonly string[]): OversightGrantName[] {
  const valid = OVERSIGHT_GRANTS.filter((g) => grants.includes(g));
  return valid.length && !valid.includes("books_view") ? ["books_view", ...valid] : [...valid];
}

export interface NamedSet {
  key: string;
  label: string;
  grants: readonly OversightGrantName[];
  help: string;
}

/** §7.3, as starting points. The optional grants of the accountant and adviser sets are left to the board's switches. */
export const NAMED_SETS: readonly NamedSet[] = [
  { key: "board_member", label: "Board member", grants: ["books_view", "month_signoff"], help: "Sees the books and signs off a month." },
  { key: "treasurer", label: "Treasurer", grants: ["books_view", "month_check", "month_signoff", "adjust_approve"], help: "Checks or signs off a month, never both for the same month." },
  { key: "manager", label: "Manager", grants: ["books_view", "month_check"], help: "Sees the books and checks a month." },
  { key: "accountant", label: "Accountant", grants: ["books_view", "adjust_approve"], help: "Sees the books and does the year-end entries. Sees only name, unit and balance of owners." },
  { key: "adviser", label: "Adviser", grants: ["books_view"], help: "An owner or board member who looks over the books. Sees only name, unit and balance of other owners." },
  { key: "committee", label: "Finance committee", grants: ["books_view", "month_check"], help: "A group that holds these together." },
];

export const setKeyOf = (grants: readonly string[]): string | null => {
  const want = [...grants].sort().join();
  return NAMED_SETS.find((s) => [...s.grants].sort().join() === want)?.key ?? null;
};

export interface GrantChange {
  add: OversightGrantName[];
  end: OversightGrantName[];
}
/** What to write so a holder has exactly `wanted` (each implying see-the-books). */
export function diffHolder(active: readonly string[], wanted: readonly string[]): GrantChange {
  const want = withBooksView(wanted.length ? wanted : []);
  const have = OVERSIGHT_GRANTS.filter((g) => active.includes(g));
  return { add: want.filter((g) => !have.includes(g)), end: have.filter((g) => !want.includes(g)) };
}

/** Rows to write the defaults out, one per person per grant, when a community has none yet. */
export function materializeDefaults(people: readonly OversightPerson[]): { memberId: string; grant: OversightGrantName; preset: string }[] {
  const out: { memberId: string; grant: OversightGrantName; preset: string }[] = [];
  for (const p of people) {
    const g = defaultGrants(p);
    const preset = p.boardTitles.includes("treasurer") ? "treasurer" : p.managerWithBilling && !isOfficerOrBoard(p) ? "manager" : "board_member";
    for (const grant of OVERSIGHT_GRANTS) if (g.has(grant)) out.push({ memberId: p.memberId, grant, preset });
  }
  return out;
}

/**
 * Members' private details (spec §7.1): hidden from anyone who sees the books only
 * through a grant and has no seat, no admin hat and no manager hat. A board member
 * who also holds see-the-books keeps what the board role shows.
 */
export function privateDetailsHidden(who: { isAdmin?: boolean; isManager?: boolean; officerOrBoard: boolean }): boolean {
  return !who.isAdmin && !who.isManager && !who.officerOrBoard;
}

/** What one person holds, for the settings screen. */
export function grantsFor(person: OversightPerson, rows: GrantRows): OversightGrantName[] {
  return OVERSIGHT_GRANTS.filter((g) => grantsOf(person, rows).has(g));
}

export interface GrantHistoryRow {
  grant: string;
  holder_member?: string | null;
  holder_group?: string | null;
  given_by?: string | null;
  given_at?: string | null;
  ended_by?: string | null;
  ended_at?: string | null;
  note?: string | null;
}

const longDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10) : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};

/**
 * A plain line for each time someone was given a right or lost it, newest first (call 37: the rows are the record,
 * `given_by` / `ended_by` say who). The starting choices written out on the first change are one line, not many.
 */
export function grantHistory(
  rows: readonly GrantHistoryRow[],
  names: { member: (id: string) => string; group: (id: string) => string; user: (id: string) => string },
  limit = 30,
): { text: string; at: string }[] {
  const out: { text: string; at: string }[] = [];
  let wroteDefaults = false;
  for (const r of rows) {
    const who = r.holder_member ? names.member(r.holder_member) : r.holder_group ? names.group(r.holder_group) : "Someone";
    const right = GRANT_WORDS[r.grant as OversightGrantName]?.label ?? r.grant;
    if (r.given_at) {
      if (r.note?.startsWith("Default")) {
        if (!wroteDefaults) out.push({ at: r.given_at, text: `${longDate(r.given_at)}: the starting choices were saved as your own, so each change after this is kept.` });
        wroteDefaults = true;
      } else out.push({ at: r.given_at, text: `${longDate(r.given_at)}: ${who} was given "${right}"${r.given_by ? ` by ${names.user(r.given_by)}` : ""}.` });
    }
    if (r.ended_at) out.push({ at: r.ended_at, text: `${longDate(r.ended_at)}: ${who} no longer has "${right}"${r.ended_by ? `, changed by ${names.user(r.ended_by)}` : ""}.` });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}

/**
 * What the Year End screen says about a change nobody present may decide (walk #10). The spec (month-close §7.3) gives
 * the president only "See the books" and "Sign off a month", so a year-end change waits for a holder of "Approve
 * year-end entries": the Treasurer and an accountant by default. The message says who, and where to give it.
 */
export function waitingForApprovalWords(type: "unpaid_bills" | string): string {
  if (type === "unpaid_bills") return 'Waiting for a board member who can "Sign off a month". Every board member can by default.';
  return 'Waiting for someone who can "Approve year-end entries". By default that is the Treasurer or an accountant. The board can give it to another person in Who Can See the Books.';
}

/**
 * What the Year End screen says to someone who holds the right but may not decide this entry (S14: on a small
 * community the treasurer's entry waits for the accountant, who is neither an officer nor a board member, so
 * nobody could approve it and the page did not say whom to ask). The refusal's own words, then where to fix it.
 */
export function holdsRightButRefusedWords(why: string | null): string {
  const lead = why ?? "You can't decide this one.";
  return `${lead} The board can give "Approve year-end entries" to a board member or officer in Who Can See the Books.`;
}
