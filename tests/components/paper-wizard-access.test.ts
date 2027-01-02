/** Who is offered the paper wizard (app/components/projects/paper-wizard-access.ts): the same people requirePaperWizard admits. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { effectScope, ref } from "vue";

const who = { admin: false, board: false, areas: [] as string[], lead: false, modules: ["projects", "vendors", "expenses"], enter: false };
const list = vi.fn(async () => [{ team: { id: "t1", name: "Grounds" } }]);
vi.stubGlobal("useCurrentDomainAccess", () => ({ isAdminOfCurrentDomain: ref(who.admin), isBoardMemberOfCurrentDomain: ref(who.board), canWorkArea: (a: string) => who.areas.includes(a) }));
vi.stubGlobal("useCapabilities", () => ({ can: () => who.enter, is: () => who.lead, load: vi.fn() }));
vi.stubGlobal("useAiAccess", () => ({ can: () => true }));
vi.stubGlobal("useModules", () => ({ isEnabled: (m: string) => who.modules.includes(m) }));
vi.stubGlobal("useUserSession", () => ({ user: ref({ id: "u1" }) }));
vi.stubGlobal("useScreenOrgId", () => ref("o1"));
vi.stubGlobal("useDirectusItems", () => ({ list }));
const { usePaperWizardAccess } = await import("../../app/components/projects/paper-wizard-access");

async function of(o: Partial<typeof who>) {
  Object.assign(who, { admin: false, board: false, areas: [], lead: false, enter: false, modules: ["projects", "vendors", "expenses"] }, o);
  const a = effectScope().run(() => usePaperWizardAccess())!;
  await flushPromises();
  return { may: a.may.value, t1: a.mayOn("t1"), t2: a.mayOn("t2"), none: a.mayOn(null), picks: a.picksVendor.value };
}
beforeEach(() => void list.mockClear());

describe("usePaperWizardAccess", () => {
  it.each([["an admin", { admin: true }], ["a board seat", { board: true }], ["anyone holding projects", { areas: ["projects"] }]])("offers it to %s on any project, reading no teams", async (_, o) => {
    expect(await of(o)).toMatchObject({ may: true, t1: true, t2: true, none: true });
    expect(list).not.toHaveBeenCalled();
  });
  it("offers a team lead their own team's projects only", async () => {
    expect(await of({ lead: true })).toMatchObject({ may: true, t1: true, t2: false, none: false, picks: false });
  });
  it("offers a member or a helper elsewhere nothing, and nobody where vendors or projects are off", async () => {
    for (const o of [{}, { areas: ["documents"] }, { admin: true, modules: ["projects"] }, { lead: true, modules: ["vendors"] }]) expect(await of(o)).toMatchObject({ may: false, t1: false });
  });
  it("searches the vendor directory only for those who may", async () => {
    expect((await of({ admin: true })).picks).toBe(true);
    expect((await of({ board: true })).picks).toBe(false);
    expect((await of({ board: true, enter: true })).picks).toBe(true);
    expect((await of({ admin: true, modules: ["projects", "vendors"] })).picks).toBe(false);
  });
});
