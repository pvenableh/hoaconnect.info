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
