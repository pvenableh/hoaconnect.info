/**
 * The calm shell's rail and page list (P4b): what they mark as current, how
 * the keys move, and the data they are built from.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { mount } from "@vue/test-utils";
import { computed, defineComponent, h, ref } from "vue";
import TabBar from "../../app/components/App/TabBar.vue";
import PageListSheet from "../../app/components/App/PageListSheet.vue";
import { appPagesFor, phoneAppSlots, type NavContext } from "../../core/shared/nav/registry";
import { activePage, floorGroups, railItems } from "../../core/shared/nav/shell";
import { mergeAppPrefs } from "../../core/shared/nav/app-prefs";
import Rail from "../../app/components/App/Rail.vue";
import FloorList from "../../app/components/App/FloorList.vue";

vi.stubGlobal("computed", computed);
vi.stubGlobal("ref", ref);
vi.stubGlobal("useChromeHeight", () => {});

const NuxtLink = defineComponent({
  props: { to: { type: String, required: true } },
  setup: (p, { slots }) => () => h("a", { href: p.to }, slots.default?.()),
});
const global = { stubs: { NuxtLink, Icon: true } };

const items = [
  { id: "today" as const, label: "Today", icon: "sun", to: "/demo" },
  { id: "money" as const, label: "Money", icon: "wallet", to: "/demo/admin/payments" },
  { id: "setup" as const, label: "Setup", icon: "settings", to: "/demo/admin/settings", foot: true },
];

let wrapper: ReturnType<typeof mount> | null = null;
afterEach(() => wrapper?.unmount());

const key = (selector: string, k: string) => wrapper!.find(selector).trigger("keydown", { key: k });
const focused = () => (document.activeElement as HTMLElement)?.getAttribute("href");

describe("AppRail", () => {
  it("marks the open app and puts Setup at the foot", () => {
    wrapper = mount(Rail, { props: { items, activeId: "money" }, global });
    expect(wrapper.find('[data-rail-app="money"]').attributes("aria-current")).toBe("true");
    expect(wrapper.find('[data-rail-app="today"]').attributes("aria-current")).toBeUndefined();
    expect(wrapper.find(".app-rail__list--foot").text()).toBe("Setup");
  });

  it("moves with Up, Down, Home and End", async () => {
    wrapper = mount(Rail, { props: { items }, global, attachTo: document.body });
    (wrapper.find('[data-rail-app="today"]').element as HTMLElement).focus();
    await key('[data-rail-app="today"]', "ArrowDown");
    expect(focused()).toBe("/demo/admin/payments");
    await key('[data-rail-app="money"]', "End");
    expect(focused()).toBe("/demo/admin/settings");
    await key('[data-rail-app="setup"]', "ArrowDown");
    expect(focused()).toBe("/demo");
  });

  it("offers to open a collapsed page list", async () => {
    wrapper = mount(Rail, { props: { items, collapsed: true }, global });
    await wrapper.find("[data-rail-expand]").trigger("click");
    expect(wrapper.emitted("expand")).toHaveLength(1);
  });
});

describe("AppFloorList", () => {
  const groups = [
    { id: "talk", label: "Talk", items: [{ id: "email", label: "Email", to: "/demo/email" }] },
    { id: "decide", label: "Decide", items: [{ id: "polls", label: "Polls", to: "/demo/polls" }] },
  ];

  it("marks the current page, moves across groups and collapses", async () => {
    wrapper = mount(FloorList, {
      props: { title: "Community", groups, activeId: "polls", collapsible: true },
      global,
      attachTo: document.body,
    });
    expect(wrapper.find('[data-floor="polls"]').attributes("aria-current")).toBe("page");
    expect(wrapper.findAll("h3").map((n) => n.text())).toEqual(["Talk", "Decide"]);
    (wrapper.find('[data-floor="email"]').element as HTMLElement).focus();
    await key('[data-floor="email"]', "ArrowDown");
    expect(focused()).toBe("/demo/polls");
    await wrapper.find("[data-floors-collapse]").trigger("click");
    expect(wrapper.emitted("collapse")).toHaveLength(1);
  });
});

describe("AppTabBar", () => {
  const apps = items.slice(0, 2);

  it("marks the open app, and asks for its pages when it is tapped again", async () => {
    wrapper = mount(TabBar, { props: { items: apps, activeId: "money", hasMore: true }, global });
    expect(wrapper.find('[data-tab-app="money"]').attributes("aria-current")).toBe("true");
    expect(wrapper.find('[data-tab-app="today"]').attributes("aria-current")).toBeUndefined();
    await wrapper.find('[data-tab-app="today"]').trigger("click");
    expect(wrapper.emitted("open")).toBeUndefined();
    await wrapper.find('[data-tab-app="money"]').trigger("click");
    expect(wrapper.emitted("open")).toEqual([["money"]]);
    await wrapper.find("[data-tab-more]").trigger("click");
    expect(wrapper.emitted("more")).toHaveLength(1);
  });

  it("opens a listed app's pages from any tab, so every page is two taps away", async () => {
    wrapper = mount(TabBar, { props: { items: apps, activeId: "money", listed: ["today"] }, global });
    expect(wrapper.find('[data-tab-app="today"]').attributes("aria-haspopup")).toBe("dialog");
    await wrapper.find('[data-tab-app="today"]').trigger("click");
    expect(wrapper.emitted("open")).toEqual([["today"]]);
    await wrapper.find('[data-tab-app="today"]').trigger("click", { metaKey: true });
    expect(wrapper.emitted("open")).toHaveLength(1);
    // Money is open but has one page: its tab is a plain link, no one-item sheet.
    expect(wrapper.find('[data-tab-app="money"]').attributes("aria-haspopup")).toBeUndefined();
    await wrapper.find('[data-tab-app="money"]').trigger("click");
    expect(wrapper.emitted("open")).toHaveLength(1);
  });

  it("moves with Left, Right, Home and End, More included", async () => {
    wrapper = mount(TabBar, { props: { items: apps, hasMore: true }, global, attachTo: document.body });
    (wrapper.find('[data-tab-app="today"]').element as HTMLElement).focus();
    await key('[data-tab-app="today"]', "ArrowLeft");
    expect(document.activeElement?.hasAttribute("data-tab-more")).toBe(true);
    await key("[data-tab-more]", "Home");
    expect(focused()).toBe("/demo");
    await key('[data-tab-app="today"]', "ArrowRight");
    expect(focused()).toBe("/demo/admin/payments");
  });

  it("drops More when every app fits, and marks it when the page sits behind it", async () => {
    wrapper = mount(TabBar, { props: { items: apps }, global });
    expect(wrapper.find("[data-tab-more]").exists()).toBe(false);
    await wrapper.setProps({ hasMore: true, moreActive: true });
    expect(wrapper.find("[data-tab-more]").attributes("aria-current")).toBe("true");
  });

  it("gives each role its apps, the rest behind More", () => {
    const all = ["today", "work", "money", "community", "homes", "setup"] as const;
    expect(phoneAppSlots("admin", all)).toEqual({
      slots: ["today", "work", "money", "community"],
      more: ["homes", "setup"],
    });
    expect(phoneAppSlots("member", all).slots).toEqual(["today", "money", "work", "community"]);
  });
});

describe("AppPageListSheet", () => {
  // The sheet itself (focus trap, Escape, focus return) is AppBottomSheet's and has its own tests.
  const AppBottomSheet = defineComponent({
    props: { open: Boolean, title: String, alwaysSheet: Boolean, confirmDiscard: Boolean },
    emits: ["update:open"],
    setup: (p, { slots }) => () => (p.open ? h("div", { role: "dialog", "aria-label": p.title }, slots.default?.()) : null),
  });
  const lists = [{ id: "homes", title: "Homes", groups: [{ id: "", label: null, items: [{ id: "members", label: "Members", to: "/demo/members" }] }] }];

  it("lists the pages without a collapse button, marks the current one and closes on a choice", async () => {
    wrapper = mount(PageListSheet, {
      props: { open: true, title: "Homes", lists, activeId: "members" },
      global: { stubs: global.stubs, components: { AppBottomSheet, AppFloorList: FloorList } },
    });
    expect(wrapper.find('[data-floor="members"]').attributes("aria-current")).toBe("page");
    expect(wrapper.find("[data-floors-collapse]").exists()).toBe(false);
    await wrapper.find('[data-floor="members"]').trigger("click");
    expect(wrapper.emitted("update:open")).toEqual([[false]]);
  });
});

describe("shell data", () => {
  const ctx = (over: Partial<NavContext>): NavContext => ({
    admin: false,
    capabilities: [],
    canWork: () => false,
    isEnabled: () => true,
    orgFlag: () => true,
    ...over,
  }) as NavContext;
  const to = (p: string) => (p === "/" ? "/demo" : `/demo${p}`);
  const board = (layout: "admin" | "member", c: NavContext) => {
    const community = appPagesFor(layout, c).find((a) => a.app.id === "community")!;
    return floorGroups(community, to);
  };

  it("shows Board to an admin, and a resident the published pages under Publish", () => {
    expect(board("admin", ctx({ admin: true })).map((g) => g.label)).toContain("Board");
    const resident = board("member", ctx({}));
    expect(resident.map((g) => g.label)).not.toContain("Board");
    const publish = resident.find((g) => g.id === "publish")!.items.map((i) => i.id);
    expect(publish).toEqual(expect.arrayContaining(["board", "responsibilities", "ledger"]));
  });

  it("finds the open page by the longest match, and the org root only at the root", () => {
    const lists = appPagesFor("admin", ctx({ admin: true }));
    const at = (path: string) => activePage(lists, { path, query: {} }, to);
    expect(at("/demo/admin/members/12")?.app).toBe("homes");
    expect(at("/demo")?.app).toBe("today");
    expect(at("/demo/nowhere")).toBeNull();
  });

  it("badges an app from the dock's keys without counting a notice twice", () => {
    const lists = appPagesFor("admin", ctx({ admin: true }));
    const byId = Object.fromEntries(railItems(lists, to, { payments: 2, people: 1, community: 3, meetings: 2 }).map((i) => [i.id, i.badge]));
    expect(byId.money).toBe(2);
    expect(byId.homes).toBe(1);
    expect(byId.community).toBe(3);
  });

  it("stores only a non-default shell choice", () => {
    expect(mergeAppPrefs({}, { shell: { rail: true, list: true } })).toEqual({ shell: { rail: true } });
    expect(mergeAppPrefs({ shell: { rail: true } }, { shell: { rail: false } })).toEqual({});
  });
});
