/**
 * The autopay card and the one-time offer (docs/spec-payments-owner.md §4.3,
 * §4.5, §4.8): off and on, Turn Off with Undo sends nothing, Turn Off left
 * alone sends one DELETE after 6 s, the offer is answered once.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, onBeforeUnmount, onMounted, ref, watch } from "vue";
import AppGroupedList from "../../app/components/App/GroupedList.vue";
import AppGroupedField from "../../app/components/App/GroupedField.vue";

const { toast } = vi.hoisted(() => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("vue-sonner", () => ({ toast }));
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("watch", watch);
const states = new Map<string, any>();
vi.stubGlobal("useState", (key: string, init: () => unknown) => states.get(key) ?? states.set(key, ref(init())).get(key));

let view: any;
const fetchMock = vi.fn(async (_url: string, o: any = {}) => {
  if (o.method === "DELETE") view = { ...view, on: false };
  return view;
});

const AutopayCard = (await import("../../app/components/Payment/AutopayCard.vue")).default;
const AutopayOffer = (await import("../../app/components/Payment/AutopayOffer.vue")).default;

const Button = defineComponent({ setup: (_, { slots }) => () => h("button", { type: "button" }, slots.default?.()) });
const Row = defineComponent({ props: ["title"], setup: (p) => () => h("button", { type: "button" }, p.title) });
const Sheet = defineComponent({ props: ["open", "preselect"], emits: ["saved", "close"], setup: (p) => () => h("div", { "data-testid": "sheet", "data-open": String(p.open), "data-pre": p.preselect ?? "" }) });
const global = {
  components: { AppGroupedList, AppGroupedField, AppGroupedRow: Row, AppButton: Button, PaymentAutopaySheet: Sheet },
};

const off = { eligible: true, on: false, memberId: "m1", methods: [{ id: "pm1", type: "us_bank_account", label: "Chase ••6789", used: 1 }] };
const on = {
  ...off,
  on: true,
  method: { id: "pm1", type: "us_bank_account", label: "Chase ••6789" },
  scope: "dues",
  ceilingCents: 50000,
  next: { runOn: "2027-01-01", subtotalCents: 40000, feeCents: 300, totalCents: 40300, chargeIds: ["c1"] },
  held: null,
  lastRun: { date: "2026-12-01", status: "succeeded", totalCents: 40300 },
};

async function card(state: any) {
  view = state;
  const w = mount(AutopayCard, { props: { orgId: "org-1" }, global });
  await flushPromises();
  return w;
}
const at = (w: ReturnType<typeof mount>, id: string) => w.find(`[data-testid="${id}"]`);
const deletes = () => fetchMock.mock.calls.filter((c) => c[1]?.method === "DELETE");

beforeEach(() => {
  vi.clearAllMocks();
  states.clear();
  localStorage.clear();
  vi.stubGlobal("$fetch", fetchMock);
});
afterEach(() => vi.useRealTimers());

describe("PaymentAutopayCard", () => {
  it("off: one button that opens the sheet", async () => {
    const w = await card(off);
    expect(at(w, "autopay-off").text()).toContain("Off");
    await at(w, "autopay-set-up").trigger("click");
    expect(at(w, "sheet").attributes("data-open")).toBe("true");
  });

  it("on: how, what, the limit, the next and the last payment", async () => {
    const text = (await card(on)).find('[data-testid="autopay-on"]').text();
    for (const words of ["Chase ••6789", "Monthly dues and their late fees", "$500.00", "Jan 1 · $403.00", "Dec 1 · $403.00 · Received"]) expect(text).toContain(words);
  });

  it("the page's ⋯ Autopay brings the card into view and focuses it (spec §2.3)", async () => {
    const w = await card(off);
    const vm = w.vm as unknown as { shown: boolean; reveal: () => void };
    expect(vm.shown).toBe(true);
    const scroll = vi.fn();
    (at(w, "autopay-card").element as HTMLElement).scrollIntoView = scroll;
    vm.reveal();
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ block: "start" }));
  });

  it("shows nothing to someone who cannot have it", async () => {
    expect((await card({ eligible: false, on: false })).find('[data-testid="autopay-card"]').exists()).toBe(false);
  });

  it("Turn Off then Undo sends no DELETE", async () => {
    const w = await card(on);
    vi.useFakeTimers();
    await at(w, "autopay-turn-off").trigger("click");
    expect(w.text()).toContain("Autopay is off");
    (toast.mock.calls[0] as any)[1].action.onClick();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(deletes()).toEqual([]);
    expect(at(w, "autopay-on").exists()).toBe(true);
  });

  it("Turn Off left alone sends one DELETE after 6 s", async () => {
    const w = await card(on);
    vi.useFakeTimers();
    await at(w, "autopay-turn-off").trigger("click");
    await vi.advanceTimersByTimeAsync(5_900);
    expect(deletes()).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(deletes()).toHaveLength(1);
    expect(at(w, "autopay-off").exists()).toBe(true);
    w.unmount();
    expect(deletes()).toHaveLength(1);
  });

  it("leaving the page inside the 6 s still sends it", async () => {
    const w = await card(on);
    await at(w, "autopay-turn-off").trigger("click");
    w.unmount();
    await flushPromises();
    expect(deletes()).toHaveLength(1);
  });
});

describe("PaymentAutopayOffer", () => {
  const offer = async () => {
    const w = mount(AutopayOffer, { props: { orgId: "org-1", paidWith: "pm1", method: "us_bank_account" }, global });
    await flushPromises();
    return w;
  };

  it("names the method just used and pre-selects it; Not Now is remembered", async () => {
    view = off;
    const w = await offer();
    expect(at(w, "autopay-offer").text()).toContain("We'll charge Chase ••6789 on each due date.");
    await at(w, "autopay-offer-yes").trigger("click");
    expect(at(w, "sheet").attributes("data-pre")).toBe("pm1");
    await at(w, "autopay-offer-no").trigger("click");
    expect(at(w, "autopay-offer").exists()).toBe(false);
    expect(localStorage.getItem("autopay-offer:org-1:m1")).toBe("1");
    expect(at(await offer(), "autopay-offer").exists()).toBe(false);
  });

  it("is not made while autopay is on, or to someone not eligible", async () => {
    view = on;
    expect(at(await offer(), "autopay-offer").exists()).toBe(false);
    view = { eligible: false, on: false };
    expect(at(await offer(), "autopay-offer").exists()).toBe(false);
  });
});
