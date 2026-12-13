/**
 * Setup › Payments, "Paying from a link" (docs/spec-pay-link.md §6.4, package
 * 3.1b): the switch, the active count and Turn Off Every Link, admin only.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, ref } from "vue";

vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
const toast = { error: vi.fn(), success: vi.fn() };
vi.mock("vue-sonner", () => ({ toast }));

const summary = ref<{ on: boolean; available: boolean; active: number } | null>(null);
const refresh = vi.fn(async () => undefined);
const fetchCalls: Array<[string, any]> = [];
vi.stubGlobal("useFetch", (url: string, opts: any) => (fetchCalls.push([url, opts]), { data: summary, refresh }));
const post = vi.fn(async (_url: string, _opts: unknown): Promise<unknown> => ({}));
vi.stubGlobal("$fetch", post);
const confirm = vi.fn(async (_o: unknown) => true);
vi.stubGlobal("useConfirm", () => ({ confirm }));

const { default: Section } = await import("../../app/components/Settings/PayLinksSection.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const Row = defineComponent({
  inheritAttrs: false,
  props: ["title", "meta", "icon"],
  setup: (p, { attrs, slots }) => () => h("div", { "data-testid": attrs["data-testid"] }, [h("span", { class: "title" }, p.title), slots.trailing?.()]),
});
const Switch = defineComponent({
  inheritAttrs: false,
  props: { modelValue: Boolean, disabled: Boolean },
  emits: ["update:modelValue"],
  setup: (p, { attrs, emit }) => () =>
    h("button", { type: "button", role: "switch", "aria-label": attrs["aria-label"], "data-testid": attrs["data-testid"], "aria-checked": String(p.modelValue), onClick: () => emit("update:modelValue", !p.modelValue) }),
});
const Button = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) });
const stubs = { AppGroupedList: pass("ul"), AppGroupedRow: Row, AppSwitch: Switch, AppButton: Button };
const mountIt = () => mount(Section, { props: { orgId: "o1" }, global: { stubs } });

beforeEach(() => {
  vi.clearAllMocks();
  fetchCalls.length = 0;
  summary.value = { on: true, available: true, active: 212 };
  confirm.mockResolvedValue(true);
  post.mockResolvedValue({});
});

describe("SettingsPayLinksSection", () => {
  it("reads the admin-only summary for its community", () => {
    mountIt();
    expect(fetchCalls[0]![0]).toBe("/api/org/money/pay-links/summary");
    expect(fetchCalls[0]![1].query.value).toEqual({ orgId: "o1" });
  });

  it("shows the switch, the help, the count and the destructive action", () => {
    const w = mountIt();
    expect(w.text()).toContain("Paying from a link");
    expect(w.find('[data-testid="pay-links-switch"]').attributes("aria-checked")).toBe("true");
    expect(w.find('[data-testid="pay-links-switch"]').attributes("aria-label")).toBe("Owners can pay from a link without signing in");
    expect(w.text()).toContain("Each email and statement carries a link that shows only what that home owes. Links work for 60 days.");
    expect(w.find('[data-testid="pay-links-active"]').text()).toBe("212 links active");
    expect(w.find('[data-testid="pay-links-revoke-all"]').text()).toBe("Turn Off Every Link");
  });

  it("is hidden for a non-admin (no summary) and when the platform has links off", async () => {
    summary.value = null;
    expect(mountIt().find('[data-testid="pay-links-section"]').exists()).toBe(false);
    summary.value = { on: true, available: false, active: 0 };
    expect(mountIt().find('[data-testid="pay-links-section"]').exists()).toBe(false);
  });

  it("no live links: no Turn Off Every Link", () => {
    summary.value = { on: true, available: true, active: 1 };
    expect(mountIt().find('[data-testid="pay-links-active"]').text()).toBe("1 link active");
    summary.value = { on: true, available: true, active: 0 };
    expect(mountIt().find('[data-testid="pay-links-revoke-all"]').exists()).toBe(false);
  });

  it("the switch posts to its route", async () => {
    const w = mountIt();
    await w.find('[data-testid="pay-links-switch"]').trigger("click");
    await flushPromises();
    expect(post).toHaveBeenCalledWith("/api/org/money/pay-links/switch", { method: "POST", body: { orgId: "o1", on: false } });
    expect(summary.value?.on).toBe(false);
  });

  it("a failed switch puts it back", async () => {
    post.mockRejectedValue({ data: { message: "Nope" } });
    const w = mountIt();
    await w.find('[data-testid="pay-links-switch"]').trigger("click");
    await flushPromises();
    expect(summary.value?.on).toBe(true);
    expect(toast.error).toHaveBeenCalledWith("Nope");
  });

  it("Turn Off Every Link confirms with the count, then revokes all and refreshes", async () => {
    const w = mountIt();
    await w.find('[data-testid="pay-links-revoke-all"]').trigger("click");
    await flushPromises();
    expect(confirm).toHaveBeenCalledWith({
      title: "Turn off all 212 pay links?",
      body: "Letters and emails already sent stop working. New ones will carry new links.",
      confirmLabel: "Turn Off Every Link",
      destructive: true,
    });
    expect(post).toHaveBeenCalledWith("/api/org/money/pay-links/revoke", { method: "POST", body: { orgId: "o1", all: true } });
    expect(refresh).toHaveBeenCalled();
  });

  it("cancelling the confirm sends nothing", async () => {
    confirm.mockResolvedValue(false);
    const w = mountIt();
    await w.find('[data-testid="pay-links-revoke-all"]').trigger("click");
    await flushPromises();
    expect(post).not.toHaveBeenCalled();
  });
});
