/**
 * Receivables on a phone (docs/plan-ux-rollout.md W10.3): the Receive tab leads
 * with Record a Check (the page opens the Record a payment sheet), then the open
 * deposit and Close Deposit (its sheet), its payments as grouped rows with the
 * running total; Aging is one row a household on a phone; Payments and
 * Deposits are grouped lists with their actions in ⋯. No money verb on a swipe.
 */
import { describe, it, expect, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref, resolveComponent } from "vue";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { SegmentedStandIn, EmptyStandIn } from "../helpers/stand-ins";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn(async () => true), prompt: vi.fn() }));

// useAsyncData: whatever the test sets next, already loaded.
let next: unknown = null;
vi.stubGlobal("useAsyncData", () => ({ data: ref(next), status: ref("success"), error: ref(null), refresh: vi.fn() }));

const { default: ReceiveTab } = await import("../../app/components/Receivables/ReceiveTab.vue");
const { default: AgingTab } = await import("../../app/components/Receivables/AgingTab.vue");
const { default: AppGroupedRow } = await import("../../app/components/App/GroupedRow.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) });
const AppGroupedList = defineComponent({ inheritAttrs: false, props: ["as"], setup: (p, { slots, attrs }) => () => h(p.as || "div", attrs, slots.default?.()) });
const components = { AppButton, AppGroupedList, AppGroupedRow, AppEmptyState: EmptyStandIn, Icon: pass("i"), AppSegmentedControl: SegmentedStandIn };

const payment = (id: string, name: string, amount: number, receivedOn: string) => ({
  id, memberName: name, amount, receivedOn, method: "check", reference: `10${id}`, offline: true, status: "succeeded", allocations: [],
});

describe("the Receive tab on a phone", () => {
  const deposit = { id: "d1", status: "open", count: 2, total: 500, reference: "77", depositDate: null, bankTotal: null, difference: null };
  next = { deposits: [deposit], payments: [payment("2", "Ben Home", 200, "2026-12-10"), payment("1", "Ava Home", 300, "2026-12-09")], recent: [], off: false };

  it("leads with Record a Check, then the deposit and Close Deposit", async () => {
    const w = mount(ReceiveTab, { props: { orgId: "org1", canRecord: true, version: 0 }, global: { components } });
    await flushPromises();
    const html = w.html();
    expect(html.indexOf("record-check")).toBeLessThan(html.indexOf("open-deposit"));
    await w.find("[data-testid=record-check]").trigger("click");
    expect(w.emitted("record")).toHaveLength(1);
    await w.find("[data-testid=close-deposit]").trigger("click");
    expect(w.emitted("close")![0]).toEqual([deposit]);
  });

  it("lists the deposit's payments as grouped rows with the running total", async () => {
    const w = mount(ReceiveTab, { props: { orgId: "org1", canRecord: true, version: 0 }, global: { components } });
    await flushPromises();
    const rows = w.find("[data-testid=deposit-payments]").findAll("li");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.text()).toContain("Ben Home");
    expect(rows[0]!.text()).toContain("$200.00");
    expect(rows[0]!.text()).toContain("$500.00 so far");
    expect(rows[1]!.text()).toContain("$300.00 so far");
  });

  it("shows no Record a Check to someone who may not record", async () => {
    const w = mount(ReceiveTab, { props: { orgId: "org1", canRecord: false, version: 0 }, global: { components } });
    await flushPromises();
    expect(w.find("[data-testid=record-check]").exists()).toBe(false);
    expect(w.find("[data-testid=close-deposit]").exists()).toBe(false);
  });
});

describe("Aging on a phone", () => {
  it("is one row a household: what it owes, its oldest late bucket", async () => {
    next = {
      funds: [
        {
          fundId: "op",
          fundName: "Operating",
          report: {
            rows: [
              { memberId: "m1", memberName: "Ava Home", current: 0, d1_30: 0, d31_60: 120, d61_90: 0, d90_plus: 0, outstanding: 120, oldestDueDate: "2026-10-01" },
              { memberId: "m2", memberName: "Ben Home", current: 300, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, outstanding: 300, oldestDueDate: null },
            ],
            totals: { current: 300, d1_30: 0, d31_60: 120, d61_90: 0, d90_plus: 0, outstanding: 420 },
          },
        },
      ],
    };
    const w = mount(AgingTab, { props: { orgId: "org1", version: 0 }, global: { components } });
    await flushPromises();
    const rows = w.find("[data-testid=aging-phone-list]").findAll("li");
    expect(rows[0]!.text()).toContain("31-60 days: $120.00");
    expect(rows[0]!.text()).toContain("$120.00");
    expect(rows[1]!.text()).toContain("Not yet due");
    // The desk keeps every bucket in its table.
    expect(w.find("table").exists()).toBe(true);
  });
});

describe("no money verb on a swipe", () => {
  it("Receivables uses no swipe rows", () => {
    const dir = resolve(__dirname, "../../app/components/Receivables");
    const files = readdirSync(dir).filter((f) => f.endsWith(".vue")).map((f) => resolve(dir, f));
    files.push(resolve(__dirname, "../../app/components/pages/ReceivablesPage.vue"));
    for (const f of files) expect(readFileSync(f, "utf8")).not.toMatch(/AppSwipeRow|AppSwipeList|useSwipeRow/);
  });

  it("the page opens Record a payment when the Receive tab asks", () => {
    const page = readFileSync(resolve(__dirname, "../../app/components/pages/ReceivablesPage.vue"), "utf8");
    expect(page).toMatch(/@record="recordOpen = true"/);
  });
});
