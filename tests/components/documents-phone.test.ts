/**
 * Documents admin on a phone (docs/plan-ux-rollout.md W11.4, 2.8 "Storage
 * organisation: browse, upload one file, share"). Categories and folders drill
 * down as grouped rows; a document row is its name and one meta line (type ·
 * size · date) and opens the document's page; its ⋯ has Open, Share link,
 * Download, Delete. Upload is one file through the shared upload form (a
 * native file input that also takes photos). The categories manager, Select,
 * New folder, drag and batch edit are desk-only behind "Organise files on a
 * computer · Copy link". The desk keeps its tree and every control.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, onMounted, ref, resolveComponent, Suspense } from "vue";
import AppDeskOnly from "../../app/components/App/DeskOnly.vue";
import { useDeskLink } from "../../core/app/composables/useDeskLink";
import { SegmentedStandIn, TabLineStandIn, EmptyStandIn } from "../helpers/stand-ins";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn() }) }));
// The canvas work is fitPhoto's own (photo-upload.test.ts); here only what the form does with its answer.
const fitMock = vi.fn();
vi.mock("#core/app/utils/photo-upload", async (orig) => ({ ...(await orig<object>()), fitForUpload: (...a: unknown[]) => fitMock(...a) }));
const real = await vi.importActual<typeof import("#core/app/utils/photo-upload")>("#core/app/utils/photo-upload");
const { toast } = await import("vue-sonner");
const MB = 1024 * 1024;
const sized = (name: string, type: string, bytes: number) => {
  const f = new File(["x"], name, { type });
  Object.defineProperty(f, "size", { value: bytes });
  return f;
};
const uploadFile = vi.fn(async (_f: File, _m?: unknown) => ({ id: "up1" }));

const folders = [
  { id: "f1", name: "Minutes", parent: "root" },
  { id: "f2", name: "2026", parent: "f1" },
];
const docs = [
  {
    id: "d1", title: "Bylaws", status: "published", date_published: "2026-03-04T12:00:00Z",
    document_category: { id: "c1", name: "Governing" },
    file: { id: "file1", type: "application/pdf", filename_download: "bylaws.pdf", filesize: 1258291, folder: { id: "root" } },
  },
  {
    id: "d2", title: "January minutes", status: "published", date_updated: "2026-02-01T12:00:00Z",
    document_category: null,
    file: { id: "file2", type: "image/jpeg", filename_download: "jan.jpg", filesize: 2048, folder: "f1" },
  },
];

const phone = ref(true);
const tab = ref("files");
const confirmMock = vi.fn(async () => false);
const removeDoc = vi.fn(async () => {});
const writeText = vi.fn(async () => {});

vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("useDeskLink", useDeskLink);
vi.stubGlobal("useConfirm", () => ({ confirm: confirmMock }));
const publishMock = vi.fn(async (..._a: unknown[]) => true);
vi.stubGlobal("usePublishDocuments", () => ({ publish: publishMock, publishing: ref(false) }));
vi.stubGlobal("useCreateIntent", () => {});
vi.stubGlobal("useTabQuery", () => tab);
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}`, navigateToOrg: vi.fn() }));
vi.stubGlobal("useSelectedOrg", async () => ({
  selectedOrgId: ref("org1"),
  currentOrg: ref({ organization: { name: "Maple Court", folder: "root" } }),
}));
vi.stubGlobal("useDirectusItems", (collection: string) => ({
  list: vi.fn(async () => (collection === "hoa_documents" ? docs : [{ id: "c1", name: "Governing" }])),
  remove: removeDoc,
  update: vi.fn(async () => ({})),
  create: vi.fn(async () => ({ id: "new" })),
}));
vi.stubGlobal("useDirectusFiles", () => ({
  getAuthUrl: (id: string) => `/assets/${id}`,
  moveToFolder: vi.fn(),
  upload: uploadFile,
}));
vi.stubGlobal("useDirectusFolders", () => ({
  list: vi.fn(async () => folders),
  getTree: vi.fn(async () => []),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
}));
vi.stubGlobal("useAsyncData", async (_key: string, fn: () => Promise<unknown>) => ({
  data: ref(await fn()),
  refresh: vi.fn(async () => {}),
}));

const { default: DocumentsPage } = await import("../../app/components/pages/DocumentsPage.vue");
const { default: DocumentsUploadOneForm } = await import("../../app/components/Documents/UploadOneForm.vue");
const { default: StoragePhoneFileRow } = await import("../../app/components/storage/PhoneFileRow.vue");
const { default: AppGroupedRow } = await import("../../app/components/App/GroupedRow.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) });
const AppPageHeader = defineComponent({ props: ["title"], setup: (p, { slots }) => () => h("header", [h("h1", p.title), slots.actions?.()]) });
const AppGroupedList = defineComponent({ inheritAttrs: false, props: ["as", "empty", "emptyTitle"], setup: (p, { slots, attrs }) => () => h(p.as ?? "div", attrs, p.empty ? h("p", { class: "empty" }, p.emptyTitle) : slots.default?.()) });
const AppBottomSheet = defineComponent({
  props: ["open", "title", "description", "size"],
  setup: (p, { slots }) => () => (p.open ? h("section", { class: "sheet", "data-title": p.title }, [slots.default?.(), h("footer", slots.footer?.())]) : null),
});
const DropdownMenuItem = defineComponent({
  inheritAttrs: false,
  props: ["asChild"],
  emits: ["select"],
  setup: (p, { slots, attrs, emit }) => () =>
    p.asChild ? slots.default?.() : h("button", { ...attrs, role: "menuitem", onClick: () => emit("select") }, slots.default?.()),
});
const field = defineComponent({ inheritAttrs: false, props: ["modelValue"], setup: (_, { attrs }) => () => h("input", attrs) });

async function mountPage() {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(DocumentsPage) }) }), {
    attachTo: document.body,
    global: {
      components: { AppDeskOnly,
        PageContainer: pass(), AppPageHeader, AppButton, AppBottomSheet, AppGroupedList, AppGroupedRow, StoragePhoneFileRow,
        DocumentsUploadOneForm, AppTabLine: TabLineStandIn, AppTabPanels: pass(), AppFilterSheet: pass(), AppSegmentedControl: SegmentedStandIn,
        DocumentsCategoryManager: pass(), DocumentsDocumentCategoryView: pass(), DocumentsBatchDocumentUpload: pass(),
        DocumentsDocumentBatchEdit: pass(), TreeNode: defineComponent({ setup: () => () => h("div", { "data-testid": "tree" }) }),
        AppEmptyState: EmptyStandIn, TooltipProvider: pass(), Tooltip: pass(), TooltipTrigger: pass(), AppTooltipContent: pass(),
        DropdownMenu: pass(), DropdownMenuTrigger: pass(), AppDropdownMenuContent: pass(), DropdownMenuItem, DropdownMenuSeparator: pass("hr"),
        Label: pass("label"), AppInput: field, AppCard: pass(), CardContent: pass(), Icon: pass("i"), NuxtLink: pass("a"),
      },
    },
  });
  await flushPromises();
  return w;
}

const titles = (w: any, sel: string) => w.findAll(sel).map((r: any) => r.find(".type-card").text());

beforeEach(() => {
  phone.value = true;
  tab.value = "files";
  confirmMock.mockReset().mockResolvedValue(false);
  removeDoc.mockClear();
  writeText.mockClear();
  uploadFile.mockClear();
  fitMock.mockReset().mockImplementation(real.fitForUpload);
  vi.mocked(toast.error).mockClear();
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

describe("documents on a phone", () => {
  it("browses the root folder as rows: subfolders, then documents with one meta line", async () => {
    const w = await mountPage();
    expect(w.find("[data-testid=documents-phone]").exists()).toBe(true);
    expect(titles(w, "[data-testid=documents-phone-folder]")).toEqual(["Minutes"]);
    const rows = w.findAll("[data-testid=phone-file-row]");
    expect(rows.map((r) => r.find(".type-card").text())).toEqual(["Bylaws"]);
    expect(rows[0]!.find(".type-meta").text()).toMatch(/^PDF · 1\.2 MB · Mar 4, 2026$/);
    expect(rows[0]!.find("a").attributes("to")).toBe("/demo/documents/d1");
    w.unmount();
  });

  it("drills into a folder and back up through the trail", async () => {
    const w = await mountPage();
    await w.get("[data-testid=documents-phone-folder]").trigger("click");
    expect(titles(w, "[data-testid=documents-phone-folder]")).toEqual(["2026"]);
    expect(titles(w, "[data-testid=phone-file-row]")).toEqual(["January minutes"]);
    expect(w.get("[data-testid=phone-file-row] .type-meta").text()).toMatch(/^Image · 2\.0 KB · Feb 1, 2026$/);
    const trail = w.get("[data-testid=documents-phone-trail]");
    expect(trail.text()).toContain("Maple Court");
    await trail.findAll("button")[0]!.trigger("click");
    expect(titles(w, "[data-testid=phone-file-row]")).toEqual(["Bylaws"]);
    w.unmount();
  });

  it("a document with no file shows in its own folder, or at the top when it has none", async () => {
    docs.push(
      { id: "d3", title: "Parking rules", status: "published", folder: "f1", document_category: null, file: null } as any,
      { id: "d4", title: "Pet policy", status: "published", folder: null, document_category: null, file: null } as any,
    );
    try {
      const w = await mountPage();
      expect(titles(w, "[data-testid=phone-file-row]")).toEqual(["Bylaws", "Pet policy"]);
      await w.get("[data-testid=documents-phone-folder]").trigger("click");
      expect(titles(w, "[data-testid=phone-file-row]")).toEqual(["January minutes", "Parking rules"]);
      w.unmount();
    } finally {
      docs.splice(2);
    }
  });

  it("the categories tab drills down by category", async () => {
    tab.value = "categories";
    const w = await mountPage();
    expect(titles(w, "[data-testid=documents-phone-category]")).toEqual(["Governing", "Uncategorized"]);
    await w.findAll("[data-testid=documents-phone-category]")[1]!.trigger("click");
    expect(titles(w, "[data-testid=phone-file-row]")).toEqual(["January minutes"]);
    w.unmount();
  });

  it("a row's ⋯ shares the document page's link, and Delete asks first", async () => {
    const w = await mountPage();
    const menu = w.get("[data-testid=phone-file-row]");
    expect(menu.text()).toContain("Open");
    await menu.get("[data-testid=documents-phone-share]").trigger("click");
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/demo/documents/d1`);
    const del = menu.findAll("[role=menuitem]").find((b) => b.text() === "Delete")!;
    await del.trigger("click");
    await flushPromises();
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(removeDoc).not.toHaveBeenCalled();
    w.unmount();
  });

  it("a draft's ⋯ has Publish, which hands that document to the publish helper; a published one has none", async () => {
    let w = await mountPage();
    expect(w.find("[data-testid=documents-phone-publish]").exists()).toBe(false);
    w.unmount();
    docs[0]!.status = "draft";
    try {
      w = await mountPage();
      await w.get("[data-testid=documents-phone-publish]").trigger("click");
      await flushPromises();
      expect(publishMock).toHaveBeenCalledWith("org1", [expect.objectContaining({ id: "d1", title: "Bylaws" })]);
      w.unmount();
    } finally {
      docs[0]!.status = "published";
    }
  });

  it("Upload opens a sheet that uploads ONE file through a native input that takes photos", async () => {
    const w = await mountPage();
    expect(w.find(".sheet").exists()).toBe(false);
    await w.get("[data-testid=documents-phone-upload]").trigger("click");
    await flushPromises();
    const input = w.get(".sheet [data-testid=documents-upload-input]");
    expect(input.attributes("type")).toBe("file");
    expect(input.attributes("multiple")).toBeUndefined();
    expect(input.attributes("accept")).toContain("image/*");
    expect(input.attributes("accept")).toContain(".pdf");
    const submit = w.get("[data-testid=documents-upload-submit]");
    expect(submit.attributes("type")).toBe("submit");
    expect(submit.attributes("form")).toBe("documents-upload-one");
    w.unmount();
  });

  async function openUpload() {
    const w = await mountPage();
    await w.get("[data-testid=documents-phone-upload]").trigger("click");
    await flushPromises();
    return { w, input: w.get(".sheet [data-testid=documents-upload-input]") };
  }

  it("a photo over 4 MB is redrawn to fit, saying so while it runs, and the smaller one is uploaded", async () => {
    const { w, input } = await openUpload();
    const big = sized("notice.HEIC", "image/heic", 9 * MB);
    const small = sized("notice.jpg", "image/jpeg", 3 * MB);
    let finish!: (v: unknown) => void;
    fitMock.mockImplementation((_f: File, opts: { preparing: { value: boolean } }) => {
      opts.preparing.value = true;
      return new Promise((r) => (finish = (v) => ((opts.preparing.value = false), r(v))));
    });
    Object.defineProperty(input.element, "files", { value: [big] });
    await input.trigger("change");
    expect(w.get("[data-testid=documents-upload-preparing]").text()).toBe("Preparing photo…");
    finish({ file: small });
    await flushPromises();
    expect(w.find("[data-testid=documents-upload-preparing]").exists()).toBe(false);
    expect(w.get(".sheet").text()).toContain("notice.jpg (3.00 MB)");
    await w.get("form#documents-upload-one").trigger("submit");
    await flushPromises();
    expect(uploadFile).toHaveBeenCalledWith(small, expect.objectContaining({ title: "notice" }));
    w.unmount();
  });

  it("a photo that still can't fit, or a PDF over 4 MB, is refused with the 4 MB message; a small PDF is taken", async () => {
    const { w, input } = await openUpload();
    const big = sized("huge.jpg", "image/jpeg", 40 * MB);
    fitMock.mockResolvedValueOnce({ error: real.PHOTO_TOO_BIG });
    Object.defineProperty(input.element, "files", { value: [big], configurable: true });
    await input.trigger("change");
    await flushPromises();
    expect(toast.error).toHaveBeenCalledWith("That photo is over 4 MB. Save a smaller copy and try again.");
    expect(w.get(".sheet").text()).not.toContain("huge.jpg");

    Object.defineProperty(input.element, "files", { value: [sized("audit.pdf", "application/pdf", 6 * MB)], configurable: true });
    await input.trigger("change");
    await flushPromises();
    expect(toast.error).toHaveBeenLastCalledWith("That file is over 4 MB. Save a smaller copy and try again.");
    expect(w.get(".sheet").text()).not.toContain("audit.pdf");

    Object.defineProperty(input.element, "files", { value: [sized("budget.pdf", "application/pdf", 2 * MB)] });
    await input.trigger("change");
    await flushPromises();
    expect(w.get(".sheet").text()).toContain("budget.pdf");
    w.unmount();
  });

  it("organising is desk-only: one line with Copy link; no categories manager, Select, New folder or tree", async () => {
    const w = await mountPage();
    const line = w.get("[data-testid=documents-desk-only]");
    expect(line.text()).toContain("Organise files on a computer");
    await line.get("[data-testid=desk-only-copy]").trigger("click");
    expect(writeText).toHaveBeenCalledWith(window.location.href);
    const text = w.text();
    expect(text).not.toContain("Manage categories");
    expect(text).not.toContain("New Folder");
    expect(text).not.toMatch(/\bSelect\b/);
    expect(w.find("[data-testid=tree]").exists()).toBe(false);
    w.unmount();
  });
});

describe("documents at the desk", () => {
  it("keeps the tree, Manage categories, Select, New folder and batch upload; no phone rows", async () => {
    phone.value = false;
    const w = await mountPage();
    expect(w.find("[data-testid=documents-phone]").exists()).toBe(false);
    expect(w.find("[data-testid=documents-desk-only]").exists()).toBe(false);
    expect(w.find("[data-testid=tree]").exists()).toBe(true);
    const text = w.text();
    expect(text).toContain("Manage categories");
    expect(text).toContain("Select");
    expect(text).toContain("New Folder");
    expect(text).toContain("Upload Documents");
    w.unmount();
  });
});
