/**
 * Who may use the paper wizard (requirePaperWizard, project-access.ts) against
 * the in-memory Directus. Made-up data.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORG, PERSONAS, ev, seed, stubGlobals, uuid, type Db, type Who } from "./__fixtures__/responsibilities-db";
import { boardTitleToActor } from "#core/shared/permissions";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/responsibilities-db")).sdkMock());

const GROUNDS = uuid(31);
const SOCIAL = uuid(32);
const LEAD: Who = { userId: uuid(8), memberId: uuid(18) };
const WHO: Record<string, Who> = {
  admin: PERSONAS.admin,
  "a board seat": PERSONAS.board,
  "a manager with the projects grant": { userId: uuid(6), memberId: uuid(16), grants: { projects: true } },
  "a helper holding projects": { userId: uuid(9), memberId: uuid(19), helps: ["projects"] },
};
const NOT: Record<string, Who> = {
  "a plain member": PERSONAS.owner,
  "a helper of another area": { userId: uuid(9), memberId: uuid(19), helps: ["meetings"] },
  "a manager without the grant": { userId: uuid(6), memberId: uuid(16), grants: { directory: true } },
  "someone outside the community": PERSONAS.outsider,
};

const db = (): Db => ({ ...seed(), hoa_team_members: [{ id: "tm1", organization: ORG, team: GROUNDS, user: LEAD.userId, role: "lead" }] });
const state: { who: Who; db: Db } = { who: PERSONAS.admin, db: db() };
let api: typeof import("#core/server/utils/project-access");

beforeAll(async () => {
  stubGlobals(state);
  vi.stubGlobal("requireAuthenticatedUser", async () => ({ userId: state.who.userId }));
  vi.stubGlobal("requireMembership", async () => {
    if (!state.who.memberId) throw Object.assign(new Error("not a member"), { statusCode: 403 });
  });
  vi.stubGlobal("getBoardSeatActor", async () => boardTitleToActor(state.who.office ?? null));
  api = await import("#core/server/utils/project-access");
});
beforeEach(() => {
  state.db = db();
});

const use = (who: Who, project?: { team: string | null }) => {
  state.who = who;
  return api.requirePaperWizard(ev(), ORG, project);
};

describe("requirePaperWizard", () => {
  it.each(Object.entries(WHO))("lets %s use it on any project", async (_name, who) => {
    for (const project of [undefined, { team: null }, { team: SOCIAL }]) {
      expect(await use(who, project)).toMatchObject({ userId: who.userId, anyProject: true });
    }
  });

  it.each(Object.entries(NOT))("refuses %s", async (_name, who) => {
    await expect(use(who)).rejects.toMatchObject({ statusCode: 403 });
    await expect(use(who, { team: GROUNDS })).rejects.toMatchObject({ statusCode: 403 });
  });

  it("lets a team lead use it for their own team, and for a new project", async () => {
    expect(await use(LEAD)).toEqual({ userId: LEAD.userId, anyProject: false, leadTeamIds: [GROUNDS] });
    expect(await use(LEAD, { team: GROUNDS })).toMatchObject({ anyProject: false });
  });

  it("refuses a lead outside their team", async () => {
    await expect(use(LEAD, { team: SOCIAL })).rejects.toMatchObject({ statusCode: 403 });
    await expect(use(LEAD, { team: null })).rejects.toMatchObject({ statusCode: 403 });
  });

  it("gives a board seat no project write anywhere else", async () => {
    state.who = PERSONAS.board;
    expect(await api.getProjectAccess(ev(), ORG)).toMatchObject({ canWriteAll: false, elevated: false });
    await expect(api.requireProjectsWrite(ev(), ORG, null)).rejects.toMatchObject({ statusCode: 403 });
  });
});
