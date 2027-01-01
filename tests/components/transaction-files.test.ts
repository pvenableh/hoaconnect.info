/** Files on a past payment: the board's panel and the owners' list (docs/spec-transaction-files.md §5, §6). */
import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";
import { ref } from "vue";
import { useSaving } from "#core/app/composables/useSaving";

for (const k of ["ref", "shallowRef", "computed", "watch", "onMounted", "onBeforeUnmount", "useId", "nextTick"] as const) vi.stubGlobal(k, vue[k]);
vi.stubGlobal("useSaving", useSaving);
const asked: any[] = [];
let yes = true;
vi.stubGlobal("useConfirm", () => ({ confirm: async (o: any) => (asked.push(o), yes) }));
vi.mock("vue-sonner", () => ({ toast: { success: () => undefined, error: () => undefined } }));
const calls: Array<{ url: string; opts: any }> = [];
let reply: (url: string, opts: any) => unknown = () => ({});
vi.stubGlobal("$fetch", async (url: string, opts: any) => (calls.push({ url, opts }), reply(url, opts)));
URL.createObjectURL = () => "blob:made-up";
URL.revokeObjectURL = () => undefined;

const { default: RowFiles } = await import("~/components/PastBooks/RowFiles.vue");
const { default: PaymentFiles } = await import("~/components/Finances/PaymentFiles.vue");
const { useTransactionFiles } = await import("~/components/PastBooks/use-transaction-files");

const AppButton = { template: "<button><slot /></button>" };
const AppSwitch = { props: ["modelValue"], emits: ["update:modelValue"], template: `<input type="checkbox" :checked="modelValue" @change="$emit('update:modelValue', $event.target.checked)">` };
const global = { components: { AppButton, AppSwitch }, stubs: { Icon: true, Label: { template: "<label><slot /></label>" } } };
const id = (t: string) => `[data-testid="${t}"]`;

const row = (over = {}) => ({ id: "r1", date: "2026-01-05", amount: -250, name: "ACME", account: null, unit: null, vendor: null, lines: [{ kind: "expense", category: "maintenance", vendor: "v1", unit: null }], ...over });
const file = (over = {}) => ({ id: "f1", kind: "invoice", name: "bill.pdf", image: false, ownersSee: false, rowIds: ["r1"], rowTexts: [], by: "Ann Lee", at: "2027-01-01", ...over });

async function panel(files: any[], over: Record<string, unknown> = {}, canAttach = true) {
  reply = () => ({ ready: true, canAttach, memberNames: ["jane smith"], files });
  const org = ref("o1");
  const store = useTransactionFiles(org);
  await flushPromises();
  calls.length = 0;
  return { store, org, w: mount(RowFiles, { props: { orgId: "o1", row: row() as any, store, shared: false, ...over }, global }) };
}
async function choose(w: any, type = "application/pdf") {
  const input = w.get(id("row-file-input"));
  Object.defineProperty(input.element, "files", { value: [new File(["x"], "new.pdf", { type })], configurable: true });
  await input.trigger("change");
}
beforeEach(() => {
  calls.length = asked.length = 0;
  yes = true;
});

