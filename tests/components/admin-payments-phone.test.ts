/**
 * Admin Payments on a phone (docs/plan-ux-rollout.md W10.1): the phone leads
 * with who has paid (a facts sentence, then the unpaid households, the longest
 * late first). A household opens a sheet with Record a payment and Remind;
 * Select → Remind Selected opens the Remind sheet, which asks the remind route
 * for a dry run (who it reaches, who is left out and why); its Send confirms
 * with the household count and sends nothing on Cancel. No money verb is on a
 * swipe. No email is sent: the route is a fake.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, onBeforeUnmount, onMounted, resolveComponent } from "vue";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const confirmMock = vi.fn(async (_o: { title: string }) => true);
// The remind route: a charge whose household names no member reaches no one.
const MEMBER_OF: Record<string, string | null> = { c1: "m1", c2: "m2", c3: null, c4: "m4" };
const fetchMock = vi.fn(async (url: string, o: { body: { chargeIds: string[]; dryRun?: boolean } }) => {
  if (url !== "/api/org/payments/remind") throw new Error(`unexpected ${url}`);
  const households = o.body.chargeIds.map((id) =>
    MEMBER_OF[id]
      ? { memberId: MEMBER_OF[id], chargeIds: [id], outcome: "sent", recipients: 1 }
      : { memberId: null, chargeIds: [id], outcome: "skipped", reason: "no_account", reasonText: "No one in the household has an app account", recipients: 0 },
  );
  const sent = households.filter((x) => x.outcome === "sent").length;
  return { success: true, dryRun: !!o.body.dryRun, sent, skipped: households.length - sent, failed: 0, households };
});
const sends = () => fetchMock.mock.calls.filter((c) => !c[1].body.dryRun);
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("useConfirm", () => ({ confirm: confirmMock }));
vi.stubGlobal("$fetch", fetchMock);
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
    props: { orgId: "org1", summary, canRemind: true, canRecord: true, ...props },
    attachTo: document.body,
    global: { components, stubs: { NuxtLink: pass("a") } },
  });
}

beforeEach(() => {
  confirmMock.mockReset().mockResolvedValue(true);
  fetchMock.mockClear();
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
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![1].body.dryRun).toBe(true);
    expect(sends()).toEqual([]);
  });

  it("on yes, asks the remind route to send for the chosen households' charges", async () => {
    const w = mountList();
    await w.find("[data-testid=who-paid-select]").trigger("click");
    const rows = w.findAll("[data-testid=who-paid-row]");
    await rows[0]!.trigger("click");
    await rows[1]!.trigger("click");
    await w.find("[data-testid=remind-selected]").trigger("click");
    await flushPromises();
    await w.find("[data-testid=remind-sheet]").trigger("submit");
    await flushPromises();
    expect(sends()).toHaveLength(1);
    const sent = sends()[0]![1].body as any;
    expect(sent.orgId).toBe("org1");
    expect(sent.chargeIds.sort()).toEqual(["c2", "c4"]);
    expect(sent.dryRun).toBe(false);
  });

  it("names a household the server leaves out, with why, and counts only those it reaches", async () => {
    const w = mountList();
    await w.find("[data-testid=who-paid-select]").trigger("click");
    for (const r of w.findAll("[data-testid=who-paid-row]")) await r.trigger("click");
    await w.find("[data-testid=remind-selected]").trigger("click");
    await flushPromises();
    expect(w.find("[data-testid=remind-unreachable]").text()).toContain("Cy Nomember: No one in the household has an app account");
    await w.find("[data-testid=remind-sheet]").trigger("submit");
    await flushPromises();
    expect(confirmMock.mock.calls[0]![0].title).toBe("Remind 2 households?");
  });
});
