/**
 * NotificationPanel's "Mark … as read" acts on what the chosen chip shows:
 * everything under All, only that kind under a filter, and says which.
 */
import { describe, it, expect, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, onMounted, ref, watch } from "vue";

vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("watch", watch);
vi.stubGlobal("onMounted", onMounted);

const rows = ref([
  { id: "p1", type: "payment", title: "Spending needs your approval", message: "", date: new Date().toISOString(), seen: false },
  { id: "p2", type: "payment", title: "Paid before approval", message: "", date: new Date().toISOString(), seen: false },
  { id: "r1", type: "request", title: "New maintenance inquiry", message: "", date: new Date().toISOString(), seen: false },
]);
const markAllAsSeen = vi.fn(async () => {});
const markManyAsSeen = vi.fn(async () => {});
const countBy = (t: string) => rows.value.filter((r) => r.type === t).length;

vi.stubGlobal("useNotifications", () => ({
  notifications: rows,
  getUnseenCount: computed(() => rows.value.length),
  getUnseenCountByType: (t: string) => countBy(t),
  openNotification: vi.fn(),
  markAllAsSeen,
  markManyAsSeen,
  getNotificationStyle: () => ({ icon: "x", color: "", bg: "" }),
  formatDate: () => "now",
}));
vi.stubGlobal("useNotificationPreferences", () => ({ load: vi.fn(), categories: [], bellEnabled: () => true, toggleBell: vi.fn() }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => p }));
vi.stubGlobal("useModules", () => ({ isEnabled: () => false }));

const { default: Panel } = await import("../../app/components/Notification/Panel.vue");

async function mountPanel() {
  const w = mount(Panel, { global: { stubs: { AppButton: true, Icon: true, NuxtLink: true, AppSwitch: true, TransitionGroup: false } } });
  await flushPromises();
  return w;
}
const button = (w: Awaited<ReturnType<typeof mountPanel>>) => w.find('[data-testid="notifications-mark-read"]');
const chip = (w: Awaited<ReturnType<typeof mountPanel>>, label: string) => w.findAll("button").find((b) => b.text().startsWith(label))!;

describe("Mark as read follows the chosen filter", () => {
  it("marks everything under All", async () => {
    const w = await mountPanel();
    expect(button(w).text()).toBe("Mark all as read");
    await button(w).trigger("click");
    expect(markAllAsSeen).toHaveBeenCalledOnce();
    expect(markManyAsSeen).not.toHaveBeenCalled();
  });

  it("marks only the chosen kind under a filter, and names it", async () => {
    markAllAsSeen.mockClear();
    const w = await mountPanel();
    await chip(w, "Payments").trigger("click");
    expect(button(w).text()).toBe("Mark Payments as read");
    await button(w).trigger("click");
    expect(markManyAsSeen).toHaveBeenCalledWith(["p1", "p2"]);
    expect(markAllAsSeen).not.toHaveBeenCalled();
  });

  it("goes back to All once the chosen kind is all read", async () => {
    const w = await mountPanel();
    await chip(w, "Requests").trigger("click");
    rows.value = rows.value.filter((r) => r.type !== "request");
    await flushPromises();
    expect(button(w).text()).toBe("Mark all as read");
    expect(w.text()).not.toContain("all caught up");
  });
});