describe("the files on a row", () => {
  it("starts the switch where the rule puts it, follows the kind, and sends what is shown", async () => {
    const { w, store } = await panel([]);
    await choose(w);
    const see = () => (w.get(id("row-file-new-owners")).element as HTMLInputElement).checked;
    expect(see()).toBe(true);
    await w.get(id("row-file-new-kind")).setValue("check");
    expect(see()).toBe(false);
    expect(w.get(id("row-file-why")).text()).toContain("Board only. A check shows account numbers.");
    reply = () => ({ file: file({ kind: "check" }) });
    await w.get("form").trigger("submit");
    await flushPromises();
    const body = calls[0]!.opts.body as FormData;
    expect([body.get("kind"), body.get("ownersSee"), body.get("rowIds")]).toEqual(["check", "0", '["r1"]']);
    expect(store.ofRow("r1")).toHaveLength(1);
  });

  it("keeps a file that lands after the community changed out of the next one's list", async () => {
    const { w, store, org } = await panel([]);
    await choose(w);
    let land: (v: unknown) => void = () => undefined;
    reply = () => new Promise((r) => (land = r));
    await w.get("form").trigger("submit");
    reply = () => ({ ready: true, canAttach: true, memberNames: [], files: [] });
    org.value = "o2";
    await flushPromises();
    expect(store.ready).toBe(true);
    land({ file: file() });
    await flushPromises();
    expect(store.files).toEqual([]);
  });

  it("starts a resident's repayment board only", async () => {
    const { w } = await panel([], { row: row({ name: "ZELLE JANE SMITH" }) });
    await choose(w);
    expect(w.get(id("row-file-why")).text()).toContain("resident was paid back");
  });

  it("asks before owners see a hidden file, and not before hiding one", async () => {
    const { w } = await panel([file({ kind: "check" })]);
    yes = false;
    await w.get(id("row-file-owners")).setValue(true);
    await flushPromises();
    expect(asked[0].body).toContain("account and routing numbers");
    expect(calls).toHaveLength(0);
    yes = true;
    reply = () => ({ file: file({ kind: "check", ownersSee: true }) });
    (w.get(id("row-file-owners")).element as HTMLInputElement).checked = false;
    await w.get(id("row-file-owners")).setValue(true);
    await flushPromises();
    expect(calls[0]!.opts.body).toEqual({ orgId: "o1", ownersSee: true });
    await w.get(id("row-file-owners")).setValue(false);
    await flushPromises();
    expect(asked).toHaveLength(2);
    expect(calls[1]!.opts.body).toEqual({ orgId: "o1", ownersSee: false });
  });

  it("says when removing deletes the file, and when it stays on other payments", async () => {
    const { w, store } = await panel([file()]);
    reply = () => ({ file: null });
    await w.get(id("row-file-remove")).trigger("click");
    await flushPromises();
    expect(asked[0].title).toBe("Delete this file?");
    expect(store.ofRow("r1")).toEqual([]);
    const two = await panel([file({ rowIds: ["r1", "r2"] })]);
    yes = false;
    await two.w.get(id("row-file-remove")).trigger("click");
    await flushPromises();
    expect(asked[1].title).toBe("Take this file off this payment?");
  });

  it("is read only for someone who may not attach", async () => {
    const { w } = await panel([file()], {}, false);
    expect(w.text()).toContain("Board only");
    expect(w.find("form").exists()).toBe(false);
    expect(w.find(id("row-file-owners")).exists()).toBe(false);
  });
});

describe("Invoices and receipts on Finances", () => {
  const pay = (n: number, over = {}) => ({ id: `p${n}`, date: "2026-01-05", amount: -250, words: "Utilities", vendor: null, fundIds: ["op"], files: [{ id: `f${n}`, label: "Invoice" }], ...over });
  const show = async (payments: any[], over = {}) => {
    reply = () => ({ payments });
    const w = mount(PaymentFiles, { props: { orgId: "o1", year: 2026, month: null, fund: null, board: false, ...over }, global });
    await flushPromises();
    return w;
  };
  it("lists each payment with what opens, ten at a time", async () => {
    const w = await show([pay(0, { files: [{ id: "a", label: "Invoice" }, { id: "b", label: "Invoice" }] }), ...Array.from({ length: 11 }, (_, i) => pay(i + 1))]);
    expect(w.findAll(id("finances-file-row"))).toHaveLength(10);
    expect(w.findAll("a").slice(0, 2).map((a) => a.text())).toEqual(["Invoice 1", "Invoice 2"]);
    expect(w.get("a").attributes("href")).toBe("/api/org/money/payment-files/a?orgId=o1");
    await w.get(id("finances-files-more")).trigger("click");
    expect(w.findAll(id("finances-file-row"))).toHaveLength(12);
  });
  it("follows the page's month and fund, and is absent with nothing to show", async () => {
    const w = await show([pay(1), pay(2, { date: "2026-02-01", fundIds: ["res"] })], { month: "2026-02" });
    expect(w.findAll(id("finances-file-row"))).toHaveLength(1);
    await w.setProps({ fund: "op" });
    expect(w.find(id("finances-files")).exists()).toBe(false);
    expect((await show([])).find("section").exists()).toBe(false);
  });
});
