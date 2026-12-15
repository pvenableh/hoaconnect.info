/**
 * Saving a meeting (docs/spec-saving-state.md). The meeting is made first and
 * its attendees, decks and files after it, so a later step that failed left the
 * form on "Create": pressing it again made a second meeting. It now goes on as
 * an edit of the one just made, adds nobody twice, and a file that didn't
 * attach stays picked with the sheet open.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { ref, resolveComponent } from "vue";
import { gate, openScreen } from "../helpers/saving-page";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }) }));

const calls: { url: string; method: string; body?: any }[] = [];
let answer: (url: string, method: string) => any;
vi.stubGlobal("$fetch", vi.fn(async (url: string, o?: any) => {
  const method = o?.method ?? "GET";
  if (method !== "GET") calls.push({ url, method, body: o?.body });
  const a = answer(url, method);
  if (a !== undefined) return a;
  return method === "GET" ? { meetings: [], members: [], boardTerms: [] } : {};
}));
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("usePhoneLayout", () => ref(false));
vi.stubGlobal("useDeskLink", () => ({ copyDeskLink: vi.fn() }));
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn(async () => true) }));
vi.stubGlobal("useNotifyEvent", () => ({ announce: vi.fn() }));
vi.stubGlobal("useCurrentDomainAccess", () => ({ isAdminOfCurrentDomain: ref(true), canWorkArea: () => true }));
vi.stubGlobal("useModules", () => ({ modules: ref({}) }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => p }));
vi.stubGlobal("useBoardroomMinutes", () => ({ refresh: vi.fn(), list: ref([]), loading: ref(false) }));
vi.stubGlobal("useTabQuery", () => ref("meetings"));
vi.stubGlobal("usePresentationsBase", () => ({ editor: (id: string) => id }));
vi.stubGlobal("useSelectedOrg", async () => ({ currentOrg: ref({ organization: { id: "org1", name: "Elm Court" } }), selectedOrgId: ref("org1") }));
vi.stubGlobal("useAsyncData", async (_k: string, fn: () => Promise<unknown>) => ({ data: ref(await fn()), refresh: vi.fn(async () => {}) }));
vi.stubGlobal("useCreateIntent", () => {});
vi.stubGlobal("useAiContext", () => ({ setContext: vi.fn(), clearContext: vi.fn() }));
vi.stubGlobal("refreshNuxtData", vi.fn());

const { default: MeetingsAdminPage } = await import("../../app/components/pages/MeetingsAdminPage.vue");

const made = () => calls.filter((c) => c.url === "/api/org/meetings" && c.method === "POST");
async function openNew() {
  const s = await openScreen(MeetingsAdminPage);
  s.state.showModal = true;
  Object.assign(s.state.form, { title: "Budget night" });
  await flushPromises();
  return { ...s, save: async () => (await s.w.get("#meeting-form").trigger("submit"), await flushPromises()) };
}

beforeEach(() => {
  document.body.innerHTML = "";
  calls.length = 0;
  answer = (url, method) => (url === "/api/org/meetings" && method === "POST" ? { meeting: { id: "m9" } } : undefined);
});

describe("saving a meeting", () => {
  it("makes one meeting from a double press", async () => {
    const g = gate({ meeting: { id: "m9" } });
    answer = (url, method) => (url === "/api/org/meetings" && method === "POST" ? g.wait : undefined);
    const { w } = await openNew();
    await w.get("#meeting-form").trigger("submit");
    await w.get("#meeting-form").trigger("submit");
    await flushPromises();
    expect(made()).toHaveLength(1);
    expect(w.get("button[form=meeting-form]").text()).toBe("Saving…");
    g.go();
    await flushPromises();
    expect(w.find("#meeting-form").exists()).toBe(false);
  });

  it("goes on with the meeting just made when its attendees failed", async () => {
    let down = true;
    answer = (url, method) => {
      if (url === "/api/org/meetings" && method === "POST") return { meeting: { id: "m9" } };
      if (url === "/api/org/meetings/m9/attendees") {
        if (down) throw new Error("down");
        return { created: ["a1"] };
      }
    };
    const { w, state, save } = await openNew();
    state.formAttendees = [{ hoa_member: "p1", board_term: null, role_at_meeting: null, is_board_member: false, attendance: "invited" }];
    await save();
    expect(w.find("#meeting-form").exists()).toBe(true);
    down = false;
    await save();
    expect(made()).toHaveLength(1);
    expect(calls.some((c) => c.url === "/api/org/meetings/m9" && c.method === "PATCH")).toBe(true);
    expect(w.find("#meeting-form").exists()).toBe(false);
  });

  it("adds nobody twice when a step after the attendees failed", async () => {
    let down = true;
    answer = (url, method) => {
      if (url === "/api/org/meetings" && method === "POST") return { meeting: { id: "m9" } };
      if (url.endsWith("/attendees")) return { created: ["a1"] };
      if (url.endsWith("/presentations") && down) throw new Error("down");
    };
    const { state, save } = await openNew();
    state.formAttendees = [{ hoa_member: "p1", board_term: null, role_at_meeting: null, is_board_member: false, attendance: "invited" }];
    state.formDecks = [{ id: "d1", title: "Deck" }];
    await save();
    down = false;
    await save();
    expect(calls.filter((c) => c.url.endsWith("/attendees"))).toHaveLength(1);
  });

  it("keeps the sheet open with the file that didn't attach", async () => {
    answer = (url, method) => {
      if (url === "/api/org/meetings" && method === "POST") return { meeting: { id: "m9" } };
      if (url.endsWith("/attachments")) throw new Error("too big");
    };
    const { w, state, save } = await openNew();
    state.pendingFiles = [new File(["x"], "agenda.pdf", { type: "application/pdf" })];
    await save();
    expect(w.find("#meeting-form").exists()).toBe(true);
    expect(w.text()).toContain("agenda.pdf");
    await save();
    expect(made()).toHaveLength(1);
  });
});
