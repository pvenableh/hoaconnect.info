/**
 * Deleting, renaming and adding from the list screens (docs/spec-saving-state.md).
 * A delete dialog stayed pressable: a second press reported a failure although
 * the delete had worked, and closing it half-way left the deleted row listed.
 * A refused name (a new page, a renamed file) was thrown away with its editor.
 * One bad file in an upload lost the ones that had already gone up.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { defineComponent, h, onMounted, reactive, ref, resolveComponent, shallowRef } from "vue";
import { gate, openScreen, pass } from "../helpers/saving-page";
import { droppedRequest } from "../helpers/request-errors";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), loading: vi.fn(() => 1) }) }));
const { toast } = await import("vue-sonner");
const { pageErrorOf } = await import("#core/app/composables/usePages");
const errors = () => vi.mocked(toast.error).mock.calls.map((c) => String(c[0]));

let docs: any[] = [];
let templates: any[] = [];
let files: any[] = [];
let email: any = null;
const update = vi.fn(async (_id: string, _d: any): Promise<any> => ({}));
const remove = vi.fn(async (_id: string): Promise<any> => ({}));
const deleteEmail = vi.fn(async (_id: string): Promise<any> => ({}));
const removeTemplate = vi.fn(async (_id: string): Promise<any> => ({}));
const createPage = vi.fn(async (_d: any): Promise<any> => ({ page: { slug: "garage" } }));
const navigateTo = vi.fn();
const storage = {
  ensure: vi.fn(async () => ({ rootId: "root", access: { canManage: true, canBrowseLibrary: true }, map: {} })),
  list: vi.fn(async () => ({ mode: "folder", folderId: "root", isRoot: true, breadcrumb: [], folders: [], files: [...files] })),
  getMeter: vi.fn(async () => null),
  deleteFile: vi.fn(async (_id: string): Promise<any> => {}),
  upload: vi.fn(async (_f: File, _o: any): Promise<any> => ({})),
  getUrl: (id: string) => id,
};
const deckState = reactive<any>({ deck: null, slides: [], upload: null });
const patch = vi.fn(async (_d: any): Promise<any> => {});

// `prompt` as the real dialog answers it: the write runs first, and a refusal keeps the text.
let typed = "";
let kept: string | null = null;
const prompt = vi.fn(async (o: any) => {
  if (!o.save) return typed;
  try {
    await o.save(typed);
    return typed;
  } catch {
    kept = typed;
    return null;
  }
});
const alert = vi.fn(async (_o: any) => {});

const g: Record<string, unknown> = {
  onMounted,
  resolveComponent,
  shallowRef,
  navigateTo,
  useState: () => ref("org1"),
  useRoute: () => ({ path: "/elm/admin/pages", params: {}, query: {} }),
  useRuntimeConfig: () => ({ public: { directusUrl: "https://cms" } }),
  useHead: () => {},
  useSeoMeta: () => {},
  usePhoneLayout: () => ref(false),
  useCreateIntent: () => {},
  useTabQuery: () => ref("files"),
  useConfirm: () => ({ confirm: vi.fn(async () => true), prompt, alert }),
  usePublishDocuments: () => ({ publish: vi.fn(async () => false), publishing: ref(false) }),
  useOrgNavigation: () => ({ buildOrgPath: (p: string) => p, navigateToOrg: vi.fn() }),
  useCommsBase: () => ({ managed: ref(false), base: ref("/c"), path: (s = "") => `/c${s}` }),
  useSelectedOrg: async () => ({ selectedOrgId: ref("org1"), currentOrg: ref({ organization: { id: "org1", name: "Elm Court", folder: "root" } }), isLoading: ref(false) }),
  useDirectusItems: (c: string) => ({ list: vi.fn(async () => (c === "hoa_documents" ? [...docs] : [])), update, remove }),
  useDirectusFiles: () => ({ getAuthUrl: (id: string) => id, moveToFolder: vi.fn() }),
  useDirectusFolders: () => ({ list: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn() }),
  useEmailTemplates: () => ({ listForOrg: async () => [...templates], isOwnedBy: () => true, remove: removeTemplate }),
  useEmailSystem: () => ({
    listEmails: async () => ({ emails: email ? [email] : [], pagination: { page: 1, totalPages: 1 }, counts: {} }),
    getEmail: async () => ({ success: true, email }),
    deleteEmail,
    defaultSalutations: {},
  }),
  useSendProgress: () => ({ progress: ref(null), resuming: ref(false), resumeError: ref(null), watchSend: vi.fn(), resume: vi.fn() }),
  useRequestHeaders: () => ({}),
  useOrgStorage: () => storage,
  pageErrorOf,
  usePages: () => ({ list: async () => ({ edit: { pages: [], count: 0, limit: 12 } }), create: createPage, reorder: vi.fn() }),
  usePolls: () => ({ fetchOrgPolls: vi.fn(async () => ({ polls: [] })) }),
  usePresentationsBase: () => ({ list: () => "/p", meetings: () => "/m", viewer: () => "/v" }),
  usePresentationEditor: () => ({ state: deckState, load: async () => void (deckState.deck = { title: "AGM", description: null, status: "draft", show_before_meeting: false }), patch }),
  usePresentationImport: () => ({ state: reactive({}), running: ref(false), close: vi.fn() }),
  useAsyncData: async (_k: unknown, fn: () => Promise<unknown>) => {
    const data = ref(await fn());
    return { data, status: ref("success"), pending: ref(false), error: ref(null), refresh: async () => void (data.value = await fn()) };
  },
  $fetch: vi.fn(async () => ({ success: true, recentActivity: [] })),
};
for (const [k, v] of Object.entries(g)) vi.stubGlobal(k, v);

const screens = import.meta.glob("../../app/components/{TreeNode,pages/*Page,Documents/DocumentCategoryView,storage/FilePickerDialog}.vue");
const load = async (path: string) => ((await screens[`../../app/components/${path}.vue`]!()) as any).default;

/** A dialog a person can try to dismiss. */
const Dialog = defineComponent({
  props: ["open"],
  emits: ["update:open"],
  setup: (p, { slots }) => () => (p.open ? h("section", { class: "dialog" }, slots.default?.()) : null),
});
const dialogStubs = { Dialog, DialogFooter: pass(), AppDialogContent: pass() };
const openDialog = (w: any) => w.findAllComponents(Dialog).find((d: any) => d.props("open"));

