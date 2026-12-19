/**
 * The calm shell's rail, floor strip and page list: what they mark as current,
 * how the keys move, what the strip puts behind More, and the data they are
 * built from.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { mount } from "@vue/test-utils";
import { computed, defineComponent, h, nextTick, onBeforeUnmount, onMounted, onUnmounted, ref, Teleport, watch } from "vue";
import PageListSheet from "../../app/components/App/PageListSheet.vue";
import { appPagesFor, phoneAppSlots, type NavContext } from "../../core/shared/nav/registry";
import { activePage, floorGroups, railItems, stripFit } from "../../core/shared/nav/shell";
import { mergeAppPrefs } from "../../core/shared/nav/app-prefs";
import Rail from "../../app/components/App/Rail.vue";
import FloorList from "../../app/components/App/FloorList.vue";
import FloorStrip from "../../app/components/App/FloorStrip.vue";
import { useSlidingThumb } from "../../core/app/composables/useSlidingThumb";

vi.stubGlobal("computed", computed);
vi.stubGlobal("ref", ref);
vi.stubGlobal("useChromeHeight", () => {});
for (const [name, fn] of Object.entries({ nextTick, onBeforeUnmount, onMounted, onUnmounted, watch, useSlidingThumb })) vi.stubGlobal(name, fn);
vi.stubGlobal("usePageWidth", () => ({ pageWide: ref(false) }));
vi.stubGlobal("useFloorStripShown", () => ({ shown: computed(() => false), register: () => () => {} }));
vi.stubGlobal("useGlassLight", () => ({ onLightMove: () => {}, onLightLeave: () => {} }));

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
  const railGlobal = { stubs: { ...global.stubs, AppTooltipContent: true } };

  it("marks the open app and puts Setup last, after a divider", () => {
    wrapper = mount(Rail, { props: { items, activeId: "money" }, global: railGlobal });
    expect(wrapper.find('[data-rail-app="money"]').attributes("aria-current")).toBe("true");
    expect(wrapper.find('[data-rail-app="today"]').attributes("aria-current")).toBeUndefined();
    const lists = wrapper.findAll(".app-rail__list");
    expect(lists).toHaveLength(2);
    expect(lists[1]!.classes()).toContain("app-rail__list--foot");
    expect(lists[1]!.text()).toBe("Setup");
    expect(wrapper.find(".app-rail__divider").attributes("aria-hidden")).toBe("true");
  });

  it("names each icon-only chip and counts what is waiting", () => {
    const badged = [{ ...items[0]!, badge: 120 }, ...items.slice(1)];
    wrapper = mount(Rail, { props: { items: badged }, global: railGlobal });
    const today = wrapper.find('[data-rail-app="today"]');
    expect(today.findAll(".sr-only").map((s) => s.text())).toEqual(["Today", ", 120 waiting"]);
    expect(today.find(".app-rail__badge").text()).toBe("99+");
    expect(wrapper.find('[data-rail-app="money"] .app-rail__badge').exists()).toBe(false);
  });

  // Vitest drops scoped CSS, so the shape contract is read from the source.
  it("draws the chip and its ring as Liquid Glass capsules, the badge from the circle tokens", () => {
    const rail = readFileSync("core/app/assets/css/rail.css", "utf8");
    const tokens = readFileSync("core/app/assets/css/variables.css", "utf8");
    const rule = (selector: string) => rail.split(`\n${selector} {`)[1]!.split("\n}")[0]!;
    expect(rule(".app-rail__item")).toContain("border-radius: var(--r-capsule);");
    expect(rule(".app-rail__chip")).toContain("border-radius: var(--r-capsule);");
    expect(rail).toContain("--lg-lens");
    expect(rule(".app-rail__badge")).toContain("top: var(--app-badge-inset);");
    expect(rule(".app-rail__badge")).toContain("right: var(--app-badge-inset);");
    expect(tokens).toContain("--app-icon-radius: var(--shape-circle);");
    expect(tokens).toContain("--app-badge-inset: -4px;");
  });

  it("moves with Left, Right, Home and End", async () => {
    wrapper = mount(Rail, { props: { items }, global: railGlobal, attachTo: document.body });
    (wrapper.find('[data-rail-app="today"]').element as HTMLElement).focus();
    await key('[data-rail-app="today"]', "ArrowRight");
    expect(focused()).toBe("/demo/admin/payments");
    await key('[data-rail-app="money"]', "End");
    expect(focused()).toBe("/demo/admin/settings");
    await key('[data-rail-app="setup"]', "ArrowRight");
    expect(focused()).toBe("/demo");
    await key('[data-rail-app="today"]', "ArrowLeft");
    expect(focused()).toBe("/demo/admin/settings");
    await key('[data-rail-app="setup"]', "Home");
    expect(focused()).toBe("/demo");
  });

  it("emits the chosen app", async () => {
    wrapper = mount(Rail, { props: { items }, global: railGlobal });
    await wrapper.find('[data-rail-app="money"]').trigger("click");
    expect(wrapper.emitted("select")).toEqual([["money"]]);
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

describe("AppFloorStrip", () => {
  const groups = [
    { id: "", label: null, items: [{ id: "home", label: "Home", to: "/demo/home" }] },
    { id: "talk", label: "Talk", items: [{ id: "email", label: "Email", to: "/demo/email", badge: 3 }] },
    { id: "decide", label: "Decide", items: [{ id: "polls", label: "Polls", to: "/demo/polls", badge: 2 }, { id: "ideas", label: "Ideas", to: "/demo/ideas" }] },
  ];
  // The menu itself (focus, Escape, arrows) is reka-ui's; here its content is
  // always drawn, outside the row as the real one's portal puts it.
  const AppDropdownMenuContent = defineComponent({
    setup: (_, { slots }) => () => h(Teleport, { to: "body" }, h("div", { "data-menu": "" }, slots.default?.())),
  });
  const plain = (tag: string) => defineComponent({ setup: (_, { slots }) => () => h(tag, slots.default?.()) });
  const strip = (activeId: string) =>
    mount(FloorStrip, {
      props: { title: "Community", groups, activeId },
      global: {
        stubs: {
          ...global.stubs,
          AppDropdownMenuContent,
          DropdownMenu: plain("div"),
          DropdownMenuTrigger: defineComponent({ inheritAttrs: false, setup: (_, { slots }) => () => slots.default?.() }),
          DropdownMenuItem: plain("div"),
          DropdownMenuLabel: plain("h3"),
        },
      },
      attachTo: document.body,
    });
  const tabs = () => wrapper!.findAll("[data-strip-tab]").map((n) => n.attributes("data-strip-tab"));
  const behindMore = () => [...document.querySelectorAll("[data-strip-more-item]")].map((n) => n.getAttribute("data-strip-more-item"));
  /** Every tab (and More) is 100px wide, in a row of this width. */
  const layOut = (row: number) =>
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return { width: this.classList.contains("app-strip__row") ? row : 100 } as DOMRect;
    });
  afterEach(() => vi.restoreAllMocks());

  it("lists the pages flat in group order as links, the open one current, counts kept", () => {
    wrapper = strip("polls");
    expect(tabs()).toEqual(["home", "email", "polls", "ideas"]);
    expect(wrapper.attributes("aria-label")).toBe("Community pages");
    const open = wrapper.findAll("[aria-current]");
    expect(open).toHaveLength(1);
    expect(open[0]!.attributes()).toMatchObject({ "aria-current": "page", href: "/demo/polls" });
    expect(wrapper.find('[data-strip-tab="email"]').text()).toContain("3 waiting");
    expect(wrapper.find('[data-strip-tab="home"]').text()).toBe("Home");
    expect(wrapper.find("[data-strip-more]").exists()).toBe(false);
  });

  it("moves with Left, Right, Home and End, More included", async () => {
    layOut(330);
    wrapper = strip("home");
    await nextTick();
    (wrapper.find('[data-strip-tab="home"]').element as HTMLElement).focus();
    await key('[data-strip-tab="home"]', "ArrowRight");
    expect(focused()).toBe("/demo/email");
    await key('[data-strip-tab="email"]', "End");
    expect(document.activeElement?.hasAttribute("data-strip-more")).toBe(true);
    await key("[data-strip-more]", "ArrowRight");
    expect(focused()).toBe("/demo/home");
    await key('[data-strip-tab="home"]', "ArrowLeft");
    expect(document.activeElement?.hasAttribute("data-strip-more")).toBe(true);
    await key("[data-strip-more]", "Home");
    expect(focused()).toBe("/demo/home");
  });

  it("puts what does not fit behind More, under its group, with its count", async () => {
    layOut(330);
    wrapper = strip("home");
    await nextTick();
    expect(tabs()).toEqual(["home", "email"]);
    expect(behindMore()).toEqual(["polls", "ideas"]);
    expect([...document.querySelectorAll("[data-menu] h3")].map((n) => n.textContent)).toEqual(["Decide"]);
    expect(wrapper.find("[data-strip-more]").text()).toContain("2 waiting");
    // The open page is always a tab.
    await wrapper.setProps({ activeId: "ideas" });
    expect(tabs()).toEqual(["home", "ideas"]);
    expect(wrapper.find('[data-strip-tab="ideas"]').attributes("aria-current")).toBe("page");
  });

  it("fits whole rows without More, and the open tab first when there is no room", () => {
    expect(stripFit([100, 100, 100], 300, 80, 0)).toEqual({ shown: [0, 1, 2], more: [] });
    expect(stripFit([100, 100, 100], 299, 80, 0)).toEqual({ shown: [0, 1], more: [2] });
    expect(stripFit([100, 100, 100], 120, 80, 2)).toEqual({ shown: [2], more: [0, 1] });
    expect(stripFit([100, 100], 0, 80)).toEqual({ shown: [0, 1], more: [] });
  });
});

