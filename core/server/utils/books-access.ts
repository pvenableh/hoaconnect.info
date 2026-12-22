/**
 * Who may see the books (docs/spec-month-close.md §7; package Y.3), from rows a route already read.
 *
 * An admin always may. Everyone else needs the `books_view` grant (every grant implies it), held by
 * them or by a group, or by the §7.3 defaults while the community has no grant rows: every board
 * member, the treasurer, and a manager with the billing grant. A board member whose grants the board
 * ended is refused here even though their seat shows them more elsewhere.
 *
 * `hidePrivate` is true for a holder with no seat, no admin hat and no manager hat (an accountant, an
 * adviser who is an owner): they see owners by name, unit and balance only (spec §7.1).
 */
import type { H3Event } from "h3";
import { canDo, grantsOf, isOfficerOrBoard, type GrantRows, type OversightGrantName, type OversightPerson } from "#core/shared/ledger/close/grants";
import { privateDetailsHidden } from "#core/shared/ledger/close/oversight-settings";
import { isCurrentBoardTerm } from "#core/shared/roles/role-context";
import type { ReadSpec } from "./directus-graphql";
import { orgHatsFrom } from "./money-access";

const idOf = (v: unknown): string | null => (v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null);

/** The three reads to put in the route's first batch. */
export const oversightSpecs = (orgId: string): Record<string, ReadSpec> => ({
  grantRows: { collection: "oversight_grants", filter: { organization: { _eq: orgId } }, fields: ["holder_member", "holder_group", "grant", "ended_at"], limit: -1 },
  groupMemberRows: { collection: "oversight_group_members", filter: { organization: { _eq: orgId } }, fields: ["group", "member", "ended_at"], limit: -1 },
  groupRows: { collection: "oversight_groups", filter: { organization: { _eq: orgId } }, fields: ["id", "ended_at"], limit: -1 },
});

export interface BooksAccess {
  allowed: boolean;
  isAdmin: boolean;
  grants: Set<OversightGrantName>;
  hidePrivate: boolean;
  /** An admin or a current board seat: may change the grants (spec §8). */
  mayManage: boolean;
  userId: string;
}

export async function booksAccessFrom(event: H3Event, members: readonly any[], read: { grantRows?: any[]; groupMemberRows?: any[]; groupRows?: any[] }, today: string): Promise<BooksAccess> {
  const hats = await orgHatsFrom(event, members, []);
  const rows: GrantRows = { grants: read.grantRows ?? [], groupMembers: read.groupMemberRows ?? [], groups: read.groupRows ?? [] };
  const mine = members.filter((m) => m.status === "active" && idOf(m.user) === hats.userId);
  const people: OversightPerson[] = mine.map((m) => ({
    memberId: String(m.id),
    userId: hats.userId,
    boardTitles: ((m.board_member_terms ?? []) as any[]).filter((t) => t && typeof t === "object" && isCurrentBoardTerm(t, today)).map((t) => t.title ?? null),
    managerWithBilling: !!hats.managerGrants && hats.managerGrants.billing === true,
  }));
  const grants = new Set<OversightGrantName>(people.flatMap((p) => [...grantsOf(p, rows)]));
  return {
    allowed: hats.isAdmin || canDo(grants, "books_view"),
    isAdmin: hats.isAdmin,
    grants,
    mayManage: hats.isAdmin || people.some((p) => isOfficerOrBoard(p)),
    hidePrivate: privateDetailsHidden({ isAdmin: hats.isAdmin, isManager: !!hats.managerGrants, officerOrBoard: people.some((p) => isOfficerOrBoard(p)) }),
    userId: hats.userId,
  };
}
