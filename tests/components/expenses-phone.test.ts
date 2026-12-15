/**
 * Admin Expenses on a phone (docs/plan-ux-rollout.md W10.4, 2.9 "Tables" and
 * "Money"): a row is the title and amount, then the status dot, date and
 * category (the W5.3 phone contract). Everything else moves into the record a
 * row opens, and the row's ⋯. Both offer exactly the server's `row.actions`,
 * and Delete and Void go through the page's existing confirms, writing nothing
 * on Cancel. New expense is a sheet with a camera input for the receipt, sent
 * through the existing receipt upload; a photo over 4 MB is redrawn to fit
 * first (fitPhoto). No money verb is on a swipe.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, getCurrentInstance, h, onMounted, ref, resolveComponent, Suspense } from "vue";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
// The canvas work is fitPhoto's own (photo-upload.test.ts); here only what the page does with its answer.
const fitPhotoMock = vi.fn();
vi.mock("#core/app/utils/photo-upload", async (orig) => ({ ...(await orig<object>()), fitPhoto: (...a: unknown[]) => fitPhotoMock(...a) }));
const { toast } = await import("vue-sonner");
const MB = 1024 * 1024;
const sized = (name: string, type: string, bytes: number) => {
  const f = new File(["x"], name, { type });
  Object.defineProperty(f, "size", { value: bytes });
  return f;
};

const confirmMock = vi.fn(async (_o: { title: string }) => false);
const promptMock = vi.fn(async (_o: { title: string }) => null as string | null);
const api = {
  create: vi.fn(async () => ({ id: "new" })),
  update: vi.fn(async () => ({})),
  remove: vi.fn(async () => {}),
  submit: vi.fn(async () => {}),
  voidExpense: vi.fn(async () => {}),
  uploadReceipt: vi.fn(async () => "file-1"),
  attachReceipt: vi.fn(async () => "file-2"),
};
let createIntent: (() => void) | null = null;
const compact = ref(true);

const row = (id: string, status: string, actions: string[], extra: Record<string, unknown> = {}) => ({
  id, title: `Expense ${id}`, vendor: `Vendor ${id}`, category: "landscaping", amount: 125.5,
  expense_date: "2026-11-03T00:00:00Z", status, actions, approval_summary: null, void_pending: false,
  entered_by_name: "Pat Treasurer", paid_by_name: null, receipt: null, project: null,
  description: "Mowing", notes: "Invoice 88", ...extra,
});
const expenses = [
  row("e1", "draft", ["edit", "submit", "delete"]),
  row("e2", "paid", ["ask_void"], { paid_date: "2026-11-05T00:00:00Z", paid_reference: "Check 1042", receipt: "f9" }),
  row("e3", "submitted", []),
];

vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("onMounted", onMounted);
const route = { query: {} as Record<string, string> };
const replaceMock = vi.fn();
vi.stubGlobal("useRoute", () => route);
vi.stubGlobal("useRouter", () => ({ replace: replaceMock }));
vi.stubGlobal("definePageMeta", () => {});
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1") }));
vi.stubGlobal("useConfirm", () => ({ confirm: confirmMock, prompt: promptMock }));
vi.stubGlobal("useCreateIntent", (_k: string, fn: () => void) => (createIntent = fn));
vi.stubGlobal("useWidthClass", () => ({ isCompact: compact }));
vi.stubGlobal("useProjects", () => ({ list: vi.fn(async () => []) }));
vi.stubGlobal("useExpenses", () => ({
  listWithViewer: vi.fn(),
  ...api,
  pay: vi.fn(),
  receiptHref: (id: string) => `/api/org/expenses/${id}/receipt?orgId=org1`,
  EXPENSE_CATEGORIES: [{ value: "landscaping", label: "Landscaping" }, { value: "other", label: "Other" }],
  EXPENSE_STATUSES: [
    { value: "draft", label: "Draft" }, { value: "submitted", label: "Submitted" }, { value: "paid", label: "Paid" },
  ],
}));
const refresh = vi.fn(async () => {});
vi.stubGlobal("useAsyncData", async (key: string) =>
  key.startsWith("expense-projects")
    ? { data: ref([]) }
    : { data: ref({ expenses, canEnter: true }), status: ref("success"), refresh },
);

const { default: ExpensesPage } = await import("../../app/pages/[slug]/admin/expenses/index.vue");
const { default: ExpensesRowMore, expenseVerbs } = await import("../../app/components/Expenses/RowMore.vue");
const { default: ExpensesRecordSheet } = await import("../../app/components/Expenses/RecordSheet.vue");
const { default: AppStatusDot } = await import("../../app/components/App/StatusDot.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) });
const field = defineComponent({
  inheritAttrs: false,
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () =>
    h("input", { ...attrs, value: p.modelValue, onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
});
const AppBottomSheet = defineComponent({
  props: ["open", "title", "size", "confirmDiscard", "description"],
  emits: ["update:open"],
  setup: (p, { slots }) => () =>
    p.open ? h("section", { class: "sheet", "data-title": p.title }, [slots.default?.(), h("footer", slots.footer?.())]) : null,
});
const AppPageHeader = defineComponent({
  props: ["title", "primary"],
  setup: (p) => () => h("header", [h("h1", p.title), p.primary ? h("button", { "data-testid": "primary", onClick: p.primary.onSelect }, p.primary.label) : null]),
});
const DropdownMenuItem = defineComponent({
  inheritAttrs: false,
  props: ["asChild"],
  emits: ["select"],
  setup: (p, { slots, attrs, emit }) => () =>
    p.asChild ? slots.default?.() : h("button", { ...attrs, role: "menuitem", onClick: () => emit("select") }, slots.default?.()),
});
// The table as the page drives it: the phone contract's cells below 640 px,
// every column's cell at the desk. Records the `phone` prop it was handed.
const tableProps: { phone?: any } = {};
const AppDataTable = defineComponent({
  props: ["columns", "rows", "phone", "loading", "filtered", "emptyTitle", "emptyDescription", "emptyIcon"],
  emits: ["row-click"],
  setup: (p, { slots }) => {
    // As AppDataTable decides a row is clickable: a bound onRowClick.
    const self = getCurrentInstance()!;
    return () => {
    tableProps.phone = p.phone;
    const keys: string[] = compact.value && p.phone
      ? [p.phone.primary, p.phone.trailing, p.phone.status, ...(p.phone.meta ?? [])].filter(Boolean)
      : p.columns.map((c: any) => c.key);
    return h("div", { class: "table" }, p.rows.map((r: any) =>
      h("div", {
        class: "row", "data-id": r.id,
        onClick: () => (self.vnode.props as any)?.onRowClick?.(r),
      }, keys.map((k) => h("div", { "data-cell": k }, slots[`cell-${k}`]?.({ row: r, value: r[k] }))))));
    };
  },
});

async function mountPage(over: Record<string, any> = {}) {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(ExpensesPage) }) }), {
    attachTo: document.body,
    global: {
      components: {
        PageContainer: pass(), AppPageHeader, AppDataTable, AppButton, AppBottomSheet, AppStatusDot,
        ExpensesRowMore, ExpensesRecordSheet, ExpensesPaySheet: pass(),
        Select: pass(), AppSelectTrigger: pass(), SelectValue: pass(), AppSelectContent: pass(), SelectItem: pass(),
        DropdownMenu: pass(), DropdownMenuTrigger: pass(), AppDropdownMenuContent: pass(), DropdownMenuItem,
        Label: pass("label"), AppInput: field, DateInput: field, Icon: pass("i"), ...over,
      },
    },
  });
  await flushPromises();
  return w;
}

const rowEl = (w: any, id: string) => w.get(`.row[data-id=${id}]`);
const menuLabels = (el: any) => el.findAll("[data-verb]").map((b: any) => b.text());

beforeEach(() => {
  compact.value = true;
  route.query = {};
  replaceMock.mockClear();
  confirmMock.mockReset().mockResolvedValue(false);
  promptMock.mockReset().mockResolvedValue(null);
  Object.values(api).forEach((f) => f.mockClear());
  createIntent = null;
  fitPhotoMock.mockReset();
  vi.mocked(toast.error).mockClear();
});

describe("expenses on a phone: the row", () => {
  it("is on the phone contract: title and amount, then the status dot, date and category", async () => {
    const w = await mountPage();
    expect(tableProps.phone).toEqual({ primary: "title", trailing: "amount", status: "status", meta: ["expense_date", "category"] });
    expect(tableProps.phone.meta.length).toBeLessThanOrEqual(2);
    const r = rowEl(w, "e1");
    expect(r.get("[data-cell=title]").text()).toContain("Expense e1");
    expect(r.get("[data-cell=title]").text()).toContain("Vendor e1");
    expect(r.get("[data-cell=amount]").text()).toContain("$125.50");
    expect(r.get("[data-cell=status] .app-status-dot").attributes("data-tone")).toBe("neutral");
    expect(r.get("[data-cell=status]").text()).toBe("Draft");
    expect(r.get("[data-cell=category]").text()).toBe("Landscaping");
    expect(r.find("[data-cell=actions]").exists()).toBe(false);
    w.unmount();
  });

  it("the ⋯ offers exactly the server's row.actions (and the receipt when there is one)", async () => {
    const w = await mountPage();
    expect(menuLabels(rowEl(w, "e1").get("[data-testid=expense-row-more]"))).toEqual(["Submit for approval", "Edit", "Delete draft"]);
    expect(menuLabels(rowEl(w, "e2").get("[data-testid=expense-row-more]"))).toEqual(["Ask to void", "View receipt"]);
    expect(rowEl(w, "e3").find("[data-testid=expense-row-more]").exists()).toBe(false);
    expect(expenseVerbs({ actions: ["void", "ask_void", "pay"] } as any).map((v) => v.label)).toEqual(["Record paid", "Void"]);
    w.unmount();
  });

  it("Delete and Void from the ⋯ go through the confirm and write nothing on Cancel", async () => {
    const w = await mountPage();
    await rowEl(w, "e1").get("[data-verb=delete]").trigger("click");
    await flushPromises();
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(api.remove).not.toHaveBeenCalled();

    await rowEl(w, "e2").get("[data-verb=void]").trigger("click");
    await flushPromises();
    expect(promptMock).toHaveBeenCalledTimes(1);
    expect(api.voidExpense).not.toHaveBeenCalled();

    confirmMock.mockResolvedValueOnce(true);
    await rowEl(w, "e1").get("[data-verb=delete]").trigger("click");
    await flushPromises();
    expect(api.remove).toHaveBeenCalledWith("e1", "org1");
    w.unmount();
  });
});

describe("expenses on a phone: the record", () => {
  it("?expense= (a vendor's page) opens that record and leaves the address clean", async () => {
    route.query = { expense: "e1", keep: "1" };
    const w = await mountPage();
    expect(w.getComponent(ExpensesRecordSheet).props("expense")).toMatchObject({ id: "e1" });
    expect(replaceMock).toHaveBeenCalledExactlyOnceWith({ query: { keep: "1" } });
  });

  it("a row opens the record: the moved facts and the row's actions", async () => {
    const w = await mountPage();
    await rowEl(w, "e2").trigger("click");
    await flushPromises();
    const rec = w.get("[data-testid=expense-record]");
    expect(rec.get("[data-fact=Category]").text()).toContain("Landscaping");
    expect(rec.get("[data-fact=Notes]").text()).toContain("Invoice 88");
    expect(rec.get("[data-fact='Entered by']").text()).toContain("Pat Treasurer");
    expect(rec.get("[data-fact=Reference]").text()).toContain("Check 1042");
    expect(rec.get(".app-status-dot").attributes("data-tone")).toBe("good");
    const footer = w.get("section.sheet footer");
    expect(menuLabels(footer)).toEqual(["Ask to void"]);
    await footer.get("[data-verb=void]").trigger("click");
    await flushPromises();
    expect(promptMock).toHaveBeenCalledTimes(1);
    expect(api.voidExpense).not.toHaveBeenCalled();
    w.unmount();
  });

  it("a row with no actions opens a record with none", async () => {
    const w = await mountPage();
    await rowEl(w, "e3").trigger("click");
    await flushPromises();
    expect(w.find("[data-testid=expense-record]").exists()).toBe(true);
    expect(w.get("section.sheet footer").findAll("[data-verb]")).toHaveLength(0);
    w.unmount();
  });
});

describe("New expense", () => {
  it("opens a sheet with a camera input, sent through the existing receipt upload", async () => {
    const w = await mountPage();
    await w.get("[data-testid=primary]").trigger("click");
    await flushPromises();
    const sheet = w.get("section.sheet");
    expect(sheet.attributes("data-title")).toBe("New expense");
    const cam = sheet.get("[data-testid=expense-receipt-camera]");
    expect(cam.attributes("accept")).toBe("image/*");
    expect(cam.attributes("capture")).toBe("environment");
    expect(cam.attributes("type")).toBe("file");

    await sheet.get("#expense-title").setValue("Gate repair");
    await sheet.get("#expense-amount").setValue("80");
    const photo = new File(["x"], "receipt.jpg", { type: "image/jpeg" });
    Object.defineProperty(cam.element, "files", { value: [photo] });
    await cam.trigger("change");
    expect(sheet.get("[data-testid=expense-receipt-chosen]").text()).toBe("receipt.jpg");

    await sheet.get("form#expense-form").trigger("submit");
    await flushPromises();
    expect(api.uploadReceipt).toHaveBeenCalledWith(photo);
    expect(api.create).toHaveBeenCalledTimes(1);
    expect((api.create.mock.calls[0] as any)[0]).toMatchObject({ title: "Gate repair", receipt: "file-1" });
    expect((api.create.mock.calls[0] as any)[1]).toMatchObject({ submit: false });
    expect(fitPhotoMock).not.toHaveBeenCalled();
    w.unmount();
  });

  async function openWithCamera() {
    const w = await mountPage();
    await w.get("[data-testid=primary]").trigger("click");
    await flushPromises();
    const sheet = w.get("section.sheet");
    return { w, sheet, cam: sheet.get("[data-testid=expense-receipt-camera]") };
  }

  it("a photo over 4 MB is redrawn to fit, saying so while it runs, and the smaller one is sent", async () => {
    const { w, sheet, cam } = await openWithCamera();
    const big = sized("IMG_0042.HEIC", "image/heic", 7 * MB);
    const small = sized("IMG_0042.jpg", "image/jpeg", 2 * MB);
    let finish!: (v: unknown) => void;
    fitPhotoMock.mockReturnValue(new Promise((r) => (finish = r)));
    Object.defineProperty(cam.element, "files", { value: [big] });
    await cam.trigger("change");
    expect(sheet.get("[data-testid=expense-receipt-preparing]").text()).toBe("Preparing photo…");
    expect(fitPhotoMock).toHaveBeenCalledWith(big, expect.objectContaining({ maxBytes: 4 * MB }));
    finish({ file: small, status: "resized" });
    await flushPromises();
    expect(sheet.find("[data-testid=expense-receipt-preparing]").exists()).toBe(false);
    expect(sheet.get("[data-testid=expense-receipt-chosen]").text()).toBe("IMG_0042.jpg");

    await sheet.get("#expense-title").setValue("Gate repair");
    await sheet.get("#expense-amount").setValue("80");
    await sheet.get("form#expense-form").trigger("submit");
    await flushPromises();
    expect(api.uploadReceipt).toHaveBeenCalledWith(small);
    w.unmount();
  });

  it("a photo that still can't fit gets the old over-4 MB message and nothing is chosen", async () => {
    const { w, sheet, cam } = await openWithCamera();
    const big = sized("huge.jpg", "image/jpeg", 30 * MB);
    fitPhotoMock.mockResolvedValue({ file: big, status: "failed" });
    Object.defineProperty(cam.element, "files", { value: [big] });
    await cam.trigger("change");
    await flushPromises();
    expect(toast.error).toHaveBeenCalledWith("That file is over 4 MB. Save a smaller copy and try again.");
    expect(sheet.find("[data-testid=expense-receipt-chosen]").exists()).toBe(false);
    w.unmount();
  });

  it("a PDF over 4 MB is refused as before, never redrawn", async () => {
    const { w, sheet } = await openWithCamera();
    const input = sheet.get("[data-testid=expense-receipt-file]");
    Object.defineProperty(input.element, "files", { value: [sized("invoice.pdf", "application/pdf", 6 * MB)] });
    await input.trigger("change");
    await flushPromises();
    expect(fitPhotoMock).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("That file is over 4 MB. Save a smaller copy and try again.");
    w.unmount();
  });
});

describe("at the desk", () => {
  it("keeps every column and the Actions buttons, and rows do not open a record", async () => {
    compact.value = false;
    const w = await mountPage();
    const r = rowEl(w, "e1");
    expect(r.findAll("[data-cell]").map((c: any) => c.attributes("data-cell"))).toEqual(["title", "category", "expense_date", "amount", "status", "actions"]);
    expect(r.find("[data-testid=expense-row-more]").exists()).toBe(false);
    expect(r.find(".app-status-dot").exists()).toBe(false);
    expect(r.get("[data-cell=actions]").text()).toContain("Submit");
    await r.trigger("click");
    await flushPromises();
    expect(w.find("[data-testid=expense-record]").exists()).toBe(false);
    w.unmount();
  });
});

describe("no swipe", () => {
  it("money rows never swipe", () => {
    for (const f of ["app/pages/[slug]/admin/expenses/index.vue", "app/components/Expenses/RowMore.vue", "app/components/Expenses/RecordSheet.vue"]) {
      const src = readFileSync(resolve(__dirname, "../..", f), "utf8");
      expect(src).not.toMatch(/AppSwipeRow|useSwipe|swipe-actions/);
    }
  });
});

/**
 * Saving an expense (docs/spec-saving-state.md): the body and its target were
 * read after the receipt upload, so an expense opened meanwhile was the one
 * saved, with the first one's receipt.
 */
