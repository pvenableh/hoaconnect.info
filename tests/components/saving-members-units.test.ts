/**
 * Adding a person, a board position or a unit, saved once (docs/spec-saving-state.md).
 * These forms had no hold at all: a second press of Add made a second member,
 * a second board term or a second unit. And when the person was added but their
 * home could not be, the form stayed on "add", so pressing it again added them
 * twice: it now goes on as an edit of the person just made.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { onMounted, ref, resolveComponent } from "vue";
import { gate, openScreen } from "../helpers/saving-page";
import { useSaveConflict, useSaveGuard } from "#core/app/composables/useSaveGuard";
const presence: any[][] = [];
vi.stubGlobal("useEditingPresence", (...a: any[]) => (presence.push(a), { others: ref([]) }));
vi.stubGlobal("useSaveGuard", useSaveGuard);

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const creates: Record<string, ReturnType<typeof vi.fn>> = {};
const updates: Record<string, ReturnType<typeof vi.fn>> = {};
const create = (c: string) => (creates[c] ??= vi.fn(async () => ({ id: `new-${c}` })));
const update = (c: string) => (updates[c] ??= vi.fn(async () => ({})));
const assign = vi.fn(async (_o: any): Promise<any> => ({}));
const addUnit = vi.fn(async (): Promise<any> => ({}));
const boardTerm = vi.fn(async (): Promise<any> => ({}));
const items = (c: string) => ({ list: vi.fn(async () => []), create: create(c), update: update(c), remove: vi.fn() });

vi.stubGlobal("$fetch", vi.fn(async (url: string, o?: any) => {
  if (url === "/api/hoa/member-units/assign") return assign(o);
  if (url === "/api/org/board-terms") return boardTerm();
  if (url === "/api/hoa/units/create") return addUnit();
  return { open: [], usage: {} };
}));
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("useDirectusItems", items);
vi.stubGlobal("useDirectusAuth", () => ({ user: ref({ id: "me" }) }));
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn(async () => true) }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => p, navigateToOrg: vi.fn() }));
vi.stubGlobal("useTabQuery", () => ref("members"));
vi.stubGlobal("useRoute", () => ({ query: {}, params: {} }));
vi.stubGlobal("useRouter", () => ({ replace: vi.fn() }));
vi.stubGlobal("useSelectedOrg", async () => ({
  currentOrg: ref({ organization: { id: "org1", name: "Elm Court" } }), selectedOrgId: ref("org1"), isLoading: ref(false),
}));
vi.stubGlobal("useAsyncData", async (_k: unknown, fn: () => Promise<unknown>) => ({
  data: ref(await fn()), refresh: vi.fn(async () => {}), error: ref(null), status: ref("success"), pending: ref(false),
}));
vi.stubGlobal("useMemberEmailStatus", () => ({ statusOf: () => null, refresh: vi.fn() }));
vi.stubGlobal("useRuntimeConfig", () => ({ public: { directusRoleHoaAdmin: "admin", directusRoleMember: "member" } }));
vi.stubGlobal("useDirectMessages", () => ({ startDirectMessage: vi.fn() }));
vi.stubGlobal("useModules", () => ({ isEnabled: () => false }));
vi.stubGlobal("usePhoneLayout", () => ref(false));
vi.stubGlobal("useMediaQuery", () => ref(false));
vi.stubGlobal("useDeskLink", () => ({ copyDeskLink: vi.fn() }));
vi.stubGlobal("useAiContext", () => ({ setContext: vi.fn(), clearContext: vi.fn() }));
vi.stubGlobal("useBoardTerms", async () => ({ data: ref([]), refresh: vi.fn(async () => {}) }));
vi.stubGlobal("useSeoMeta", () => {});
vi.stubGlobal("useCreateIntent", () => {});
vi.stubGlobal("navigateTo", vi.fn());

const { default: MembersPage } = await import("../../app/components/pages/MembersPage.vue");
const { default: BoardTerms } = await import("../../app/components/Members/BoardTerms.vue");
const { default: UnitsPage } = await import("../../app/components/pages/UnitsPage.vue");
const open = (page: any) => openScreen(page);
const submitOf = (w: any, form: string) => w.get(`button[form=${form}]`);

beforeEach(() => {
  document.body.innerHTML = "";
  for (const f of [...Object.values(creates), ...Object.values(updates)]) f.mockClear();
  assign.mockReset().mockResolvedValue({});
});

describe("one press, one record", () => {
  it("adds a member once however often it is pressed, and says Saving… meanwhile", async () => {
    const { w, state } = await open(MembersPage);
    state.showAddModal = true;
    Object.assign(state.form, { first_name: "Maya", last_name: "Chen", email: "maya@x.test" });
    await flushPromises();
    const g = gate({ id: "m9" });
    create("hoa_members").mockImplementationOnce(() => g.wait);
    await w.get("#member-form").trigger("submit");
    await w.get("#member-form").trigger("submit");
    await flushPromises();
    expect(create("hoa_members")).toHaveBeenCalledTimes(1);
    expect(submitOf(w, "member-form").text()).toBe("Saving…");
    g.go();
    await flushPromises();
    expect(w.find("#member-form").exists()).toBe(false);
  });

  it("goes on with the person just added when their home failed", async () => {
    const { w, state } = await open(MembersPage);
    state.showAddModal = true;
    Object.assign(state.form, { first_name: "Maya", last_name: "Chen", email: "maya@x.test", unit: "u1" });
    await flushPromises();
    create("hoa_members").mockResolvedValueOnce({ id: "m9" });
    assign.mockRejectedValueOnce(new Error("no"));
    await w.get("#member-form").trigger("submit");
    await flushPromises();
    expect(w.find("#member-form").exists()).toBe(true);
    await w.get("#member-form").trigger("submit");
    await flushPromises();
    expect(create("hoa_members")).toHaveBeenCalledTimes(1);
    expect(update("hoa_members")).toHaveBeenCalledWith("m9", expect.objectContaining({ first_name: "Maya" }));
    expect(assign.mock.calls.at(-1)![0].body).toMatchObject({ memberId: "m9", unitId: "u1" });
    expect(w.find("#member-form").exists()).toBe(false);
  });

  it("adds a board position once", async () => {
    const { w, state } = await open(BoardTerms, { orgId: "org1" });
    state.showBoardModal = true;
    await flushPromises();
    Object.assign(state.boardForm, { hoa_member: "m1", title: "president" });
    const g = gate({ id: "t1" });
    boardTerm.mockImplementationOnce(() => g.wait);
    await w.get("#board-position-form").trigger("submit");
    await w.get("#board-position-form").trigger("submit");
    await flushPromises();
    expect(boardTerm).toHaveBeenCalledTimes(1);
    g.go();
    await flushPromises();
  });

  it("adds a unit once", async () => {
    const { w, state } = await open(UnitsPage);
    state.showModal = true;
    Object.assign(state.form, { unit_number: "404" });
    await flushPromises();
    const g = gate({ id: "u9" });
    addUnit.mockImplementationOnce(() => g.wait);
    await w.get("#unit-form").trigger("submit");
    await w.get("#unit-form").trigger("submit");
    await flushPromises();
    expect(addUnit).toHaveBeenCalledTimes(1);
    expect(submitOf(w, "unit-form").text()).toBe("Saving…");
    g.go();
    await flushPromises();
  });

  it("a home edit announces presence while its sheet is open, and a stale save opens the shared dialog", async () => {
    const { state } = await open(UnitsPage);
    const [collection, id, active] = presence.at(-1)!;
    expect(collection).toBe("hoa_units");
    expect(active()).toBe(false);
    state.handleEdit({ id: "u1", unit_number: "12", status: "active", voting_weight: null, mailbox: "", date_updated: "2026-12-18T10:00:00Z" });
    await flushPromises();
    expect([active(), id()]).toEqual([true, "u1"]);
    const conflict = Object.assign(new Error("changed"), { statusCode: 409, data: { data: { code: "changed", by: "Dana Lee", at: null } } });
    const $f = (globalThis as any).$fetch as ReturnType<typeof vi.fn>;
    $f.mockClear();
    $f.mockRejectedValueOnce(conflict);
    const saved = state.handleSubmit();
    await flushPromises();
    const [url, o] = $f.mock.calls.find((c) => c[0] === "/api/hoa/units/update")!;
    expect(o.body.expect).toEqual({ date_updated: "2026-12-18T10:00:00Z" });
    expect(useSaveConflict().pending.value).toMatchObject({ by: "Dana Lee" });
    useSaveConflict().choose("mine");
    await saved;
    await flushPromises();
    const sends = $f.mock.calls.filter((c) => c[0] === "/api/hoa/units/update");
    expect(sends).toHaveLength(2);
    expect(sends[1]![1].body.expect).toBeUndefined();
  });
});
