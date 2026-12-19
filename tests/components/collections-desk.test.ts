/**
 * The collections desk at a desk (docs/spec-payments-desk.md §5): a table of
 * the stage's households with checkboxes and an inline bulk bar, and the
 * statement sheet, which confirms with the household count and keeps asking
 * the server until none are left. The phone's form is in
 * admin-payments-phone.test.ts. No email is sent: the routes are fakes.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, onBeforeUnmount, onMounted, resolveComponent, shallowRef } from "vue";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { TabLineStandIn, EmptyStandIn } from "../helpers/stand-ins";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("#core/app/composables/useShortcuts", () => ({ useShortcuts: () => {} }));
vi.mock("#core/app/composables/usePhoneLayout", async () => {
  const { ref } = await import("vue");
  return { usePhoneLayout: () => ref(false) };
});

const confirmMock = vi.fn(async (_o: { title: string }) => true);
const home = (key: string, name: string) => ({
  key, memberId: key, name, unitLabels: [`Unit ${key}`], owedCents: 12000, oldestDue: "2026-10-01", daysLate: 70, stage: "sixty",
  lastReminder: null, onItsWayCents: 0, heldCents: 0, autopay: false, email: null, chargeIds: [`c-${key}`],
});
const HOUSEHOLDS = [home("m1", "Ava Home"), home("m2", "Ben Home")];
const desk = {
  month: { key: "2026-12", start: "2026-12-01", end: "2026-12-31" },
  figures: { billedCents: 24000, collectedCents: 0, ratePercent: 0, rateCollectedCents: 0, outstandingCents: 24000, byFund: [] },
  ids: { billed: ["c-m1"], collected: [], rate: [], outstanding: [] },
  stages: [{ stage: "sixty", households: 2, cents: 24000 }],
  households: HOUSEHOLDS,
  paid: { billed: 2, paid: 0 },
  lines: [],
  chargeRows: [{ id: "c-m1", title: "December dues", who: "Ava Home", unit: "Unit m1", memberId: "m1", due: "2026-12-01", amount: 120, remaining: 120 }],
  graceDays: 15,
  booksStart: null,
  quickbooksLeads: false,
  access: { canRecord: true, canRemind: true, canStatements: true, canBill: true },
};
const sent: Array<{ memberIds: string[] }> = [];
const asks: { value: Record<string, { movable: boolean; pending: boolean }> | null } = { value: null };
const asked: Array<{ url: string; body: any }> = [];
const willPost = { rows: [] as any[], canSkip: true };
const skipped: any[] = [];
const fetchMock = vi.fn(async (url: string, o?: any) => {
  if (url === "/api/org/money/desk") return { ...desk, asks: asks.value };
  if (url === "/api/org/receivables/people") return { households: [{ id: "m1", name: "Ava Home" }, { id: "m2", name: "Ben Home" }] };
  if (url.startsWith("/api/org/money/charges/")) {
    asked.push({ url, body: o.body });
    return {};
  }
  if (url === "/api/org/money/will-post") return { rows: [...willPost.rows], canSkip: willPost.canSkip };
  if (url === "/api/org/money/will-post/skip") {
    skipped.push(o.body);
    willPost.rows = willPost.rows.filter((r) => !(r.parentId === o.body.parentId && r.kind === o.body.kind));
    return { skipped: true };
  }
  if (url !== "/api/org/money/statements/send") throw new Error(`unexpected ${url}`);
  sent.push({ memberIds: [...o.body.memberIds] });
  // One household a request, to show the loop.
  return { sent: 1, failed: 0, skipped: { noEmail: 0, notFound: 0 }, remaining: o.body.memberIds.slice(1) };
});
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("shallowRef", shallowRef);
vi.stubGlobal("useConfirm", () => ({ confirm: confirmMock }));
vi.stubGlobal("$fetch", fetchMock);
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));

const { default: CollectionsDesk } = await import("../../app/components/Payment/CollectionsDesk.vue");
const { default: WillPost } = await import("../../app/components/Payment/WillPost.vue");
const { default: StatementSheet } = await import("../../app/components/Payment/DeskStatementSheet.vue");
const { default: AskSheet } = await import("../../app/components/Payment/DeskAskSheet.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) });
const AppBottomSheet = defineComponent({
  props: ["open", "title", "detents", "confirmDiscard"],
  setup: (p, { slots }) => () => (p.open ? h("section", { "data-title": p.title }, slots.default?.()) : null),
});
const Checkbox = defineComponent({
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { emit, attrs }) => () => h("input", { ...attrs, type: "checkbox", checked: p.modelValue, onChange: () => emit("update:modelValue", !p.modelValue) }),
});
const AppDataTable = defineComponent({
  props: ["columns", "rows", "rowKey", "emptyTitle", "sort"],
  emits: ["row-click", "update:sort"],
  setup: (p, { slots, emit }) => () =>
    h(
      "table",
      (p.rows as any[]).map((row) =>
        h(
          "tr",
          { "data-testid": "desk-row", onClick: () => emit("row-click", row) },
          (p.columns as any[]).map((c) => h("td", slots[`cell-${c.key}`]?.({ row }) ?? String(c.value ? c.value(row) : (row[c.key] ?? "")))),
        ),
      ),
    ),
});
const Status = defineComponent({ props: ["tone", "label"], setup: (p) => () => h("span", { "data-tone": p.tone }, p.label) });

const components = {
  AppButton, AppBottomSheet, Checkbox, AppDataTable, AppStatusDot: Status, AppTabLine: TabLineStandIn, AppEmptyState: EmptyStandIn, Icon: pass("i"),
  AppGroupedList: pass("ul"), AppDropdownMenuContent: pass(), DropdownMenu: pass(), DropdownMenuTrigger: pass(), DropdownMenuItem: AppButton,
  AppSelectionBar: pass(), Dialog: pass(), DialogContent: pass(), DialogHeader: pass(), DialogTitle: pass(), DialogDescription: pass(), Label: pass("label"),
  DateInput: pass("input"), PaymentDeskStatementSheet: StatementSheet, PaymentRemindSheet: pass(), ReceivablesRecordPaymentSheet: pass(), PaymentWhoPaid: pass(),
  PaymentWillPost: WillPost, PaymentDeskAskSheet: AskSheet, AppInput: pass("input"), Select: pass(), AppSelectTrigger: pass(), SelectValue: pass(), AppSelectContent: pass(), SelectItem: pass(),
  AppTextarea: defineComponent({ props: ["modelValue"], emits: ["update:modelValue"], setup: (p, { emit, attrs }) => () => h("textarea", { ...attrs, value: p.modelValue, onInput: (e: any) => emit("update:modelValue", e.target.value) }) }),
  AppGroupedRow: defineComponent({
    props: ["title", "meta"],
    setup: (p, { slots }) => () => h("li", { "data-testid": "grouped-row" }, [p.title, p.meta ? h("small", { "data-meta": "" }, p.meta) : null, slots.trailing?.()]),
  }),
};

async function mountDesk(props: Record<string, unknown> = {}) {
  const w = mount(CollectionsDesk, { props: { orgId: "org1", ...props }, global: { components } });
  await flushPromises();
  return w;
}

beforeEach(() => {
  confirmMock.mockReset().mockResolvedValue(true);
  fetchMock.mockClear();
  sent.length = 0;
  willPost.rows = [];
  willPost.canSkip = true;
  skipped.length = 0;
  asks.value = null;
  asked.length = 0;
});

describe("the collections desk, at a desk", () => {
  it("lists the stage in a table with the stage named once, and selects into a bulk bar", async () => {
    const w = await mountDesk();
    const rows = w.findAll("[data-testid=desk-row]");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.find("[data-tone=bad]").text()).toBe("60+ days");
    expect(w.find("[data-testid=desk-bulk-bar]").exists()).toBe(false);
    await rows[0]!.find("input[type=checkbox]").trigger("change");
    expect(w.find("[data-testid=desk-bulk-bar]").text()).toContain("1 household selected");
    expect(w.find("[data-testid=desk-bulk-download]").exists()).toBe(true);
  });

  it("emails statements only after a yes, and asks again until none are left", async () => {
    const w = await mountDesk();
    for (const r of w.findAll("[data-testid=desk-row]")) await r.find("input[type=checkbox]").trigger("change");
    await w.find("[data-testid=desk-bulk-send]").trigger("click");
    await flushPromises();
    confirmMock.mockResolvedValueOnce(false);
    await w.find("[data-testid=desk-statement-sheet]").trigger("submit");
    await flushPromises();
    expect(confirmMock.mock.calls[0]![0].title).toBe("Email statements to 2 households?");
    expect(sent).toEqual([]);

    await w.find("[data-testid=desk-statement-sheet]").trigger("submit");
    await flushPromises();
    expect(sent.map((s) => s.memberIds)).toEqual([["m1", "m2"], ["m2"]]);
  });

  it("is what a manager's Who Owes tab shows, with no links into the board's pages", () => {
    const page = readFileSync(resolve(__dirname, "../..", "app/components/pages/ReceivablesPage.vue"), "utf8");
    expect(page).toContain(`{ value: "who-owes", label: "Who Owes" }`);
    expect(page).toMatch(/<PaymentCollectionsDesk[^>]*:charge-links="false"/);
  });
});

describe("fees and interest that will post (§19.7, §19.8)", () => {
  const row = (kind: "late_fee" | "interest", cents: number, label: string) => ({
    kind, parentId: "c1", parentTitle: "December dues", memberId: "m1", name: "Jane Smith", unitId: "u", unit: "4B", cents, period: kind === "late_fee" ? "once" : "2026-12", label,
  });
  const two = () => [row("late_fee", 2500, "Late fee $25.00 on December dues"), row("interest", 658, "Interest $6.58 on December dues, Dec 1–31")];

  it("is hidden when nothing will post", async () => {
    expect((await mountDesk()).find("[data-testid=will-post]").exists()).toBe(false);
  });

  it("groups a household's lines, and Skip asks first then posts that line", async () => {
    willPost.rows = two();
    const w = await mountDesk();
    const groups = w.findAll("[data-testid=will-post-group]");
    expect(groups).toHaveLength(1);
    expect(groups[0]!.text()).toContain("Jane Smith · Unit 4B");
    expect(groups[0]!.text()).toContain("Interest $6.58 on December dues, Dec 1–31");

    confirmMock.mockResolvedValueOnce(false);
    await w.findAll("[data-testid=will-post-skip]")[0]!.trigger("click");
    await flushPromises();
    expect(confirmMock.mock.calls[0]![0].title).toBe("Skip this $25.00 late fee for Jane Smith?");
    expect(skipped).toEqual([]);

    await w.findAll("[data-testid=will-post-skip]")[0]!.trigger("click");
    await flushPromises();
    expect(skipped).toEqual([{ orgId: "org1", parentId: "c1", kind: "late_fee", period: "once", cents: 2500 }]);
    expect(w.findAll("[data-testid=will-post-skip]")).toHaveLength(1);
  });

  it("has no Skip for a reader without money:bill", async () => {
    willPost.rows = two();
    willPost.canSkip = false;
    const w = await mountDesk();
    expect(w.find("[data-testid=will-post]").exists()).toBe(true);
    expect(w.find("[data-testid=will-post-skip]").exists()).toBe(false);
  });
});

describe("a manager's Ask to Waive and Move (plan-payments-easy 4.15)", () => {
  const openFirst = async (props: Record<string, unknown>) => {
    const w = await mountDesk(props);
    await w.findAll("[data-testid=desk-row]")[0]!.trigger("click");
    return w;
  };

  it("has no button when the desk says nothing may be asked, or on the board's desk", async () => {
    const none = await openFirst({ chargeLinks: false });
    expect(none.find("[data-testid=household-sheet]").exists()).toBe(true);
    expect(none.find("[data-testid=household-ask-waive]").exists()).toBe(false);
    asks.value = { "c-m1": { movable: true, pending: false } };
    expect((await openFirst({})).find("[data-testid=household-ask-waive]").exists()).toBe(false);
  });

  it("says a charge is waiting instead of offering it again, and offers Move only when it can move", async () => {
    asks.value = { "c-m1": { movable: false, pending: true } };
    const waitingOne = await openFirst({ chargeLinks: false });
    expect(waitingOne.find("[data-testid=household-ask-waiting]").text()).toBe("Waiting on the board");
    expect(waitingOne.find("[data-testid=household-ask-waive]").exists()).toBe(false);
    asks.value = { "c-m1": { movable: false, pending: false } };
    const paid = await openFirst({ chargeLinks: false });
    expect(paid.find("[data-testid=household-ask-waive]").exists()).toBe(true);
    expect(paid.find("[data-testid=household-ask-move]").exists()).toBe(false);
  });

  it("sends the waiver with its reason and reads the desk again", async () => {
    asks.value = { "c-m1": { movable: true, pending: false } };
    const w = await openFirst({ chargeLinks: false });
    await w.find("[data-testid=household-ask-waive]").trigger("click");
    await flushPromises();
    await w.find("textarea").setValue("Storm damage");
    fetchMock.mockClear();
    await w.find("[data-testid=desk-ask-form]").trigger("submit");
    await flushPromises();
    expect(asked).toEqual([{ url: "/api/org/money/charges/c-m1/waive", body: { orgId: "org1", reason: "Storm damage" } }]);
    expect(fetchMock.mock.calls.some(([u]) => u === "/api/org/money/desk")).toBe(true);
  });
});

describe("a household's charges that share a title (7.3 walk)", () => {
  it("name their fund, so a plan payment billed in two funds reads as two parts", async () => {
    const plan = (id: string, fund: string, amount: number) =>
      ({ id, title: "Payment plan 1 of 6", who: "Ava Home", unit: "Unit m1", memberId: "m1", due: "2027-01-01", amount, remaining: amount, fund });
    const before = { households: desk.households, chargeRows: desk.chargeRows };
    desk.households = [{ ...home("m1", "Ava Home"), chargeIds: ["p-op", "p-res", "c-m1"] }, home("m2", "Ben Home")];
    desk.chargeRows = [plan("p-op", "Operating", 68.16), plan("p-res", "Reserve", 37.94), { ...desk.chargeRows[0]!, fund: "Operating" }] as any;
    try {
      const w = await mountDesk({ chargeLinks: false });
      await w.findAll("[data-testid=desk-row]")[0]!.trigger("click");
      const metas = w.find("[data-testid=household-sheet]").findAll("[data-meta]").map((m) => m.text());
      expect(metas).toContain("Operating · Due Jan 1");
      expect(metas).toContain("Reserve · Due Jan 1");
      // A title nobody else has keeps its plain due date.
      expect(metas.some((m) => m.startsWith("Due Dec"))).toBe(true);
    } finally {
      desk.households = before.households;
      desk.chargeRows = before.chargeRows;
    }
  });
});
