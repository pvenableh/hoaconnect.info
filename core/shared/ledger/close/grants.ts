/**
 * Oversight grants, read (docs/spec-month-close.md §7; package C.2). Pure.
 *
 * Who may see the books, check a month, sign one off, approve adjusting
 * entries or approve transfers, from the community's `oversight_grants` rows:
 * held by a person (`holder_member`) or by a group (`holder_group`, every
 * current member of the group). Ended rows (`ended_at`) count for nothing.
 * A community with no `oversight_grants` rows at all gets the §7.3 defaults.
 * Another package (Y.3) writes the rows from the settings screen; this only reads.
 */
import { boardTitleToActor } from "../../permissions";

export const OVERSIGHT_GRANTS = ["books_view", "month_check", "month_signoff", "adjust_approve", "transfer_approve"] as const;
export type OversightGrantName = (typeof OVERSIGHT_GRANTS)[number];

type Ref = string | { id?: unknown } | null | undefined;
const idOf = (v: Ref): string | null => (v && typeof v === "object" ? ((v.id as string | undefined) ?? null) : v ? String(v) : null);

export interface GrantRow {
  holder_member?: Ref;
  holder_group?: Ref;
  grant: string;
  ended_at?: string | null;
}
export interface GroupMemberRow {
  group: Ref;
  member: Ref;
  ended_at?: string | null;
}
export interface GroupRow {
  id: string;
  ended_at?: string | null;
}

/** A member of the community, as the grants need them. */
export interface OversightPerson {
  /** `hoa_members` id. */
  memberId: string;
  /** `directus_users` id (checked_by, signed_by and the session are users). */
  userId: string | null;
  /** Current board seat titles (`hoa_board_members.title`), none when not on the board. */
  boardTitles: readonly (string | null | undefined)[];
  /** An active Property Manager membership whose `billing` grant is on. */
  managerWithBilling?: boolean;
}

export interface GrantRows {
  grants: readonly GrantRow[];
  groupMembers?: readonly GroupMemberRow[];
  groups?: readonly GroupRow[];
}

/** A board member is anyone with a current seat; an officer is one of the four offices. Both count for "officer or board member". */
export function isOfficerOrBoard(person: Pick<OversightPerson, "boardTitles">): boolean {
  return person.boardTitles.some((t) => !!boardTitleToActor(t ?? null));
}

/** §7.3 defaults, when the community has no grant rows at all. */
export function defaultGrants(person: OversightPerson): Set<OversightGrantName> {
  const out = new Set<OversightGrantName>();
  if (isOfficerOrBoard(person)) {
    out.add("books_view");
    out.add("month_signoff");
  }
  if (person.boardTitles.includes("treasurer")) {
    out.add("books_view");
    out.add("month_check");
    out.add("month_signoff");
    out.add("adjust_approve");
  }
  if (person.managerWithBilling) {
    out.add("books_view");
    out.add("month_check");
  }
  return out;
}

/** The grants a person holds, from the rows (or the defaults when there are none). */
export function grantsOf(person: OversightPerson, rows: GrantRows): Set<OversightGrantName> {
  if (!rows.grants.length) return defaultGrants(person);
  const endedGroups = new Set((rows.groups ?? []).filter((g) => g.ended_at).map((g) => g.id));
  const myGroups = new Set(
    (rows.groupMembers ?? [])
      .filter((m) => !m.ended_at && idOf(m.member) === person.memberId)
      .map((m) => idOf(m.group))
      .filter((g): g is string => !!g && !endedGroups.has(g)),
  );
  const out = new Set<OversightGrantName>();
  for (const g of rows.grants) {
    if (g.ended_at || !(OVERSIGHT_GRANTS as readonly string[]).includes(g.grant)) continue;
    const member = idOf(g.holder_member);
    const group = idOf(g.holder_group);
    if ((member && member === person.memberId) || (group && myGroups.has(group))) out.add(g.grant as OversightGrantName);
  }
  return out;
}

/** May the holder of these grants do this? Every grant includes "see the books" (§7.1). */
export function canDo(grants: ReadonlySet<OversightGrantName>, grant: OversightGrantName): boolean {
  if (grant === "books_view") return grants.size > 0;
  return grants.has(grant);
}

/** The people (by member id) who hold any of the given grants. Judged per person, never per group (§7.2). */
export function holdersOf(people: readonly OversightPerson[], rows: GrantRows, wanted: readonly OversightGrantName[]): OversightPerson[] {
  return people.filter((p) => {
    const g = grantsOf(p, rows);
    return wanted.some((w) => canDo(g, w));
  });
}