describe("AppRail below 1024px", () => {
  const railGlobal = { stubs: { ...global.stubs, AppTooltipContent: true } };
  const apps = [
    items[0]!,
    items[1]!,
    { id: "messages" as const, label: "Messages", icon: "messages-square", to: "/demo/admin/channels", badge: 3 },
  ];
  const pill = (props: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    mount(Rail, { props: { items: apps, compact: true, ...props }, global: railGlobal, ...extra });
  const app = (id: string) => wrapper!.find(`[data-rail-app="${id}"]`);

  it("opens a listed app's pages from any tab, so every page is two taps away", async () => {
    wrapper = pill({ activeId: "money", listed: ["today", "messages"] });
    expect(app("money").attributes("aria-current")).toBe("true");
    expect(app("today").attributes("aria-haspopup")).toBe("dialog");
    await app("today").trigger("click");
    expect(wrapper.emitted("open")).toEqual([["today"]]);
    await app("today").trigger("click", { metaKey: true });
    expect(wrapper.emitted("open")).toHaveLength(1);
    // Money is open but has one page: its chip is a plain link, no one-item sheet.
    expect(app("money").attributes("aria-haspopup")).toBeUndefined();
    await app("money").trigger("click");
    expect(wrapper.emitted("open")).toHaveLength(1);
  });

  it("goes straight to Messages, with its own unread count and no sheet", async () => {
    wrapper = pill({ listed: ["messages"], hasMore: true, moreBadge: 2 });
    expect(app("messages").attributes("aria-haspopup")).toBeUndefined();
    await app("messages").trigger("click");
    expect(wrapper.emitted("open")).toBeUndefined();
    expect(app("messages").find(".app-rail__badge").text()).toBe("3");
    expect(app("messages").findAll(".sr-only").map((n) => n.text())).toEqual(["Messages", ", 3 waiting"]);
    expect(wrapper.find("[data-rail-more] .app-rail__badge").text()).toBe("2");
  });

  it("puts More last, asks for it, and marks it when the page sits behind it", async () => {
    wrapper = pill({ hasMore: true });
    const cells = wrapper.findAll("a, button");
    expect(cells.at(-1)!.attributes("data-rail-more")).toBeDefined();
    expect(cells.at(-2)!.attributes("data-rail-app")).toBe("messages");
    await wrapper.find("[data-rail-more]").trigger("click");
    expect(wrapper.emitted("more")).toHaveLength(1);
    await wrapper.setProps({ moreActive: true });
    expect(wrapper.find("[data-rail-more]").attributes("aria-current")).toBe("true");
  });

  it("has no More when every app fits, and none on the wide rail", async () => {
    wrapper = pill({});
    expect(wrapper.find("[data-rail-more]").exists()).toBe(false);
    await wrapper.setProps({ hasMore: true, compact: false });
    expect(wrapper.find("[data-rail-more]").exists()).toBe(false);
    expect(wrapper.find('[data-rail-app="today"]').attributes("aria-haspopup")).toBeUndefined();
  });

  it("moves with Left and Right, More included", async () => {
    wrapper = pill({ hasMore: true }, { attachTo: document.body });
    (app("today").element as HTMLElement).focus();
    await key('[data-rail-app="today"]', "ArrowLeft");
    expect(document.activeElement?.hasAttribute("data-rail-more")).toBe(true);
    await key("[data-rail-more]", "Home");
    expect(focused()).toBe("/demo");
  });

  // The size contract is read from the stylesheet: six
  // 44px cells, 2px apart, 6px at the ends: 286px, inside a 320px window's 288.
  it("keeps six 44px targets inside a 320px window, without magnification", () => {
    const rail = readFileSync("core/app/assets/css/rail.css", "utf8");
    const rule = (selector: string) => rail.split(`\n${selector} {`)[1]!.split("\n}")[0]!;
    expect(rule(".app-rail--compact .app-rail__item")).toContain("min-width: 44px;");
    expect(rule(".app-rail--compact .app-rail__item")).toContain("min-height: 44px;");
    expect(rule(".app-rail--compact")).toContain("max-width: calc(100vw - 2rem);");
    expect(rule(".app-rail--compact")).toContain("padding: 0.25rem 6px;");
    expect(rule(".app-rail--compact")).toContain("gap: 2px;");
    const magnifier = readFileSync("core/app/composables/useRailMagnify.ts", "utf8");
    expect(magnifier).toContain("const magnify = computed(() => magnifyMatches.value && !toValue(compact));");
  });

  it("gives each role its apps, the rest behind More", () => {
    const all = ["today", "work", "money", "community", "messages", "homes", "setup"] as const;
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

  it("lists Community's five pages with no group heading, and marks a page on any of its old routes", () => {
    const five = ["page-meetings", "page-decisions", "page-email", "page-library", "page-board"];
    const admin = board("admin", ctx({ admin: true }));
    expect(admin.map((g) => g.label)).toEqual([null]);
    expect(admin[0]!.items.map((i) => i.id).slice(0, 5)).toEqual(five);
    const resident = board("member", ctx({}));
    expect(resident.map((g) => g.label)).toEqual([null]);
    expect(resident[0]!.items.map((i) => i.id)).toEqual(["page-meetings", "page-decisions", "page-library", "page-board"]);
    const lists = appPagesFor("admin", ctx({ admin: true }));
    const at = (path: string) => activePage(lists, { path, query: {} }, to)?.entry;
    expect(at("/demo/ledger")).toBe("page-board");
    expect(at("/demo/admin/responsibilities")).toBe("page-board");
    expect(at("/demo/ideas")).toBe("page-decisions");
    expect(at("/demo/rules")).toBe("page-library");
    expect(at("/demo/admin/boardroom")).toBe("page-meetings");
  });

  it("finds the open page by the longest match, and the org root only at the root", () => {
    const lists = appPagesFor("admin", ctx({ admin: true }));
    const at = (path: string) => activePage(lists, { path, query: {} }, to);
    expect(at("/demo/admin/members/12")?.app).toBe("homes");
    expect(at("/demo")?.app).toBe("today");
    expect(at("/demo/nowhere")).toBeNull();
  });

  it("marks Setup on its hub page, which is no page in the strip", () => {
    const lists = appPagesFor("admin", ctx({ admin: true }));
    const at = (path: string) => activePage(lists, { path, query: {} }, to);
    expect(at("/demo/admin/settings")).toEqual({ app: "setup", entry: "settings" });
    // A Setup page still wins on its own path.
    expect(at("/demo/admin/settings/funds")).toEqual({ app: "setup", entry: "funds" });
  });

  it("badges an app from the dock's keys without counting a notice twice", () => {
    const lists = appPagesFor("admin", ctx({ admin: true }));
    const byId = Object.fromEntries(railItems(lists, to, { payments: 2, people: 1, community: 3, meetings: 2 }).map((i) => [i.id, i.badge]));
    expect(byId.money).toBe(2);
    expect(byId.homes).toBe(1);
    expect(byId.community).toBe(3);
  });

  it("badges Messages with its own key, opens the inbox, and still owns a channel room", () => {
    const lists = appPagesFor("admin", ctx({ admin: true }));
    const messages = railItems(lists, to, { messages: 5, community: 1 }).find((i) => i.id === "messages")!;
    expect(messages).toMatchObject({ icon: "messages-square", label: "Messages", badge: 5, to: "/demo/inbox" });
    expect(activePage(lists, { path: "/demo/admin/channels/general", query: {} }, to)?.app).toBe("messages");
  });

  it("stores only a non-default shell choice", () => {
    expect(mergeAppPrefs({}, { shell: { rail: true, list: true } })).toEqual({ shell: { rail: true } });
    expect(mergeAppPrefs({ shell: { rail: true } }, { shell: { rail: false } })).toEqual({});
  });
});
