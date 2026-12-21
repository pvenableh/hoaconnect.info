/** What needs a person, side by side (docs/spec-quickbooks-push.md §3.6, §8). */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, onMounted, ref, watch } from "vue";
import { holdView, waitingItem } from "#core/shared/quickbooks/waiting";
import { waitWords } from "#core/shared/quickbooks/push-words";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.stubGlobal("watch", watch);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("useSaving", () => ({ active: ref(false), is: () => false, run: async (a: any, b?: any) => (typeof a === "function" ? a : b)() }));

const hold = holdView({ id: "h1", reason: "possible_duplicate", qbo_entity: "Payment", label: "Payment 77", amount: 350, day: "2026-12-03", transaction: { amount: 350, received_on: "2026-12-02", method: "zelle" } });
const row = waitingItem({ id: "r1", kind: "payment", dedupe_key: "pay:t2", status: "needs_person", reason: "refused:2020", amount: 25, day: "2026-12-04" });
const fetchMock = vi.fn(async (url: string) => (url.endsWith("/holds") ? { holds: [hold] } : url.endsWith("/outbox") ? { rows: [row] } : {}));
vi.stubGlobal("$fetch", fetchMock);

const Waiting = (await import("../../app/components/QuickBooks/QuickBooksWaiting.vue")).default;
const Button = defineComponent({ props: ["disabled"], setup: (p, { slots }) => () => h("button", { disabled: p.disabled }, slots.default?.()) });
const mountIt = (canSettle = true) => mount(Waiting, { props: { orgId: "o1", canSettle, company: "Harbor Books" }, global: { components: { AppButton: Button } } });

beforeEach(() => {
  fetchMock.mockClear();
});

describe("QuickBooksWaiting", () => {
  it("shows a possible duplicate as two payments side by side, with both answers", async () => {
    const w = mountIt();
    await flushPromises();
    const sides = w.find('[data-testid="qbo-side-by-side"]').text();
    expect(sides).toContain("In HOA Connect");
    expect(sides).toContain("In Harbor Books");
    expect(w.find('[data-decision="same"]').text()).toBe("Same Payment");
    expect(w.find('[data-decision="separate"]').text()).toBe("Two Payments");
    await w.find('[data-decision="same"]').trigger("click");
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith("/api/org/quickbooks/holds/h1/settle", { method: "POST", body: { orgId: "o1", decision: "same" } });
  });

  it("says a refusal in words, with Try Again", async () => {
    const w = mountIt();
    await flushPromises();
    expect(w.find('[data-row="r1"]').text()).toContain("QuickBooks refused this: QuickBooks error 2020.");
    expect(w.find('[data-row="r1"] button').text()).toBe("Try Again");
  });

  it("money back waiting on a fund's bank account says so, not the receivable", () => {
    const back = (label: string | null) => waitingItem({ id: "w", kind: "money_back", dedupe_key: "wait:back:t1:re", status: "waiting", reason: "account_missing", label }).words;
    expect(back("Reserve")).toBe(waitWords({ reason: "account_missing", role: "bank", subject: "Reserve" }).words);
    expect(back(null)).toBe(waitWords({ reason: "account_missing", role: "receivable" }).words);
  });

  it("a board seat reads without buttons", async () => {
    const w = mountIt(false);
    await flushPromises();
    expect(w.findAll("button")).toHaveLength(0);
  });
});