beforeEach(() => {
  document.body.innerHTML = "";
  docs = [];
  templates = [];
  files = [];
  email = null;
  typed = "";
  kept = null;
  deckState.slides = [];
  vi.clearAllMocks();
  for (const f of [update, remove, deleteEmail, removeTemplate, createPage, storage.deleteFile, storage.upload, patch]) f.mockReset();
  createPage.mockResolvedValue({ page: { slug: "garage" } });
});

describe("a delete dialog, while it deletes", () => {
  it("deletes the selected documents once, then closes", async () => {
    docs = [{ id: "d1", title: "Bylaws" }];
    const { w, state } = await openScreen(await load("Documents/DocumentCategoryView"), {}, dialogStubs);
    state.toggleDocumentSelection(docs[0]);
    state.confirmBatchDelete();
    const g1 = gate({});
    remove.mockReturnValueOnce(g1.wait);
    void state.executeBatchDelete();
    void state.executeBatchDelete();
    await flushPromises();
    expect(remove).toHaveBeenCalledTimes(1);
    openDialog(w).vm.$emit("update:open", false);
    await flushPromises();
    expect(openDialog(w).text()).toContain("Deleting…");
    g1.go();
    await flushPromises();
    expect(openDialog(w)).toBeUndefined();
    w.unmount();
  });

  it.each(["pages/EmailPage", "pages/EmailDetailPage"])("%s deletes the draft once", async (path) => {
    email = { id: "e1", status: "draft", subject: "Snow", recipients: [] };
    const { w, state } = await openScreen(await load(path), { emailId: "e1" }, dialogStubs);
    if (path === "pages/EmailPage") state.confirmDelete("e1");
    else state.showDeleteDialog = true;
    const g1 = gate({});
    deleteEmail.mockReturnValueOnce(g1.wait).mockRejectedValue(new Error("not found"));
    void state.handleDelete();
    void state.handleDelete();
    await flushPromises();
    g1.go();
    await flushPromises();
    expect(deleteEmail).toHaveBeenCalledTimes(1);
    expect(errors()).toEqual([]);
    w.unmount();
  });

  it("keeps a template's dialog until it is gone from the list", async () => {
    templates = [{ id: "t1", name: "Pool" }];
    const { w, state } = await openScreen(await load("pages/EmailTemplatesPage"), {}, dialogStubs);
    state.confirmDelete(templates[0]);
    await flushPromises();
    const g1 = gate({});
    removeTemplate.mockReturnValueOnce(g1.wait);
    void state.doDelete();
    await flushPromises();
    openDialog(w).vm.$emit("update:open", false);
    g1.go();
    await flushPromises();
    expect(errors()).toEqual([]);
    expect(state.templates).toEqual([]);
    w.unmount();
  });

  it("keeps a file's dialog until it is gone from the list", async () => {
    files = [{ id: "a1", title: "Pool rules" }];
    const { w, state } = await openScreen(await load("pages/StorageManagerPage"), {}, dialogStubs);
    state.startDelete("file", "a1", "Pool rules");
    await flushPromises();
    const g1 = gate({});
    storage.deleteFile.mockReturnValueOnce(g1.wait);
    void state.confirmDelete();
    await flushPromises();
    openDialog(w).vm.$emit("update:open", false);
    files = [];
    g1.go();
    await flushPromises();
    expect(errors()).toEqual([]);
    expect(state.files).toEqual([]);
    expect(openDialog(w)).toBeUndefined();
    w.unmount();
  });
});

