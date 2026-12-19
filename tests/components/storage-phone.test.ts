/**
 * The Files manager on a phone (docs/plan-ux-rollout.md W11.4, 2.8 "Storage
 * organisation: browse, upload one file, share"). Folders drill down as
 * grouped rows; a file row is its name and one meta line (type · size · date)
 * and opens the preview; its ⋯ has Open, Download, Copy link (the existing
 * asset link), Rename and Delete (through useConfirm). Upload takes ONE file.
 * Selection, bulk delete, Move, New folder, Sharing and Optimize are desk-only
 * behind "Organise files on a computer · Copy link". The desk keeps them all.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, onMounted, ref, resolveComponent } from "vue";
import AppDeskOnly from "../../app/components/App/DeskOnly.vue";
import { useDeskLink } from "../../core/app/composables/useDeskLink";
import { SegmentedStandIn, EmptyStandIn } from "../helpers/stand-ins";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(), info: vi.fn() }) }));

const listing = {
  mode: "folder",
  folderId: "root",
  isRoot: true,
  breadcrumb: [{ id: "root", name: "Files" }],
  folders: [{ id: "f1", name: "Photos" }],
  files: [
    { id: "a1", title: "Pool rules", filename_download: "pool.pdf", type: "application/pdf", filesize: 1258291, uploaded_on: "2026-03-04T12:00:00Z" },
  ],
};

const phone = ref(true);
const confirmMock = vi.fn(async () => false);
const storage = {
  ensure: vi.fn(async () => ({ rootId: "root", access: { canManage: true, browseAccess: "admins_board" }, map: {} })),
  list: vi.fn(async () => listing),
  getMeter: vi.fn(async () => null),
  deleteFile: vi.fn(async () => {}),
  upload: vi.fn(async () => {}),
  getUrl: (id: string) => `https://cms/assets/${id}`,
};
const writeText = vi.fn(async () => {});

vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("useDeskLink", useDeskLink);
vi.stubGlobal("useConfirm", () => ({ confirm: confirmMock }));
vi.stubGlobal("useOrgStorage", () => storage);
vi.stubGlobal("useRuntimeConfig", () => ({ public: { directusUrl: "https://cms" } }));

const { default: StorageManagerPage } = await import("../../app/components/pages/StorageManagerPage.vue");
const { default: StoragePhoneFileRow } = await import("../../app/components/storage/PhoneFileRow.vue");
const { default: AppGroupedRow } = await import("../../app/components/App/GroupedRow.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) });
const AppPageHeader = defineComponent({ props: ["title"], setup: (p, { slots }) => () => h("header", [h("h1", p.title), slots.actions?.()]) });
const AppGroupedList = defineComponent({ inheritAttrs: false, props: ["as", "empty", "emptyTitle"], setup: (p, { slots, attrs }) => () => h(p.as ?? "div", attrs, p.empty ? h("p", { class: "empty" }, p.emptyTitle) : slots.default?.()) });
const DropdownMenuItem = defineComponent({
  inheritAttrs: false,
  props: ["asChild"],
  emits: ["select"],
  setup: (p, { slots, attrs, emit }) => () =>
    p.asChild ? slots.default?.() : h("button", { ...attrs, role: "menuitem", onClick: () => emit("select") }, slots.default?.()),
});
const field = defineComponent({ inheritAttrs: false, props: ["modelValue"], setup: (_, { attrs }) => () => h("input", attrs) });

async function mountPage() {
  const w = mount(StorageManagerPage, {
    attachTo: document.body,
    global: {
      components: { AppDeskOnly,
        AppPageHeader, AppButton, AppGroupedList, AppGroupedRow, StoragePhoneFileRow, AppInput: field,
        AppSegmentedControl: SegmentedStandIn, AppEmptyState: EmptyStandIn, AppDataTable: pass(), AppBottomSheet: pass(),
        Dialog: pass(), AppDialogContent: pass(), DialogHeader: pass(), DialogTitle: pass(), DialogDescription: pass(), DialogFooter: pass(),
        Sheet: pass(), AppSheetContent: pass(), AppSheetHeader: pass(), AppSheetTitle: pass(),
        DropdownMenu: pass(), DropdownMenuTrigger: pass(), AppDropdownMenuContent: pass(), DropdownMenuItem, DropdownMenuSeparator: pass("hr"),
        Icon: pass("i"), NuxtLink: pass("a"),
      },
    },
  });
  await flushPromises();
  return w;
}

beforeEach(() => {
  phone.value = true;
  confirmMock.mockReset().mockResolvedValue(false);
  storage.deleteFile.mockClear();
  storage.list.mockClear();
  writeText.mockClear();
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

describe("files on a phone", () => {
  it("folders and files are rows; a file's meta line is type · size · date", async () => {
    const w = await mountPage();
    expect(w.find("[data-testid=storage-phone]").exists()).toBe(true);
    expect(w.get("[data-testid=storage-phone-folder] .type-card").text()).toBe("Photos");
    const row = w.get("[data-testid=phone-file-row]");
    expect(row.find(".type-card").text()).toBe("Pool rules");
    expect(row.find(".type-meta").text()).toBe("PDF · 1.2 MB · Mar 4, 2026");
    w.unmount();
  });

  it("a folder row drills down", async () => {
    const w = await mountPage();
    await w.get("[data-testid=storage-phone-folder]").trigger("click");
    expect(storage.list).toHaveBeenLastCalledWith(expect.objectContaining({ folderId: "f1" }));
    w.unmount();
  });

  it("Upload picks ONE file through a native input that takes documents and photos", async () => {
    const w = await mountPage();
    expect(w.find("[data-testid=storage-phone-upload]").exists()).toBe(true);
    const input = w.get("[data-testid=storage-upload-input]");
    expect(input.attributes("type")).toBe("file");
    expect(input.attributes("multiple")).toBeUndefined();
    expect(input.attributes("accept")).toContain("image/*");
    expect(input.attributes("accept")).toContain(".pdf");
    w.unmount();
  });

  it("the ⋯ copies the file's link and Delete asks through useConfirm first", async () => {
    const w = await mountPage();
    const row = w.get("[data-testid=phone-file-row]");
    expect(row.text()).not.toContain("Move");
    await row.get("[data-testid=storage-phone-share]").trigger("click");
    expect(writeText).toHaveBeenCalledWith("https://cms/assets/a1");

    await row.get("[data-testid=storage-phone-delete]").trigger("click");
    await flushPromises();
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(storage.deleteFile).not.toHaveBeenCalled();

    confirmMock.mockResolvedValue(true);
    await row.get("[data-testid=storage-phone-delete]").trigger("click");
    await flushPromises();
    expect(storage.deleteFile).toHaveBeenCalledWith("a1");
    w.unmount();
  });

  it("organising is desk-only: one line with Copy link; no Move, New folder, Sharing, Optimize or selection", async () => {
    const w = await mountPage();
    const line = w.get("[data-testid=storage-desk-only]");
    expect(line.text()).toContain("Organise files on a computer");
    await line.get("[data-testid=desk-only-copy]").trigger("click");
    expect(writeText).toHaveBeenCalledWith(window.location.href);
    // The page's header and its phone body (closed dialogs are stubs here).
    const text = w.get("header").text() + w.get("[data-testid=storage-phone]").text();
    for (const verb of ["Move", "New folder", "Sharing", "Optimize"]) expect(text).not.toContain(verb);
    expect(w.text()).not.toContain("selected");
    w.unmount();
  });
});

describe("files at the desk", () => {
  it("keeps the grid with Move, New folder, Sharing, Optimize and a multi-file upload; no phone rows", async () => {
    phone.value = false;
    const w = await mountPage();
    expect(w.find("[data-testid=storage-phone]").exists()).toBe(false);
    expect(w.find("[data-testid=storage-desk-only]").exists()).toBe(false);
    const text = w.get("header").text() + w.findAll("[role=menuitem]").map((b) => b.text()).join(" ");
    for (const verb of ["Move", "New folder", "Sharing", "Optimize", "Upload"]) expect(text).toContain(verb);
    expect(w.get("[data-testid=storage-upload-input]").attributes("multiple")).toBeDefined();
    w.unmount();
  });
});
