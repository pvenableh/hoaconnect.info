/**
 * Uploading and filing documents (docs/spec-saving-state.md).
 * A document is stored as a draft, then published by its own route. When only
 * the publish failed, the form said "Failed to upload" and a second press
 * stored the whole file again. "Add All" categories that stopped half-way kept
 * offering the ones it had made.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { onMounted, ref, resolveComponent } from "vue";
import { gate, openScreen } from "../helpers/saving-page";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn() }) }));
const { toast } = await import("vue-sonner");
const fitMock = vi.hoisted(() => vi.fn());
vi.mock("#core/app/utils/photo-upload", async (orig) => ({ ...(await orig<object>()), fitForUpload: (...a: unknown[]) => fitMock(...a) }));

let categories: any[] = [];
const create = vi.fn(async (_d: any): Promise<any> => ({ id: "doc1" }));
const update = vi.fn(async (_id: string, _d: any): Promise<any> => ({}));
const remove = vi.fn(async (_id: string): Promise<any> => ({}));
const upload = vi.fn(async (_f: File, _m?: any): Promise<any> => ({ id: "file1" }));
const publish = vi.fn(async (_o: any): Promise<any> => ({}));
vi.stubGlobal("$fetch", vi.fn(async (url: string, o: any) => {
  if (url === "/api/org/documents/publish") return publish(o);
  throw new Error(`unexpected ${url}`);
}));
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("usePhoneLayout", () => ref(false));
vi.stubGlobal("useDropZone", () => ({ isOverDropZone: ref(false) }));
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn(async () => true) }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => p, navigateToOrg: vi.fn() }));
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1"), currentOrg: ref({ organization: { id: "org1", name: "Elm Court", folder: "root" } }) }));
vi.stubGlobal("useDirectusItems", () => ({ list: vi.fn(async () => [...categories]), create, update, remove }));
vi.stubGlobal("useDirectusFiles", () => ({ upload, getAuthUrl: (id: string) => id }));
vi.stubGlobal("useDirectusFolders", () => ({ getTree: vi.fn(async () => []), list: vi.fn(async () => []) }));
vi.stubGlobal("useAsyncData", async (_k: unknown, fn: () => Promise<unknown>) => {
  const data = ref(await fn());
  return { data, refresh: async () => void (data.value = await fn()) };
});

const { default: UploadOneForm } = await import("../../app/components/Documents/UploadOneForm.vue");
const { default: BatchDocumentUpload } = await import("../../app/components/Documents/BatchDocumentUpload.vue");
const { default: CategoryManager } = await import("../../app/components/Documents/CategoryManager.vue");

beforeEach(() => {
  document.body.innerHTML = "";
  categories = [];
  for (const f of [create, update, remove, upload, publish]) f.mockReset();
  create.mockResolvedValue({ id: "doc1" });
  upload.mockResolvedValue({ id: "file1" });
  publish.mockResolvedValue({});
  vi.mocked(toast.error).mockClear();
});

describe("uploading one document", () => {
  it("publishes the document already stored when only the publish failed", async () => {
    const { w, inner, state } = await openScreen(UploadOneForm, { formId: "up" });
    Object.assign(state.form, { title: "Bylaws", status: "published", file: new File(["x"], "bylaws.pdf") });
    publish.mockRejectedValueOnce(new Error("down"));
    await w.get("form#up").trigger("submit");
    await flushPromises();
    expect(inner.emitted("done")).toBeUndefined();
    expect(vi.mocked(toast.error).mock.calls[0]![0]).toContain("saved as a draft");
    await w.get("form#up").trigger("submit");
    await flushPromises();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish.mock.calls[1]![0].body.documentId).toBe("doc1");
    expect(inner.emitted("done")).toEqual([["doc1"]]);
  });

  it("stores a different file as its own document", async () => {
    const { w, state } = await openScreen(UploadOneForm, { formId: "up" });
    Object.assign(state.form, { title: "Bylaws", status: "published", file: new File(["x"], "bylaws.pdf") });
    publish.mockRejectedValueOnce(new Error("down"));
    await w.get("form#up").trigger("submit");
    await flushPromises();
    state.form.file = new File(["y"], "rules.pdf");
    await w.get("form#up").trigger("submit");
    await flushPromises();
    expect(create).toHaveBeenCalledTimes(2);
  });
});

describe("uploading several", () => {
  it("also uploads a file dropped in while the others are on their way, before it says done", async () => {
    vi.useFakeTimers();
    const { inner, state } = await openScreen(BatchDocumentUpload);
    state.addFilesToQueue([new File(["a"], "one.pdf")]);
    const g = gate({ id: "f1" });
    upload.mockImplementationOnce(() => g.wait);
    const done = state.uploadAll();
    state.addFilesToQueue([new File(["b"], "two.pdf")]);
    g.go();
    await done;
    expect(upload.mock.calls.map((c) => c[0].name)).toEqual(["one.pdf", "two.pdf"]);
    vi.advanceTimersByTime(600);
    expect(inner.emitted("complete")).toHaveLength(1);
    vi.useRealTimers();
  });

  it("takes a photo over 4 MB, says Preparing photo while it is redrawn, and uploads the smaller one", async () => {
    const MB = 1024 * 1024;
    const sized = (name: string, type: string, bytes: number) => {
      const f = new File(["x"], name, { type });
      Object.defineProperty(f, "size", { value: bytes });
      return f;
    };
    const { w, state } = await openScreen(BatchDocumentUpload);
    state.addFilesToQueue([sized("lobby.HEIC", "image/heic", 9 * MB), sized("audit.pdf", "application/pdf", 6 * MB)]);
    expect(toast.error).toHaveBeenCalledWith("audit.pdf: That file is over 4 MB. Save a smaller copy and try again.");
    expect(state.fileQueue.map((f: any) => f.file.name)).toEqual(["lobby.HEIC"]);

    const small = sized("lobby.jpg", "image/jpeg", 2 * MB);
    const g = gate({ file: small });
    fitMock.mockImplementationOnce(() => g.wait);
    const done = state.uploadAll();
    await flushPromises();
    expect(w.text()).toContain("Preparing photo…");
    expect(upload).not.toHaveBeenCalled();
    g.go();
    await done;
    expect(w.text()).not.toContain("Preparing photo…");
    const sent = upload.mock.calls[0]![0];
    expect([sent.name, sent.size]).toEqual(["lobby.jpg", 2 * MB]);
  });

  it("marks a photo that can't be made to fit, and sends nothing for it", async () => {
    const big = new File(["x"], "pool.jpg", { type: "image/jpeg" });
    Object.defineProperty(big, "size", { value: 30 * 1024 * 1024 });
    const { state } = await openScreen(BatchDocumentUpload);
    state.addFilesToQueue([big]);
    fitMock.mockResolvedValueOnce({ error: "That photo is over 4 MB. Save a smaller copy and try again." });
    await state.uploadAll();
    expect(upload).not.toHaveBeenCalled();
    expect(state.fileQueue[0].status).toBe("error");
    expect(state.fileQueue[0].errorMessage).toBe("That photo is over 4 MB. Save a smaller copy and try again.");
  });
});

describe("categories", () => {
  it("Add All that stops half-way stops offering the ones it made", async () => {
    const { w, state } = await openScreen(CategoryManager);
    const all = state.availablePredefinedCategories.length;
    create.mockImplementation(async (d: any) => {
      if (categories.length === 2) throw new Error("down");
      categories.push({ id: d.slug, ...d });
      return d;
    });
    await w.findAll("button").find((b) => b.text() === "Add All")!.trigger("click");
    await flushPromises();
    expect(state.availablePredefinedCategories).toHaveLength(all - 2);
  });

  it("adds a suggested category once, and Add All waits for it", async () => {
    const { w, state } = await openScreen(CategoryManager);
    const g = gate({});
    create.mockImplementation(() => g.wait);
    const row = w.findAll("button").find((b) => b.text().includes(state.availablePredefinedCategories[0].name))!;
    await row.trigger("click");
    await row.trigger("click");
    await w.findAll("button").find((b) => b.text() === "Add All")!.trigger("click");
    expect(create).toHaveBeenCalledTimes(1);
    g.go();
    await flushPromises();
  });
});