describe("a batch that fails part way", () => {
  it("takes the deleted files off the list and keeps the rest picked", async () => {
    files = [{ id: "a1" }, { id: "a2" }];
    const { w, state } = await openScreen(await load("pages/StorageManagerPage"), {}, dialogStubs);
    state.toggleSelect("a1");
    state.toggleSelect("a2");
    storage.deleteFile.mockImplementation(async (id) => {
      if (id === "a2") throw new Error("no");
      files = files.filter((f) => f.id !== id);
    });
    await state.bulkDelete();
    await flushPromises();
    expect(state.files.map((f: any) => f.id)).toEqual(["a2"]);
    expect([...state.selected]).toEqual(["a2"]);
    w.unmount();
  });

  it("attaches the files that did upload and names the one that did not", async () => {
    const { w, inner, state } = await openScreen(await load("storage/FilePickerDialog"), { open: true, multiple: true, source: "x" }, dialogStubs);
    storage.upload.mockImplementation(async (f) => {
      if (f.name === "b.pdf") throw droppedRequest();
      return { id: f.name };
    });
    await state.doUpload(["a.pdf", "b.pdf", "c.pdf"].map((n) => new File(["x"], n)));
    expect((inner.emitted("select")![0] as any)[0].map((f: any) => f.id)).toEqual(["a.pdf", "c.pdf"]);
    expect(errors()).toEqual(["Uploaded 2 of 3"]);
    expect(vi.mocked(toast.error).mock.calls[0]![1]).toMatchObject({ description: "b.pdf: Upload failed" });
    w.unmount();
  });
});

describe("a name that was refused", () => {
  it("leaves a new page's title in its dialog", async () => {
    const { w, state } = await openScreen(await load("pages/CommunityPagesListPage"));
    typed = "Garage renovation";
    createPage.mockRejectedValueOnce({ data: { message: "Try again" } });
    await state.newPage();
    expect(kept).toBe("Garage renovation");
    expect(navigateTo).not.toHaveBeenCalled();
    await state.newPage();
    expect(navigateTo).toHaveBeenCalledWith("/admin/pages/garage");
    w.unmount();
  });

  it("closes the dialog and says why when the community has all its pages", async () => {
    const { w, state } = await openScreen(await load("pages/CommunityPagesListPage"));
    typed = "Garage renovation";
    createPage.mockRejectedValueOnce({ data: { data: { reason: "page_limit", count: 12, limit: 12 } } });
    await state.newPage();
    expect(alert.mock.calls[0]![0].title).toBe("This community has all its pages");
    expect(kept).toBeNull();
    w.unmount();
  });

  it("brings back a file's name editor with what was typed", async () => {
    docs = [{ id: "d1", title: "Bylaws", file: { id: "f1", folder: "root" } }];
    const TreeNode = await load("TreeNode");
    const { w, state } = await openScreen(await load("pages/DocumentsPage"), {}, { TreeNode });
    state.expandedFolders = new Set(["root"]);
    state.startEdit("d1");
    await flushPromises();
    const row = () => w.findAllComponents(TreeNode).find((n: any) => n.props("node").id === "d1")!;
    const g1 = gate({});
    update.mockReturnValueOnce(g1.wait);
    const field = row().get("input:not([type=checkbox])");
    await field.setValue("Bylaws 2026");
    await field.trigger("keyup.enter");
    await field.trigger("blur");
    // One write, and the row already reads as it will.
    expect(update).toHaveBeenCalledTimes(1);
    expect(row().text()).toContain("Bylaws 2026");
    g1.fail(new Error("no"));
    await flushPromises();
    expect((row().get("input:not([type=checkbox])").element as HTMLInputElement).value).toBe("Bylaws 2026");
    w.unmount();
  });
});

describe("the presentation editor", () => {
  it("saves the details while the deck is being published", async () => {
    const { w, state } = await openScreen(await load("pages/PresentationEditorPage"), { presentationId: "p1" });
    const g1 = gate(undefined);
    patch.mockReturnValueOnce(g1.wait);
    void state.togglePublished();
    state.details.title = "AGM 2026";
    await state.saveDetails();
    expect(patch).toHaveBeenLastCalledWith({ title: "AGM 2026", description: null });
    g1.go();
    await flushPromises();
    w.unmount();
  });
});
