/** How This Works (docs/spec-guides.md §3.1). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, nextTick, onMounted, ref, watch } from "vue";
import { guideContext } from "../../core/shared/guides/select";
import type { GuideAudience, GuideScreen } from "../../core/shared/guides/types";

const audience = ref<GuideAudience[]>(["admin"]);
const off = ref<string[]>([]);
const showAgain = vi.fn();
const navigate = vi.fn();
const compact = ref(false);

vi.mock("@/components/ui/sheet", () => {
  const box = (name: string) => defineComponent({ name, props: ["open"], setup: (p, { slots }) => () => (p.open === false ? null : h("div", slots.default?.())) });
  return { Sheet: box("Sheet"), SheetHeader: box("SheetHeader"), SheetTitle: box("SheetTitle") };
});
vi.mock("@vueuse/core", () => ({
  createReusableTemplate: () => {
    let render: (() => unknown) | undefined;
    return [
      defineComponent({ setup: (_, { slots }) => () => ((render = slots.default as never), null) }),
      defineComponent({ setup: () => () => h("div", render?.() as never) }),
    ];
  },
}));

for (const [k, v] of Object.entries({ ref, computed, watch, onMounted, nextTick })) vi.stubGlobal(k, v);
vi.stubGlobal("useGuides", () => ({
  orgId: ref("org"),
  off,
  load: vi.fn(),
  showAgain,
  contextFor: (screen: GuideScreen) =>
    guideContext(screen, { on: true, setup: "hoa_connect", law: null, recorder: "app", quickbooksPush: false, community: "Palm Court", system: "x" }, audience.value),
}));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/palm${p}` }));
vi.stubGlobal("useWidthClass", () => ({ isCompact: compact }));
vi.stubGlobal("navigateTo", navigate);

const Panel = (await import("../../app/components/Guide/Panel.vue")).default;
const AppButton = defineComponent({ setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) });
const Box = defineComponent({ props: ["open"], setup: (p, { slots }) => () => (p.open === false ? null : h("div", slots.default?.())) });
const global = { components: { AppButton, AppSheetContent: Box, AppBottomSheet: Box, Icon: defineComponent({ setup: () => () => h("i") }) } };

const render = () => mount(Panel, { props: { screen: "ways-to-pay" }, global, attachTo: document.body });

beforeEach(() => {
  audience.value = ["admin"];
  off.value = [];
  navigate.mockClear();
});

describe("GuidePanel", () => {
  it("draws nothing for someone with no guides here", () => {
    audience.value = ["board"];
    expect(render().find("button").exists()).toBe(false);
  });

  it("opens closed cards, shows steps and follows a link", async () => {
    const w = render();
    expect(w.text()).toContain("How This Works");
    await w.find("[data-testid='guide-trigger']").trigger("click");
    expect(w.text()).toContain("How Ways to Pay works");
    const head = w.find("button[aria-expanded]");
    expect(head.attributes("aria-expanded")).toBe("false");
    await head.trigger("click");
    expect(head.attributes("aria-expanded")).toBe("true");
    await w.findAll("button").find((b) => b.text() === "Open Ways to Pay")!.trigger("click");
    await flushPromises();
    expect(navigate).toHaveBeenCalledWith("/palm/admin/ways-to-pay");
    expect(document.activeElement).toBe(w.find("[data-testid='guide-trigger']").element);
  });

  it("offers dismissed tips back", async () => {
    off.value = ["zelle-qr"];
    const w = render();
    await w.find("[data-testid='guide-trigger']").trigger("click");
    await w.find("[data-testid='guide-show-tips']").trigger("click");
    expect(showAgain).toHaveBeenCalled();
  });
});

const Buttons = (await import("../../app/components/Guide/HandoffButtons.vue")).default;

describe("GuideHandoffButtons", () => {
  const sheets = (who: GuideAudience[]) => {
    audience.value = who;
    return mount(Buttons, { global }).text();
  };
  it("offers the board sheet to the board, and no bookkeeper sheet outside QuickBooks", () => {
    expect(sheets(["board"])).toContain("Sheet for the Board");
    expect(sheets(["admin"])).not.toContain("Bookkeeper");
    expect(sheets(["owner"])).toBe("");
  });
});
