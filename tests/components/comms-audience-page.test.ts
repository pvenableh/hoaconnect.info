/**
 * Communications › Audience (docs/plan-ux-rollout.md W9.5): the title is on
 * AppPageHeader; on phones the groups (All members, Owners, Tenants) are rows
 * with their counts, each "Send a notice to …" linking to the composer with
 * `?audience=<key>`, and the reach summary is a facts line. The desk keeps its
 * cards and Compose buttons.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref, resolveComponent, Suspense } from "vue";

vi.mock("#core/shared/members/residency", () => ({
  RESIDENCY_UNIT_FIELDS: [],
  standingFor: (m: any) => m.member_type,
}));

const members = [
  { id: "m1", member_type: "owner", email: "a@x.test", user: "u1" },
  { id: "m2", member_type: "owner", email: "b@x.test", user: null },
  { id: "m3", member_type: "tenant", email: null, user: null },
];

const phone = ref(true);
const navigateTo = vi.fn();
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("definePageMeta", () => {});
vi.stubGlobal("navigateTo", navigateTo);
vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1") }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("useDirectusItems", () => ({ list: vi.fn() }));
vi.stubGlobal("useAsyncData", async () => ({ data: ref(members), status: ref("success") }));

const { default: AudiencePage } = await import("../../app/pages/[slug]/admin/communications/audience/index.vue");
const { default: AppGroupedRow } = await import("../../app/components/App/GroupedRow.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppPageHeader = defineComponent({
  props: ["title", "facts"],
  setup: (p) => () =>
    h("header", [h("h1", p.title), p.facts ? h("p", { class: "facts" }, p.facts.map((f: any) => `${f.value} ${f.noun}`).join(" · ")) : null]),
});
const AppGroupedList = defineComponent({ inheritAttrs: false, props: ["as"], setup: (p, { slots, attrs }) => () => h(p.as ?? "div", attrs, slots.default?.()) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) });
const NuxtLink = defineComponent({ props: ["to"], setup: (p, { slots, attrs }) => () => h("a", { ...attrs, href: p.to }, slots.default?.()) });
const StaggerList = defineComponent({ props: ["items"], setup: (p, { slots }) => () => h("div", p.items.map((item: any) => slots.default?.({ item }))) });

async function mountPage() {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(AudiencePage) }) }), {
    global: {
      components: {
        PageContainer: pass(), CommunicationsTabs: pass(), AppPageHeader, AppGroupedList, AppGroupedRow, AppButton, NuxtLink, StaggerList,
        WidgetRowSkeleton: pass(), AppCard: pass(), CardContent: pass(), Icon: pass("i"),
      },
    },
  });
  await flushPromises();
  return w;
}

beforeEach(() => {
  phone.value = true;
  navigateTo.mockClear();
});

describe("audience on a phone", () => {
  it("the title is on AppPageHeader, the reach summary a facts line", async () => {
    const w = await mountPage();
    expect(w.get("header h1").text()).toBe("Audience");
    expect(w.get(".facts").text()).toBe("3 members · 2 reachable by email · 1 has a portal login");
    w.unmount();
  });

  it("each group is a row with its count, linking to compose?audience=<key>", async () => {
    const w = await mountPage();
    const rows = w.findAll("[data-testid=audience-row]");
    expect(rows.map((r) => r.find(".type-card").text())).toEqual([
      "Send a notice to all members",
      "Send a notice to owners",
      "Send a notice to tenants",
    ]);
    expect(rows.map((r) => r.find(".grouped-row__trailing").text())).toEqual(["3 members", "2 members", "1 member"]);
    expect(rows.map((r) => r.attributes("href"))).toEqual([
      "/demo/admin/communications/compose?audience=all",
      "/demo/admin/communications/compose?audience=owners",
      "/demo/admin/communications/compose?audience=tenants",
    ]);
    w.unmount();
  });
});

describe("audience at the desk", () => {
  it("keeps its cards; Compose goes to the composer for that group", async () => {
    phone.value = false;
    const w = await mountPage();
    expect(w.findAll("[data-testid=audience-row]")).toHaveLength(0);
    expect(w.find(".facts").exists()).toBe(false);
    expect(w.text()).toContain("Reachable by email");
    const compose = w.findAll("button").filter((b) => b.text().includes("Compose"));
    expect(compose).toHaveLength(3);
    await compose[1]!.trigger("click");
    expect(navigateTo).toHaveBeenCalledWith("/demo/admin/communications/compose?audience=owners");
    w.unmount();
  });
});
