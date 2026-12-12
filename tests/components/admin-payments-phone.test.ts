/**
 * Admin Payments on a phone (docs/plan-ux-rollout.md W10.1): the phone leads
 * with who has paid (a facts sentence, then the unpaid households, the longest
 * late first). A household opens a sheet with Record a payment and Remind;
 * Select → Remind Selected opens the Remind sheet, whose Send confirms with the
 * household count and writes nothing on Cancel. No money verb is on a swipe.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, onBeforeUnmount, onMounted, resolveComponent } from "vue";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const confirmMock = vi.fn(async (_o: { title: string }) => true);
const saveDraft = vi.fn(async (_d: any) => ({ success: true, email: { id: "e1", status: "draft", subject: "s" } }));
const sendEmail = vi.fn(async (_d: any) => ({ success: true, emailId: "e1", stats: { total: 2, delivered: 2, failed: 0 } }));
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("useConfirm", () => ({ confirm: confirmMock }));
vi.stubGlobal("useEmailSystem", () => ({ saveDraft, sendEmail }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));

const { default: WhoPaid } = await import("../../app/components/Payment/WhoPaid.vue");
const { default: RemindSheet } = await import("../../app/components/Payment/RemindSheet.vue");
const { default: AppGroupedRow } = await import("../../app/components/App/GroupedRow.vue");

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
  props: ["open", "title", "detents", "confirmDiscard"],
  emits: ["update:open"],
  setup: (p, { slots }) => () => (p.open ? h("section", { class: "sheet", "data-title": p.title }, slots.default?.()) : null),
});
const AppGroupedList = defineComponent({
  inheritAttrs: false,
  props: ["as", "empty", "emptyTitle"],
  setup: (p, { slots, attrs }) => () => h(p.as || "div", attrs, p.empty ? [h("p", { class: "empty" }, p.emptyTitle)] : slots.default?.()),
});
const AppSelectionBar = defineComponent({
  props: ["count", "noun", "actions", "more"],
  emits: ["done"],
  setup: (p) => () =>
    h("div", { "data-testid": "selection-bar" }, [
      h("span", { "data-testid": "bar-count" }, String(p.count)),
      ...(p.actions as any[]).map((a) => h("button", { "data-testid": a.testid, onClick: () => a.run() }, a.label)),
    ]),
});
const RecordSheet = defineComponent({
  props: ["open", "orgId", "prefill"],
  setup: (p) => () => (p.open ? h("div", { "data-testid": "record-sheet", "data-member": p.prefill?.memberId }) : null),
});

const today = new Date().toLocaleDateString("en-CA");
const daysAgo = (n: number) => {
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};
const charge = (id: string, memberId: string | null, who: string, due: string, amount: number, remaining: number) => ({
  id, title: `Dues ${id}`, who, unit: memberId ? `Unit ${id}` : "", memberId, due, amount, remaining,
});
const summary = {
  billed: { ids: ["c1", "c2", "c3"] },
  outstanding: { amount: 650, ids: ["c2", "c3", "c4"] },
  chargeRows: [
    charge("c1", "m1", "Ava Paid", daysAgo(2), 300, 0),
    charge("c2", "m2", "Ben Late", daysAgo(10), 300, 300),
    charge("c3", null, "Cy Nomember", daysAgo(2), 300, 230),
    charge("c4", "m4", "Dee Older", daysAgo(40), 120, 120),
  ],
};

const components = {
  AppGroupedList, AppGroupedRow, AppButton, AppBottomSheet, AppSelectionBar, AppInput: field, AppTextarea: field,
  Label: pass("label"), Icon: pass("i"), PaymentRemindSheet: RemindSheet, ReceivablesRecordPaymentSheet: RecordSheet,
};

function mountList(props: Record<string, unknown> = {}) {
  return mount(WhoPaid, {
    props: { orgId: "org1", summary, canRemind: true, canRecord: true, communityName: "Harborview", payLink: "https://x.test/demo/payments", ...props },
    attachTo: document.body,
    global: { components, stubs: { NuxtLink: pass("a") } },
  });
}

beforeEach(() => {
  confirmMock.mockReset().mockResolvedValue(true);
  saveDraft.mockClear();
  sendEmail.mockClear();
});

describe("who has paid, on a phone", () => {
  it("leads with the facts sentence, then the unpaid, the longest late first", () => {
    const w = mountList();
    expect(w.find("[data-testid=who-paid-facts]").text()).toBe("1 of 3 households paid · $650.00 outstanding");
    const rows = w.findAll("[data-testid=who-paid-row]");
    expect(rows.map((r) => r.text().split("\n")[0])).toHaveLength(3);
    expect(rows[0]!.text()).toContain("Dee Older");
    expect(rows[0]!.text()).toContain("40 days late");
    expect(rows[0]!.text()).toContain("$120.00");
    expect(rows[1]!.text()).toContain("Ben Late");
  });

  it("puts no money verb on a swipe: the list has no swipe rows", () => {
    const src = (f: string) => readFileSync(resolve(__dirname, "../..", f), "utf8");
    for (const f of ["app/components/Payment/WhoPaid.vue", "app/components/Payment/RemindSheet.vue", "app/pages/[slug]/admin/payments/index.vue"]) {
      expect(src(f)).not.toMatch(/<AppSwipeRow|AppSwipeList|useSwipeRow/);
    }
  });

  it("a household opens a sheet with Record a payment (on that household) and Remind", async () => {
    const w = mountList();
    await w.findAll("[data-testid=who-paid-row]")[1]!.trigger("click");
    expect(w.find("[data-testid=household-sheet]").text()).toContain("Owes $300.00");
    await w.find("[data-testid=household-record]").trigger("click");
    await flushPromises();
    expect(w.find("[data-testid=record-sheet]").attributes("data-member")).toBe("m2");
  });

  it("hides Remind and Select from someone who may only record", async () => {
    const w = mountList({ canRemind: false });
    expect(w.find("[data-testid=who-paid-select]").exists()).toBe(false);
    await w.findAll("[data-testid=who-paid-row]")[0]!.trigger("click");
    expect(w.find("[data-testid=household-remind]").exists()).toBe(false);
  });

  it("Remind Selected opens the sheet; Send confirms with the household count and writes nothing on Cancel", async () => {
    confirmMock.mockResolvedValue(false);
    const w = mountList();
    await w.find("[data-testid=who-paid-select]").trigger("click");
    const rows = w.findAll("[data-testid=who-paid-row]");
    await rows[0]!.trigger("click");
    await rows[1]!.trigger("click");
    expect(w.find("[data-testid=bar-count]").text()).toBe("2");
    await w.find("[data-testid=remind-selected]").trigger("click");
    await flushPromises();
    expect(w.find("[data-testid=remind-sheet]").exists()).toBe(true);
    await w.find("[data-testid=remind-sheet]").trigger("submit");
    await flushPromises();
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(confirmMock.mock.calls[0]![0].title).toBe("Remind 2 households?");
    expect(saveDraft).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("on yes, sends one email to the chosen members", async () => {
    const w = mountList();
    await w.find("[data-testid=who-paid-select]").trigger("click");
    const rows = w.findAll("[data-testid=who-paid-row]");
    await rows[0]!.trigger("click");
    await rows[1]!.trigger("click");
    await w.find("[data-testid=remind-selected]").trigger("click");
    await flushPromises();
    await w.find("[data-testid=remind-sheet]").trigger("submit");
    await flushPromises();
    expect(saveDraft).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const sent = sendEmail.mock.calls[0]![0];
    expect(sent.recipientFilter).toBe("custom");
    expect(sent.recipientIds.sort()).toEqual(["m2", "m4"]);
    expect(sent.content).toContain("https://x.test/demo/payments");
  });

  it("names a household it cannot reach and counts only those it can", async () => {
    const w = mountList();
    await w.find("[data-testid=who-paid-select]").trigger("click");
    for (const r of w.findAll("[data-testid=who-paid-row]")) await r.trigger("click");
    await w.find("[data-testid=remind-selected]").trigger("click");
    await flushPromises();
    expect(w.find("[data-testid=remind-unreachable]").text()).toContain("Cy Nomember");
    await w.find("[data-testid=remind-sheet]").trigger("submit");
    await flushPromises();
    expect(confirmMock.mock.calls[0]![0].title).toBe("Remind 2 households?");
  });
});
