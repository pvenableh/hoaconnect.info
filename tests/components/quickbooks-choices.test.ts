/** Who does what, and its drawing (docs/spec-quickbooks-push.md §8). */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref, watch } from "vue";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.stubGlobal("watch", watch);
vi.stubGlobal("useSaving", () => ({ active: ref(false), is: () => false, run: async (a: any, b?: any) => (typeof a === "function" ? a : b)() }));
const fetchMock = vi.fn(async () => ({}));
vi.stubGlobal("$fetch", fetchMock);

const Choices = (await import("../../app/components/QuickBooks/QuickBooksChoices.vue")).default;
const Button = defineComponent({ props: ["disabled"], setup: (p, { slots }) => () => h("button", { disabled: p.disabled }, slots.default?.()) });
const mountIt = (canChoose = true) => mount(Choices, { props: { orgId: "o1", bills: "quickbooks", records: "app", canChoose }, global: { components: { AppButton: Button } } });
const drawing = (w: ReturnType<typeof mountIt>) => w.find('[data-testid="qbo-drawing"]').findAll("li").map((li) => li.text().replace(/\s+/g, " "));

beforeEach(() => {
  fetchMock.mockClear();
});

describe("QuickBooksChoices", () => {
  it("draws who makes each record and where it is copied, and redraws on a choice", async () => {
    const w = mountIt();
    expect(drawing(w)).toEqual(["BillsQuickBooks →, copied to HOA Connect", "Online paymentsHOA Connect →, copied to QuickBooks", "Other paymentsHOA Connect →, copied to QuickBooks"]);
    await w.find('input[name="qbo-bills"][value="app"]').setValue(true);
    await w.find('input[name="qbo-records"][value="bookkeeper"]').setValue(true);
    expect(drawing(w)[0]).toContain("BillsHOA Connect");
    expect(drawing(w)[2]).toContain("Other paymentsQuickBooks");
  });

  it("saves both choices", async () => {
    const w = mountIt();
    await w.find('input[name="qbo-bills"][value="app"]').setValue(true);
    await w.find('[data-testid="qbo-choices-save"]').trigger("click");
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith("/api/org/quickbooks/choices", { method: "POST", body: { orgId: "o1", bills: "app", records: "app" } });
    expect(w.emitted("changed")).toBeTruthy();
  });

  it("a board seat reads it without a button", () => {
    const w = mountIt(false);
    expect(w.find("button").exists()).toBe(false);
    expect(w.find("fieldset").attributes("disabled")).toBeDefined();
  });
});
