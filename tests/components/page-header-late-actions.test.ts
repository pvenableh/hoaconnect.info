/**
 * A page header whose actions arrive after the data does (PB.9): Past Years
 * passes `<template v-if="years?.canUpload" #actions>`, and `years` loads after
 * mount. The header must show the actions once the slot turns on; a computed
 * over the (non-reactive) slots had cached "no actions" for good.
 */
import { describe, it, expect, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, onMounted, ref, useSlots, watchEffect } from "vue";
import { TabLineStandIn } from "../helpers/stand-ins";

vi.stubGlobal("computed", computed);
vi.stubGlobal("ref", ref);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("useSlots", useSlots);
vi.stubGlobal("watchEffect", watchEffect);
vi.stubGlobal("usePageTitle", () => ({ setPageTitle: () => {}, hasOutlet: ref(false) }));
vi.stubGlobal("useRoute", () => ({ params: {}, path: "/x" }));
vi.stubGlobal("useNavContext", () => ({ appPages: ref([]) }));
vi.stubGlobal("useNuxtApp", () => ({ isHydrating: false }));

const { default: AppPageHeader } = await import("~/components/App/PageHeader.vue");
const stubs = { NuxtLink: true, Icon: true, AppHeaderMore: true, AppSplitButton: true, AppFactsLine: true, AppTabLine: TabLineStandIn };

describe("a header whose actions turn on after load", () => {
  it("shows the actions once the page's condition is met", async () => {
    const ready = ref(false);
    const Page = defineComponent({
      setup: () => () =>
        h(AppPageHeader, { title: "Past Years" }, ready.value ? { actions: () => h("button", { "data-testid": "upload" }, "Upload Statement") } : {}),
    });
    const w = mount(Page, { global: { stubs } });
    await flushPromises();
    expect(w.find("[data-testid=upload]").exists()).toBe(false);
    ready.value = true;
    await flushPromises();
    expect(w.find("[data-testid=upload]").exists()).toBe(true);
    expect(w.find(".page-header__actions").exists()).toBe(true);
    w.unmount();
  });
});
