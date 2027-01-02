/**
 * The community's members with a login, and which steps each can open: the
 * rules of getProjectAccess, readsOwnProject and staffStep, asked of everyone
 * at once. Each person is judged by access-snapshot.ts, as the routes judge
 * the caller, so this cannot drift from what the pages let them see.
 */
import { accessRoles, adminFrom, boardSeatActorFrom, helperAreasFrom, managerGrantsFrom, type AccessRoles, type AccessSnapshot } from "#core/server/utils/access-snapshot";
import { readItemsBatch, type BatchSpec } from "#core/server/utils/directus-graphql";
import { requireOrgMembers } from "#core/server/utils/task-links";
import { displayName } from "#core/shared/members/display-name";
import { canOpenStep, type StepPerson } from "#core/shared/projects/step-people";

const idOf = (v: unknown): string | null => (v == null ? null : typeof v === "object" ? idOf((v as { id?: unknown }).id) : String(v));

export type PeopleRows = Record<"people" | "teams" | "restrictions" | "grants", any[]>;

export function stepPeopleSpecs(orgId: string, now = new Date()): Record<keyof PeopleRows, BatchSpec> {
  const iso = now.toISOString();
  const open = (field: string) => ({ _or: [{ [field]: { _null: true } }, { [field]: { _gt: iso } }] });
  return {
    people: {
      collection: "hoa_members",
      filter: { organization: { _eq: orgId }, status: { _eq: "active" }, user: { _nnull: true } },
      fields: [
        "id", "status", "role", "manager_permissions", "first_name", "last_name", "user.id", "user.first_name", "user.last_name",
        "board_member_terms.title", "board_member_terms.status", "board_member_terms.term_start", "board_member_terms.term_end", "board_member_terms.sort",
      ],
      deep: { board_member_terms: { _filter: { status: { _eq: "published" } }, _sort: ["sort"], _limit: -1 } },
      sort: ["first_name", "last_name"],
      limit: -1,
    },
    teams: { collection: "hoa_team_members", filter: { organization: { _eq: orgId } }, fields: ["user", "role", "team.id", "team.status", "team.organization"], limit: -1 },
    restrictions: {
      collection: "hoa_member_restrictions",
      filter: { _and: [{ member: { organization: { _eq: orgId } } }, open("lifted_at"), open("ends_at")] },
      fields: ["member", "starts_at", "ends_at", "lifted_at"],
      limit: -1,
    },
    grants: {
      collection: "hoa_area_grants",
      filter: { _and: [{ organization: { _eq: orgId } }, open("ends_at")] },
      fields: ["id", "organization", "area", "member", "team", "starts_at", "ends_at"],
      limit: -1,
    },
  };
}

/** Those rows as people, by name. `maker`: whoever made the project. */
export function stepPeopleFrom(orgId: string, rows: PeopleRows, maker: string | null, roles: AccessRoles, now = new Date()): StepPerson[] {
  const mine = new Map<string, any[]>();
  for (const m of rows.people) {
    const user = idOf(m.user);
    if (user) mine.set(user, [...(mine.get(user) ?? []), m]);
  }
  return [...mine].map(([id, memberships]) => {
    const s: AccessSnapshot = { userId: id, orgId, mine: memberships, teams: rows.teams.filter((t) => idOf(t.user) === id), restrictions: rows.restrictions, areaGrants: rows.grants };
    const works = adminFrom(s, roles).isAdmin || managerGrantsFrom(s, roles)?.projects === true || s.teams.length > 0 || helperAreasFrom(s, now).includes("projects");
    const seat = !!boardSeatActorFrom(s);
    return { id, name: displayName(memberships[0], memberships[0].user), hidden: works || (seat && id === maker), staff: works || seat };
  });
}

export async function readStepPeople(orgId: string, maker: string | null): Promise<StepPerson[]> {
  return stepPeopleFrom(orgId, (await readItemsBatch({ ...stepPeopleSpecs(orgId) })) as PeopleRows, maker, accessRoles());
}

/**
 * Refuses a choice of someone outside this community (404), or of someone who
 * cannot open the step they would be told of (400). Nothing more is read when
 * any member can open every step named.
 */
export async function requireStepReaders(orgId: string, told: readonly { id: string; staffStep: boolean }[], project: { shown: boolean; maker: string | null }): Promise<void> {
  if (!told.length) return;
  await requireOrgMembers(orgId, told.map((t) => t.id));
  if (project.shown && !told.some((t) => t.staffStep)) return;
  const people = new Map((await readStepPeople(orgId, project.maker)).map((p) => [p.id, p]));
  const can = (t: { id: string; staffStep: boolean }) => {
    const p = people.get(t.id);
    return !!p && canOpenStep(p, { shown: project.shown, staffStep: t.staffStep });
  };
  if (!told.every(can)) {
    throw createError({ statusCode: 400, message: "Someone chosen to be told can't open that step. Choose someone else.", data: { reason: "cannot_open" } });
  }
}
