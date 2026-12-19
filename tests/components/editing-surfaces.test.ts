/**
 * Meeting papers and governing document details show "is editing this too"
 * when another editor is present, and a stale save of the details opens the
 * shared conflict dialog (docs/plan-inbox-and-presence.md §3.1, §3.2). Presence
 * is mocked; no network.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, ref } from "vue";
import { editingLine } from "#core/shared/presence/rules";
import { useSaveConflict, useSaveGuard } from "#core/app/composables/useSaveGuard";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const presence = vi.hoisted(() => ({ calls: [] as any[], others: null as any }));
const gov: Record<string, any> = {};

vi.stubGlobal("useEditingPresence", (...args: any[]) => (presence.calls.push(args), { others: presence.others }));
vi.stubGlobal("useSaveGuard", useSaveGuard);
vi.stubGlobal("useGoverningDocs", () => gov);
vi.stubGlobal("useSaving", () => ({ run: async (f: any) => f(), is: () => false, root: () => {} }));
vi.stubGlobal("toRef", (o: any, k: string) => ({ get value() { return o[k]; } }));
vi.stubGlobal("useDirectusFiles", () => ({ getUrl: () => "" }));
vi.stubGlobal("computed", computed);
vi.stubGlobal("ref", ref);

const { default: DocumentDetails } = await import("../../app/components/Governing/DocumentDetails.vue");
const { default: EditingPresence } = await import("../../app/components/App/EditingPresence.vue");

const dana = [{ id: "u2", name: "Dana Lee", avatar: null }];
const doc = { id: "doc1", status: "draft", title: "Bylaws", date_updated: "2026-12-18T10:00:00Z" };
const open = (props = { document: doc, orgId: "org1" }) =>
  mount(DocumentDetails, { props, shallow: true, global: { config: { warnHandler: () => {} } } });

beforeEach(() => {
  presence.calls.length = 0;
  presence.others = ref([]);
  for (const k of Object.keys(gov)) delete gov[k];
  gov.listDocuments = vi.fn(async () => ({ documents: [] }));
});

describe("the editing line", () => {
  it("is drawn when another editor is present and not otherwise", () => {
    const w = mount(EditingPresence, { props: { others: dana }, global: { stubs: { Avatar: true, AvatarFallback: true, AvatarImage: true } } });
    expect(w.text()).toContain(editingLine(["Dana Lee"]));
    expect(mount(EditingPresence, { props: { others: [] } }).text()).toBe("");
  });
});

describe("document details", () => {
  it("announces editing only once something has changed", async () => {
    const w = open();
    const state = (w.vm as any).$.setupState;
    const [collection, id, active, org] = presence.calls[0];
    expect([collection, id(), org()]).toEqual(["hoa_governing_documents", "doc1", "org1"]);
    expect(active()).toBe(false);
    state.form.title = "Bylaws, restated";
    await flushPromises();
    expect(active()).toBe(true);
  });

  it("sends the loaded stamp, and a stale save opens the shared dialog", async () => {
    const conflict = Object.assign(new Error("changed"), { statusCode: 409, data: { data: { code: "changed", by: "Dana Lee", at: "2026-12-18T10:30:00Z" } } });
    gov.editDocument = vi.fn().mockRejectedValueOnce(conflict).mockResolvedValue({ id: "doc1", changed: true });
    const w = open();
    const state = (w.vm as any).$.setupState;
    state.form.title = "Bylaws, restated";
    const saved = state.save();
    await flushPromises();
    expect(gov.editDocument.mock.calls[0][3]).toEqual({ date_updated: "2026-12-18T10:00:00Z" });
    const { pending, choose } = useSaveConflict();
    expect(pending.value).toMatchObject({ by: "Dana Lee" });
    choose("mine");
    await saved;
    expect(gov.editDocument).toHaveBeenCalledTimes(2);
    expect(gov.editDocument.mock.calls[1][3]).toBeUndefined();
    expect(w.emitted("saved")).toBeTruthy();
  });

  it("Review theirs reloads and saves nothing", async () => {
    const conflict = Object.assign(new Error("changed"), { statusCode: 409, data: { data: { code: "changed", by: null, at: null } } });
    gov.editDocument = vi.fn().mockRejectedValue(conflict);
    const w = open();
    const state = (w.vm as any).$.setupState;
    state.form.title = "Mine";
    const saved = state.save();
    await flushPromises();
    useSaveConflict().choose("theirs");
    await saved;
    expect(gov.editDocument).toHaveBeenCalledTimes(1);
    expect(w.emitted("saved")).toHaveLength(1);
  });
});
