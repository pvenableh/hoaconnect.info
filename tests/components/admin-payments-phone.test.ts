/**
 * Admin Payments on a phone (docs/plan-ux-rollout.md W10.1, grown into the
 * collections desk, docs/spec-payments-desk.md §5): the phone leads with who
 * has paid (a facts sentence, the month's figures, then who is late in three
 * stages). A household opens a sheet with Record Payment, Send Reminder Now and
 * Statement; Select → Remind opens the sheet, which asks the reminders route
 * for a dry run (who it reaches, who is left out and why); its Send confirms
 * with the household count and sends nothing on Cancel. No money verb is on a
 * swipe. No email is sent: the routes are fakes.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, onBeforeUnmount, onMounted, resolveComponent } from "vue";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { EmptyStandIn } from "../helpers/stand-ins";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const confirmMock = vi.fn(async (_o: { title: string }) => true);
vi.mock("#core/app/composables/useShortcuts", () => ({ useShortcuts: () => {} }));
vi.mock("#core/app/composables/usePhoneLayout", async () => {
  const { ref } = await import("vue");
  return { usePhoneLayout: () => ref(true) };
});

const home = (key: string, memberId: string | null, name: string, stage: string, daysLate: number, owedCents: number, over: Record<string, unknown> = {}) => ({
  key, memberId, name, unitLabels: memberId ? [`Unit ${key}`] : [], owedCents, oldestDue: "2026-12-01", daysLate, stage,
  lastReminder: null, onItsWayCents: 0, heldCents: 0, autopay: false, email: null, chargeIds: [`c-${key}`], ...over,
});
const HOUSEHOLDS = [
  home("m4", "m4", "Dee Older", "past_grace", 40, 12000),
  home("m2", "m2", "Ben Late", "past_grace", 20, 30000),
  home("x3", null, "Cy Nomember", "past_grace", 18, 23000),
  home("m5", "m5", "Eve Waiting", "current", 0, 10000, { heldCents: 10000 }),
];
const deskOf = (access: Record<string, boolean> = {}, over: Record<string, unknown> = {}) => ({
  month: { key: "2026-12", start: "2026-12-01", end: "2026-12-31" },
  figures: { billedCents: 90000, collectedCents: 30000, ratePercent: 33, rateCollectedCents: 30000, outstandingCents: 75000, byFund: [] },
  ids: { billed: [], collected: [], rate: [], outstanding: [] },
  stages: [
    { stage: "reminded", households: 0, cents: 0 },
    { stage: "past_grace", households: 3, cents: 65000 },
    { stage: "sixty", households: 0, cents: 0 },
  ],
  households: HOUSEHOLDS,
  paid: { billed: 3, paid: 1 },
  lines: [],
  chargeRows: HOUSEHOLDS.map((h) => ({ id: h.chargeIds[0], title: `Dues ${h.key}`, who: h.name, unit: "", memberId: h.memberId, due: h.oldestDue, amount: h.owedCents / 100, remaining: h.owedCents / 100 })),
  graceDays: 15,
  booksStart: null,
  quickbooksLeads: false,
  access: { canRecord: true, canRemind: true, canStatements: true, canBill: true, ...access },
  ...over,
});

let desk = deskOf();
const fetchMock = vi.fn(async (url: string, o?: any) => {
  if (url === "/api/org/money/desk") return desk;
  if (url !== "/api/org/money/reminders") throw new Error(`unexpected ${url}`);
  const households = (o.body.memberIds as string[]).map((id) =>
    id === "m5"
      ? { memberId: id, chargeIds: [], outcome: "skipped", reason: "paid_ahead", reasonText: "Paid ahead: their credit has not posted yet", owedCents: 0 }
      : { memberId: id, chargeIds: [`c-${id}`], outcome: "sent", owedCents: HOUSEHOLDS.find((h) => h.memberId === id)!.owedCents },
  );
  const sent = households.filter((x) => x.outcome === "sent").length;
  return { success: true, dryRun: !!o.body.dryRun, sent, failed: 0, households };
});
const posts = () => fetchMock.mock.calls.filter((c) => c[0] === "/api/org/money/reminders");
const sends = () => posts().filter((c) => !c[1].body.dryRun);
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("useConfirm", () => ({ confirm: confirmMock }));
vi.stubGlobal("$fetch", fetchMock);
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));

const { default: CollectionsDesk } = await import("../../app/components/Payment/CollectionsDesk.vue");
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

const AppTabLine = defineComponent({
  props: ["modelValue", "items", "label"],
  emits: ["update:modelValue"],
  setup: (p, { emit }) => () =>
    h("nav", (p.items as any[]).map((t) => h("button", { "data-testid": `tab-${t.value}`, onClick: () => emit("update:modelValue", t.value) }, `${t.label} ${t.count}`))),
});

const components = {
  AppGroupedList, AppGroupedRow, AppButton, AppBottomSheet, AppSelectionBar, AppTabLine, AppInput: field, AppTextarea: field,
  AppEmptyState: EmptyStandIn, Label: pass("label"), Icon: pass("i"), Dialog: pass(), DialogContent: pass(), DialogHeader: pass(),
  DialogTitle: pass(), DialogDescription: pass(),
  PaymentWhoPaid: WhoPaid, PaymentRemindSheet: RemindSheet, PaymentDeskStatementSheet: pass(), ReceivablesRecordPaymentSheet: RecordSheet,
};

async function mountDesk() {
  const w = mount(CollectionsDesk, {
    props: { orgId: "org1" },
    attachTo: document.body,
    global: { components, stubs: { NuxtLink: pass("a"), Dialog: true } },
  });
  await flushPromises();
  return w;
}
const rowsOf = (w: Awaited<ReturnType<typeof mountDesk>>) => w.findAll("[data-testid=who-paid-row]");

beforeEach(() => {
  confirmMock.mockReset().mockResolvedValue(true);
  fetchMock.mockClear();
  desk = deskOf();
});

describe("the collections desk, on a phone", () => {
  it("leads with the facts sentence and the month's figures, then the stage someone is in", async () => {
    const w = await mountDesk();
    expect(w.find("[data-testid=who-paid-facts]").text()).toBe("1 of 3 households paid · $750.00 outstanding");
    expect(w.find("[data-testid=desk-billed]").text()).toContain("$900.00");
    expect(w.find("[data-testid=desk-collected]").text()).toContain("$300.00");
    expect(w.find("[data-testid=desk-rate]").text()).toContain("33%");
    // The rate says what it counts, so it never reads as Collected over Billed (8.3).
    expect(w.find("[data-testid=desk-rate]").text()).toMatch(/^33% of \w+ bills paid$/);
    expect(w.find("[data-testid=tab-past_grace]").text()).toContain("3");
    expect(rowsOf(w).map((r) => r.text())).toHaveLength(3);
    expect(rowsOf(w)[0]!.text()).toContain("Dee Older");
    expect(rowsOf(w)[0]!.text()).toContain("40 days late");
    expect(rowsOf(w)[0]!.text()).toContain("$120.00");
  });

  it("shows a home whose paid-ahead credit waits as not late", async () => {
    const w = await mountDesk();
    await w.find("[data-testid=tab-current]").trigger("click");
    expect(rowsOf(w)).toHaveLength(1);
    expect(rowsOf(w)[0]!.text()).toContain("Paid ahead, not posted yet");
    expect(rowsOf(w)[0]!.text()).not.toContain("days late");
  });

  it("says when the books start instead of showing figures for a month before them", async () => {
    desk = deskOf({}, { booksStart: "2027-01-01" });
    const w = await mountDesk();
    expect(w.find("[data-testid=desk-books-start]").text()).toContain("Your books in HOA Connect start");
    expect(w.find("[data-testid=desk-figures]").exists()).toBe(false);
  });

  it("puts no money verb on a swipe: the desk has no swipe rows", () => {
    const src = (f: string) => readFileSync(resolve(__dirname, "../..", f), "utf8");
    for (const f of ["CollectionsDesk", "WhoPaid", "RemindSheet", "DeskStatementSheet"].map((n) => `app/components/Payment/${n}.vue`).concat("app/pages/[slug]/admin/payments/index.vue")) {
      expect(src(f)).not.toMatch(/<AppSwipeRow|AppSwipeList|useSwipeRow/);
    }
  });

  it("a household opens a sheet with its three verbs; Record Payment is on that household", async () => {
    const w = await mountDesk();
    await rowsOf(w)[1]!.trigger("click");
    expect(w.find("[data-testid=household-sheet]").text()).toContain("Owes $300.00");
    expect(w.find("[data-testid=household-remind]").exists()).toBe(true);
    expect(w.find("[data-testid=household-statement]").exists()).toBe(true);
    await w.find("[data-testid=household-record]").trigger("click");
    await flushPromises();
    expect(w.find("[data-testid=record-sheet]").attributes("data-member")).toBe("m2");
  });

  it("shows only the verbs the server allows", async () => {
    desk = deskOf({ canRemind: false, canStatements: false });
    const w = await mountDesk();
    expect(w.find("[data-testid=who-paid-select]").exists()).toBe(false);
    await rowsOf(w)[0]!.trigger("click");
    expect(w.find("[data-testid=household-record]").exists()).toBe(true);
    expect(w.find("[data-testid=household-remind]").exists()).toBe(false);
    expect(w.find("[data-testid=household-statement]").exists()).toBe(false);
  });

  const chooseTwo = async (w: Awaited<ReturnType<typeof mountDesk>>) => {
    await w.find("[data-testid=who-paid-select]").trigger("click");
    await rowsOf(w)[0]!.trigger("click");
    await rowsOf(w)[1]!.trigger("click");
  };

  it("Remind opens the sheet; Send confirms with the household count and writes nothing on Cancel", async () => {
    confirmMock.mockResolvedValue(false);
    const w = await mountDesk();
    await chooseTwo(w);
    expect(w.find("[data-testid=bar-count]").text()).toBe("2");
    await w.find("[data-testid=remind-selected]").trigger("click");
    await flushPromises();
    await w.find("[data-testid=remind-sheet]").trigger("submit");
    await flushPromises();
    expect(confirmMock.mock.calls[0]![0].title).toBe("Remind 2 households?");
    expect(posts()).toHaveLength(1);
    expect(posts()[0]![1].body.dryRun).toBe(true);
    expect(sends()).toEqual([]);
  });

  it("on yes, sends to the chosen households with the note", async () => {
    const w = await mountDesk();
    await chooseTwo(w);
    await w.find("[data-testid=remind-selected]").trigger("click");
    await flushPromises();
    await w.find("[data-testid=remind-note]").setValue(" Gate code changes Friday ");
    await w.find("[data-testid=remind-sheet]").trigger("submit");
    await flushPromises();
    expect(sends()).toHaveLength(1);
    const body = sends()[0]![1].body;
    expect(body.orgId).toBe("org1");
    expect([...body.memberIds].sort()).toEqual(["m2", "m4"]);
    expect(body.note).toBe("Gate code changes Friday");
  });

  it("names a household the server leaves out, with why", async () => {
    const w = await mountDesk();
    await w.find("[data-testid=tab-current]").trigger("click");
    await rowsOf(w)[0]!.trigger("click");
    await w.find("[data-testid=household-remind]").trigger("click");
    await flushPromises();
    expect(w.find("[data-testid=remind-unreachable]").text()).toContain("Eve Waiting: Paid ahead: their credit has not posted yet");
    expect((w.find("[data-testid=remind-send]").element as HTMLButtonElement).disabled).toBe(true);
  });
});
