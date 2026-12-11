/**
 * The channel roster on phones (docs/plan-ux-rollout.md W2.1, decision 6 and
 * section 2.3): each row a link into its thread, swipe right Mark read (only
 * when something is unread), swipe left Mute / Unmute, both also in the ⋯
 * menu, Move to folder only in the menu. Both verbs are instant with a 6 s
 * Undo, and Undo makes no write.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";

vi.mock("@/components/ui/dropdown-menu", () => {
  const pass = defineComponent({ setup: (_, { slots }) => () => slots.default?.() });
  return {
    DropdownMenu: pass,
    DropdownMenuTrigger: pass,
    DropdownMenuSeparator: defineComponent({ setup: () => () => h("hr") }),
    DropdownMenuItem: defineComponent({
      emits: ["select"],
      inheritAttrs: false,
      setup(_, { slots, attrs, emit }) {
        return () => h("div", { role: "menuitem", ...attrs, onClick: () => emit("select") }, slots.default?.());
      },
    }),
  };
});

const toastCalls: any[] = [];
vi.mock("vue-sonner", () => ({
  toast: Object.assign((msg: string, opts: any) => toastCalls.push({ msg, opts }), { error: vi.fn(), success: vi.fn() }),
}));

// The shared unread state, as useChannelUnread keeps it.
const state = ref<{ channels: Record<string, any>; total: number }>({ channels: {}, total: 0 });
const markRead = vi.fn(async () => {});
const setMuted = vi.fn();
vi.stubGlobal("useChannelUnread", () => ({
  state,
  countFor: (id: string) => state.value.channels[id]?.count || 0,
  mutedFor: (id: string) => !!state.value.channels[id]?.muted,
  markRead,
  setMuted,
}));
const fetchMock = vi.fn(async () => ({ ok: true }));
vi.stubGlobal("$fetch", fetchMock);
vi.stubGlobal("resolveComponent", (name: string) =>
  name === "NuxtLink"
    ? defineComponent({ props: ["to"], setup: (p, { slots, attrs }) => () => h("a", { href: p.to, ...attrs }, slots.default?.()) })
    : name,
);

const { useChannelQuickActions } = await import("../../core/app/composables/useChannelQuickActions");
const SwipeRow = (await import("~/components/App/SwipeRow.vue")).default;
const PhoneRow = (await import("~/components/channels/ChannelPhoneRow.vue")).default;

const AppButton = defineComponent({
  inheritAttrs: false,
  setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()),
});
const pass = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
const Icon = defineComponent({ setup: () => () => h("i") });

beforeEach(() => {
  vi.useFakeTimers();
  toastCalls.length = 0;
  markRead.mockClear();
  setMuted.mockClear();
  fetchMock.mockClear();
  state.value = { channels: { c1: { count: 3, lastReadAt: null }, c2: { count: 0, lastReadAt: null, muted: true } }, total: 3 };
  const mm = (q: string) => ({ matches: q.includes("max-width"), addEventListener() {}, removeEventListener() {} });
  window.matchMedia = mm as any;
});
afterEach(() => vi.useRealTimers());

const mountRow = (props: Record<string, unknown>) =>
  mount(PhoneRow as any, {
    props: { title: "general", icon: "lucide:hash", to: "/demo/admin/channels/general", ...props },
    global: { components: { AppSwipeRow: SwipeRow, AppButton, AppDropdownMenuContent: pass, Icon } },
    attachTo: document.body,
  });

describe("ChannelsChannelPhoneRow", () => {
  it("is a link into the thread with its unread count", () => {
    const w = mountRow({ unread: 3 });
    const link = w.get("[data-testid=channel-phone-link]");
    expect(link.attributes("href")).toBe("/demo/admin/channels/general");
    expect(link.attributes("aria-label")).toBe("general, 3 unread");
    w.unmount();
  });

  it("offers Mark read and Mute while unread, both in the ⋯ menu", () => {
    const w = mountRow({ unread: 3 });
    const items = w.findAll("[data-testid=swipe-row-menu-item]").map((i) => i.text());
    expect(items).toEqual(["Mark read", "Mute"]);
    expect(w.find("[data-side=leading]").exists()).toBe(true);
    w.unmount();
  });

  it("offers only Unmute on a read, muted channel, and Move to folder only in the menu", async () => {
    const w = mountRow({ unread: 0, muted: true, canMove: true });
    expect(w.findAll("[data-testid=swipe-row-menu-item]").map((i) => i.text())).toEqual(["Unmute"]);
    await w.get("[data-testid=channel-move]").trigger("click");
    expect(w.emitted("move")).toHaveLength(1);
    expect(w.findAll("[data-testid=swipe-row-action]").map((b) => b.text())).toEqual(["Unmute"]);
    w.unmount();
  });

  it("the menu's Mark read emits read", async () => {
    const w = mountRow({ unread: 3 });
    await w.findAll("[data-testid=swipe-row-menu-item]")[0]!.trigger("click");
    await flushPromises();
    expect(w.emitted("read")).toHaveLength(1);
    w.unmount();
  });
});

describe("useChannelQuickActions", () => {
  it("Mark read clears the badge at once, writes after 6 s", async () => {
    const q = useChannelQuickActions();
    q.markRead({ id: "c1", name: "#general" });
    expect(q.countFor("c1")).toBe(0);
    expect(markRead).not.toHaveBeenCalled();
    expect(toastCalls[0].msg).toBe("Marked read: #general");
    expect(toastCalls[0].opts.duration).toBe(6000);
    await vi.advanceTimersByTimeAsync(6000);
    expect(markRead).toHaveBeenCalledWith("c1", expect.any(String), { keepalive: false });
  });

  it("Undo inside the window brings the badge back and makes no write", async () => {
    const q = useChannelQuickActions();
    q.markRead({ id: "c1", name: "#general" });
    toastCalls[0].opts.action.onClick();
    expect(q.countFor("c1")).toBe(3);
    await vi.advanceTimersByTimeAsync(7000);
    expect(markRead).not.toHaveBeenCalled();
  });

  it("Mute shows at once, posts after the window, and records it without a refetch", async () => {
    const q = useChannelQuickActions();
    expect(q.isMuted("c1")).toBe(false);
    q.toggleMute({ id: "c1", name: "#general" });
    expect(q.isMuted("c1")).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(6000);
    expect(fetchMock).toHaveBeenCalledWith("/api/hoa/channels/c1/mute", { method: "POST", body: { muted: true } });
    expect(setMuted).toHaveBeenCalledWith("c1", true);
  });

  it("Unmute on a muted channel, undone, makes no write", async () => {
    const q = useChannelQuickActions();
    expect(q.isMuted("c2")).toBe(true);
    q.toggleMute({ id: "c2", name: "#board" });
    expect(toastCalls[0].msg).toBe("Unmuted: #board");
    expect(q.isMuted("c2")).toBe(false);
    toastCalls[0].opts.action.onClick();
    expect(q.isMuted("c2")).toBe(true);
    await vi.advanceTimersByTimeAsync(7000);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("flush writes what is held at once (leaving the page)", async () => {
    const q = useChannelQuickActions();
    q.markRead({ id: "c1", name: "#general" });
    await q.flush();
    expect(markRead).toHaveBeenCalledWith("c1", expect.any(String), { keepalive: true });
  });
});
