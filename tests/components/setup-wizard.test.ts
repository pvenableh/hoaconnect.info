/** The three questions (docs/spec-payment-options.md §6.2). */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, watch } from "vue";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.stubGlobal("watch", watch);
vi.stubGlobal("failureReason", (_e: unknown, fallback: string) => fallback);
const fetchMock = vi.fn(async () => ({}));
vi.stubGlobal("$fetch", fetchMock);

const qbFlag = { on: true };
vi.stubGlobal("useQuickbooksPush", () => qbFlag.on);
const Wizard = (await import("../../app/components/WaysToPay/SetupWizard.vue")).default;
const Sheet = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
const Button = defineComponent({ props: ["disabled", "type"], setup: (p, { slots }) => () => h("button", { type: p.type, disabled: p.disabled }, slots.default?.()) });
const global = { components: { AppBottomSheet: Sheet, AppButton: Button } };

const mountIt = () => mount(Wizard, { props: { open: true, orgId: "org-1" }, global });
const pick = (w: ReturnType<typeof mountIt>, name: string, value: string) => w.find(`input[name="${name}"][value="${value}"]`).setValue(true);

beforeEach(() => {
  fetchMock.mockClear();
  qbFlag.on = true;
});

describe("SetupWizard", () => {
  it("skips the billing question when HOA Connect keeps the books", async () => {
    const w = mountIt();
    await pick(w, "books", "hoa_connect");
    expect(w.find('input[name="bills"]').exists()).toBe(false);
    expect(w.find('[data-testid="wizard-result"]').text()).toContain("HOA Connect only");
  });

  it("asks who sends the bills with QuickBooks, and says to own the company", async () => {
    const w = mountIt();
    await pick(w, "books", "quickbooks");
    expect(w.text()).toContain("owned by the association");
    expect(w.find('[data-testid="wizard-result"]').exists()).toBe(false);
    await pick(w, "bills", "bookkeeper");
    const result = w.find('[data-testid="wizard-result"]').text();
    expect(result).toContain("QuickBooks with bookkeeper billing");
    expect(result).toContain("Your bookkeeper");
    expect(result).toContain("QuickBooks invoice link");
  });

  it("another system's books mean its bills too, so it is not asked", async () => {
    const w = mountIt();
    await pick(w, "books", "quickbooks");
    await pick(w, "bills", "hoa_connect");
    await pick(w, "books", "other");
    expect(w.find('input[name="bills"]').exists()).toBe(false);
    const result = w.find('[data-testid="wizard-result"]').text();
    expect(result).toContain("Another system");
    expect(result).toContain("payment site");
  });

  it("posts the answers", async () => {
    const w = mountIt();
    await pick(w, "books", "other");
    await w.find("form").trigger("submit");
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith("/api/org/money/setup", { method: "POST", body: { orgId: "org-1", answers: { books: "other", bills: "other", paysToday: [] } } });
    expect(w.emitted("saved")).toBeTruthy();
  });
});

describe("SetupWizard with QuickBooks frozen (QUICKBOOKS_PUSH off)", () => {
  it("offers only the two setups and no QuickBooks wording", async () => {
    qbFlag.on = false;
    const w = mountIt();
    expect(w.findAll('input[name="books"]').map((i) => (i.element as HTMLInputElement).value)).toEqual(["hoa_connect", "other"]);
    expect(w.text()).toContain("HOA Connect keeps the books");
    expect(w.text()).toContain("Another system keeps the books");
    expect(w.text()).not.toMatch(/quickbooks/i);
    await pick(w, "books", "hoa_connect");
    expect(w.text()).not.toMatch(/quickbooks/i);
  });
});
