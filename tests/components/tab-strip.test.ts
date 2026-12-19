/** AppTabStrip: the active tab is read from `?tab=`, a click writes it back (replace), the first tab keeps a clean URL. */
import { describe, it, expect, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { computed, reactive, h, defineComponent } from "vue";

const route = reactive<{ path: string; query: Record<string, any> }>({ path: "/acme/polls", query: {} });
const replace = vi.fn();
vi.stubGlobal("computed", computed);
vi.stubGlobal("useRoute", () => route);
vi.stubGlobal("useRouter", () => ({ replace }));

const Line = defineComponent({
  props: ["items", "modelValue", "label"],
  emits: ["update:modelValue"],
  setup: (p, { emit }) => () =>
    h("div", { "data-active": p.modelValue }, p.items.map((i: any) =>
      h("button", { "data-testid": `t-${i.value}`, onClick: () => emit("update:modelValue", i.value) }, i.label))),
});

import TabStrip from "../../app/components/App/TabStrip.vue";
const items = [{ key: "ideas", label: "Ideas" }, { key: "open", label: "Open votes" }, { key: "closed", label: "Closed" }];
const make = () => mount(TabStrip, { props: { items }, global: { components: { AppTabLine: Line } } });

describe("AppTabStrip route binding", () => {
  it("falls back to the first tab with no or an unknown ?tab=", () => {
    route.query = {};
    expect(make().find("[data-active]").attributes("data-active")).toBe("ideas");
    route.query = { tab: "nope" };
    expect(make().find("[data-active]").attributes("data-active")).toBe("ideas");
  });
  it("reads the active tab from ?tab=", () => {
    route.query = { tab: "closed" };
    expect(make().find("[data-active]").attributes("data-active")).toBe("closed");
  });
  it("writes ?tab= with replace, keeping other query keys and the path", async () => {
    route.query = { q: "x" };
    await make().find('[data-testid="t-open"]').trigger("click");
    expect(replace).toHaveBeenLastCalledWith({ path: "/acme/polls", query: { q: "x", tab: "open" } });
  });
  it("keeps the default tab's URL clean", async () => {
    route.query = { tab: "open" };
    await make().find('[data-testid="t-ideas"]').trigger("click");
    expect(replace).toHaveBeenLastCalledWith({ path: "/acme/polls", query: {} });
  });
});
