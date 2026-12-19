/**
 * W4.3 (docs/plan-ux-rollout.md): Vendors as grouped lists by category with
 * Call · Text · Email · Website as buttons that are links; Building access
 * puts Connections in the header's ⋯ (a prop, not a slot behind v-if) for
 * admins only.
 */
import { describe, it, expect, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref, Suspense } from "vue";
import { TabLineStandIn, EmptyStandIn } from "../helpers/stand-ins";

const vendors = [
  { id: "v1", company: "Acme Plumbing", name: "Joe", category: "plumbing", phone: "(555) 123-4567", email: "joe@acme.test", website: "https://acme.test", address: "1 Main St" },
  { id: "v2", company: null, name: "Ann Lee", category: "attorney", phone: null, email: "ann@law.test" },
];
const admin = ref(true);

vi.stubGlobal("definePageMeta", () => {});
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1") }));
vi.stubGlobal("useDirectusItems", () => ({ list: vi.fn() }));
const withPages = ref<string[]>([]);
vi.stubGlobal("useAsyncData", async (key: unknown) => ({ data: typeof key === "function" ? withPages : ref(vendors), status: ref("success"), error: ref(null) }));
vi.stubGlobal("useNavContext", () => ({ ctx: ref({}) }));
vi.stubGlobal("useModules", () => ({ isEnabled: () => true }));
vi.stubGlobal("useRoute", () => ({ query: {} }));
vi.stubGlobal("useRouter", () => ({ replace: vi.fn() }));
vi.stubGlobal("useHead", () => {});
vi.stubGlobal("useRoleContext", () => ({ load: async () => {}, context: ref({ hats: { admin: admin.value }, active: true }) }));

const { default: VendorsPage } = await import("../../app/pages/[slug]/vendors/index.vue");
const { default: BuildingAccessPage } = await import("../../app/components/pages/BuildingAccessPage.vue");
// The real contact verbs (W5.4): vendors draw Call · Text · Email through them.
const { default: AppContactActions } = await import("../../app/components/App/ContactActions.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppPageHeader = defineComponent({
  props: ["title", "facts", "more"],
  setup: (p, { slots }) => () =>
    h("header", { "data-more": (p.more ?? []).map((m: any) => `${m.label}>${m.to}`).join(",") }, [
      (p.facts ?? []).map((f: any) => `${f.value} ${f.noun}`).join(" · "),
      slots.actions?.(),
    ]),
});
const AppGroupedList = defineComponent({ props: ["as"], setup: (p, { slots }) => () => h(p.as ?? "div", slots.default?.()) });
const AppButton = defineComponent({ inheritAttrs: false, props: ["as"], setup: (p, { slots, attrs }) => () => h(p.as ?? "button", attrs, slots.default?.()) });

async function mountPage(Page: any) {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(Page) }) }), {
    global: {
      components: {
        PageContainer: pass(), AppPageHeader, AppGroupedList, AppButton, AppEmptyState: EmptyStandIn, Icon: pass("i"),
        AppTabLine: TabLineStandIn, ConnectionsAccessActivity: pass(), NuxtLink: pass("a"), AppContactActions,
      },
      stubs: { KeepAlive: false },
    },
  });
  await flushPromises();
  return w;
}

describe("vendors", () => {
  it("groups by category with contact verbs as links", async () => {
    const w = await mountPage(VendorsPage);
    expect(w.findAll("[data-testid=vendors-category] h2").map((x) => x.text())).toEqual(["Attorney", "Plumbing"]);
    expect(w.get("header").text()).toBe("2 vendors");
    const acme = w.findAll("[data-testid=vendor-row]")[1]!;
    expect(acme.text()).toContain("Joe");
    expect(acme.text()).toContain("1 Main St");
    const hrefs = acme.findAll("[data-testid=vendor-verbs] a").map((a) => a.attributes("href"));
    expect(hrefs).toEqual(["tel:5551234567", "sms:5551234567", "mailto:joe@acme.test", "https://acme.test"]);
    const ann = w.findAll("[data-testid=vendor-row]")[0]!;
    expect(ann.findAll("[data-testid=vendor-verbs] a").map((a) => a.text())).toEqual(["Email"]);
    expect(w.find("[data-testid=vendor-page-link]").exists()).toBe(false);
  });

  it("links only a vendor whose page the server says opens", async () => {
    withPages.value = [String(vendors[0]!.id)];
    const w = await mountPage(VendorsPage);
    expect(w.findAll("[data-testid=vendor-page-link]")).toHaveLength(1);
    withPages.value = [];
  });
});

describe("Building access", () => {
  it("puts Connections in ⋯ for admins, nothing for others", async () => {
    admin.value = true;
    expect((await mountPage(BuildingAccessPage)).get("header").attributes("data-more")).toBe("Connections>/demo/admin/settings/connections");
    admin.value = false;
    expect((await mountPage(BuildingAccessPage)).get("header").attributes("data-more")).toBe("");
  });
});