describe("saving an expense", () => {
  const choose = async (sheet: any, file: File) => {
    const input = sheet.get("[data-testid=expense-receipt-file]");
    Object.defineProperty(input.element, "files", { value: [file], configurable: true });
    await input.trigger("change");
  };

  it("saves the expense it was pressed on, even if another is opened during the upload", async () => {
    compact.value = false;
    const w = await mountPage();
    await w.get('[data-id=e1] [aria-label="Edit expense"]').trigger("click");
    await flushPromises();
    await choose(w.get("section.sheet"), new File(["x"], "r.pdf", { type: "application/pdf" }));
    let uploaded!: (id: string) => void;
    api.attachReceipt.mockReturnValueOnce(new Promise((r) => (uploaded = r)));
    await w.get("form#expense-form").trigger("submit");
    await flushPromises();
    createIntent!(); // a new, empty expense opens over it
    await flushPromises();
    await w.get("#expense-title").setValue("Another");
    uploaded("file-9");
    await flushPromises();
    expect(api.create).not.toHaveBeenCalled();
    expect(api.update).toHaveBeenCalledWith("e1", expect.objectContaining({ title: "Expense e1", receipt: "file-9" }), "org1");
    w.unmount();
  });

  it("a second try after a refusal sends the same receipt, not another copy", async () => {
    const w = await mountPage();
    createIntent!();
    await flushPromises();
    await w.get("#expense-title").setValue("Gate");
    await w.get("#expense-amount").setValue("80");
    await choose(w.get("section.sheet"), new File(["x"], "r.pdf", { type: "application/pdf" }));
    api.create.mockRejectedValueOnce(new Error("No."));
    await w.get("form#expense-form").trigger("submit");
    await flushPromises();
    await w.get("form#expense-form").trigger("submit");
    await flushPromises();
    expect(api.create).toHaveBeenCalledTimes(2);
    expect(api.uploadReceipt).toHaveBeenCalledTimes(1);
    w.unmount();
  });

  it("a refused void reaches the prompt, which keeps the reason", async () => {
    const w = await mountPage();
    const no = new Error("No.");
    api.voidExpense.mockRejectedValueOnce(no);
    let refused: unknown;
    promptMock.mockImplementationOnce(async (o: any) => (await o.save("Paid twice").catch((e: unknown) => (refused = e)), null));
    await rowEl(w, "e2").get("[data-verb=void]").trigger("click");
    await flushPromises();
    expect(api.voidExpense).toHaveBeenCalledWith("e2", "Paid twice", "org1");
    expect(refused).toBe(no);
    w.unmount();
  });

  it("only the pressed button says it is working", async () => {
    const real = (await import("../../app/components/App/Button.vue")).default;
    const w = await mountPage({ AppButton: real });
    createIntent!();
    await flushPromises();
    await w.get("#expense-title").setValue("Gate");
    await w.get("#expense-amount").setValue("80");
    api.create.mockReturnValueOnce(new Promise(() => {}));
    await w.get("form#expense-form").trigger("submit");
    await flushPromises();
    expect(w.get("section.sheet footer").findAll("button").map((b) => b.text())).toEqual(["Cancel", "Saving…", "Submit for Approval"]);
    expect(w.get("[data-testid=expense-submit]").find("i").exists()).toBe(false);
    w.unmount();
  });
});
