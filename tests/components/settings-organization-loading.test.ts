/**
 * Settings > General: the membership answers before the community's row does.
 * Until the row lands the page is loading; it must not say no community is selected.
 */
import { describe, it, expect, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, onMounted, ref, Suspense } from "vue";
import { TabLineStandIn, PageHeaderStandIn } from "../helpers/stand-ins";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.stubGlobal("onMounted", onMounted);
let land: (row: unknown) => void = () => {};
const selectedOrgId = ref<string | null>("org1");
vi.stubGlobal("useOrgNavigation", () => ({ navigateToOrg: vi.fn(), buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("usePhoneLayout", () => ref(false));
vi.stubGlobal("useActiveHoa", () => ({ patchActiveHoa: vi.fn() }));
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId, isLoading: ref(false) }));
vi.stubGlobal("useDirectusItems", () => ({ get: () => new Promise((r) => (land = r)) }));
vi.stubGlobal("useTabQuery", () => ref("general"));

const { default: Page } = await import("../../app/components/pages/SettingsOrganizationPage.vue");
const pass = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });

async function mountPage() {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(Page) }) }), {
    global: {
      components: { PageContainer: pass, AppButton: pass, AppTabPanels: pass },
      stubs: { Icon: true, AppPageHeader: PageHeaderStandIn, AppTabLine: TabLineStandIn, SettingsOrganizationInfoForm: true },
    },
  });
  await flushPromises();
  return w;
}

describe("Settings > General while the community is read", () => {
  it("says it is loading, then shows the page", async () => {
    selectedOrgId.value = "org1";
    const w = await mountPage();
    expect(w.text()).toContain("Loading organization");
    expect(w.text()).not.toContain("No Organization Selected");
    land({ id: "org1", name: "Harborview Lofts", settings: null });
    await flushPromises();
    expect(w.text()).not.toContain("Loading organization");
    expect(w.text()).not.toContain("No Organization Selected");
    w.unmount();
  });

  it("still says so when there is no community", async () => {
    selectedOrgId.value = null;
    const w = await mountPage();
    expect(w.text()).toContain("No Organization Selected");
    w.unmount();
  });
});
