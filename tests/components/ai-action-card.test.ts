/**
 * The proposal card's Skip: the button reads Skip, "Why?" shows for ten seconds
 * with four chips, a chip posts the reason, and none is fine.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";
import ActionCard from "../../app/components/ai/ActionCard.vue";
import { useSkipWhy } from "../../core/app/composables/useSkipWhy";

const Icon = defineComponent({ props: ["name"], setup: () => () => h("i") });
const AppButton = defineComponent({
  props: ["disabled", "saving", "savingLabel", "size", "variant"],
  emits: ["click"],
  setup: (p, { slots, emit }) => () => h("button", { disabled: p.disabled, onClick: () => emit("click") }, slots.default?.()),
});
const Stub = defineComponent({ setup: () => () => h("div") });

const base = {
  id: "a1",
  action_type: "notify_board",
  status: "pending" as const,
  title: "Tell the board",
  preview: {},
  payload: { subject: "Pool" },
};

const fetchMock = vi.fn(async (..._a: any[]) => ({}));

function mountCard(action: any) {
  return mount(ActionCard, {
    props: { action },
    global: { stubs: { Icon, AppButton, AiLetterCard: Stub, AiFollowLine: Stub, Label: Stub, AppInput: Stub } },
  });
}
const labels = (w: any) => w.findAll("button").map((b: any) => b.text());

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockClear();
  vi.stubGlobal("useSkipWhy", useSkipWhy);
  vi.stubGlobal("$fetch", fetchMock);
});
afterEach(() => vi.useRealTimers());

const store = new Map<string, any>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal("useState", (key: string, init?: () => unknown) => {
    if (!store.has(key)) store.set(key, ref(init?.()));
    return store.get(key);
  });
  store.set("selectedOrgId", ref("org-1"));
});

describe("ActionCard Skip", () => {
  it("calls the button Skip, never Reject", () => {
    const w = mountCard(base);
    expect(labels(w)).toContain("Skip");
    expect(labels(w)).not.toContain("Reject");
  });

  it("emits reject when Skip is pressed", async () => {
    const w = mountCard(base);
    await w.findAll("button").find((b) => b.text() === "Skip")!.trigger("click");
    expect(w.emitted("reject")?.[0]).toEqual(["a1"]);
  });

  it("shows Why? with four chips once the card is skipped, then goes after ten seconds", async () => {
    const w = mountCard(base);
    await w.findAll("button").find((b) => b.text() === "Skip")!.trigger("click");
    expect(w.find("[data-testid='skip-why']").exists()).toBe(false); // not skipped yet
    await w.setProps({ action: { ...base, status: "rejected" } });
    const why = w.get("[data-testid='skip-why']");
    expect(why.text()).toContain("Why?");
    expect(why.findAll("button").map((b) => b.text())).toEqual(["Wrong Details", "Wrong Person", "Not Now", "Not Needed"]);
    vi.advanceTimersByTime(9_900);
    await flushPromises();
    expect(w.find("[data-testid='skip-why']").exists()).toBe(true);
    vi.advanceTimersByTime(200);
    await flushPromises();
    expect(w.find("[data-testid='skip-why']").exists()).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled(); // picking none is fine
  });

  it("posts the reason and says it was noted", async () => {
    const w = mountCard(base);
    await w.findAll("button").find((b) => b.text() === "Skip")!.trigger("click");
    await w.setProps({ action: { ...base, status: "rejected" } });
    await w.get("[data-testid='skip-why-not_needed']").trigger("click");
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith("/api/ai/actions/a1/feedback", {
      method: "POST",
      body: { orgId: "org-1", reason: "not_needed" },
    });
    expect(w.get("[data-testid='skip-why-noted']").text()).toBe("Noted. The assistant will learn from it.");
    expect(w.find("[data-testid='skip-why']").exists()).toBe(false);
  });

  it("does not ask about a card nobody skipped here, or one the sweep expired", async () => {
    const old = mountCard({ ...base, status: "rejected" });
    expect(old.find("[data-testid='skip-why']").exists()).toBe(false);
    const expired = mountCard({ ...base, status: "rejected", error_message: "auto-expired after 14 days" });
    expect(expired.find("[data-testid='skip-why']").exists()).toBe(false);
    expect(expired.text()).toContain("expired");
  });

  it("shows the stored status rejected as skipped", () => {
    const w = mountCard({ ...base, status: "rejected" });
    expect(w.text()).toContain("skipped");
    expect(w.text()).not.toMatch(/reject/i);
  });
});
