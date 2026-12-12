/**
 * manage/inquiries/[id] (docs/plan-ux-rollout.md W7.4): the staff side of
 * RequestDetail (W7.2: pinned Reply with the internal-note switch, Status and
 * Assign sheets, Edit details), read and written through the inquiries area
 * routes (`via="area"`), so a manager or a helper holding the area works it.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref, Suspense } from "vue";

const route = { params: { id: "req-1" } };
const data = ref<any>(null);
const status = ref("success");
const refresh = vi.fn();
const getOne = vi.fn();
let meta: any;

vi.stubGlobal("definePageMeta", (m: any) => (meta = m));
vi.stubGlobal("useRoute", () => route);
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("useDirectusAuth", () => ({ user: ref({ id: "me" }) }));
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1") }));
vi.stubGlobal("useInquiries", () => ({ getOne }));
vi.stubGlobal("useAsyncData", async (_key: string, fn: () => Promise<any>) => {
  await fn();
  return { data, status, refresh };
});

const Page = (await import("../../app/pages/[slug]/manage/inquiries/[id].vue")).default;

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const RequestsRequestDetail = defineComponent({
  props: ["request", "organizationId", "isBoard", "via", "channel", "isSubmitter", "isAssignee"],
  emits: ["updated"],
  setup: (p, { emit }) => () =>
    h("article", {
      class: "detail",
      "data-props": JSON.stringify({ id: p.request.id, org: p.organizationId, isBoard: p.isBoard, via: p.via, channel: p.channel, isSubmitter: p.isSubmitter, isAssignee: p.isAssignee }),
      onClick: () => emit("updated"),
    }),
});

async function mountPage() {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(Page) }) }), {
    global: { components: { PageContainer: pass(), BackLink: defineComponent({ props: ["to", "label"], setup: (p) => () => h("a", { href: p.to }, p.label) }), RequestsRequestDetail } },
  });
  await flushPromises();
  return w;
}

beforeEach(() => {
  status.value = "success";
  refresh.mockClear();
  getOne.mockReset().mockResolvedValue(null);
});

describe("manage/inquiries/[id]", () => {
  it("is a manager page for the inquiries or violations area", async () => {
    await mountPage();
    expect(meta).toMatchObject({ middleware: ["manager", "subscription"], managerCapability: ["inquiries", "violations"] });
  });

  it("reads the inquiry through the area route and shows the staff RequestDetail", async () => {
    data.value = { request: { id: "req-1", title: "Leak", submitted_by: "owner-1", assigned_to: { id: "me" } }, channel: { slug: "ticket-leak" } };
    const w = await mountPage();
    expect(getOne).toHaveBeenCalledWith("req-1");
    expect(w.get("a").attributes("href")).toBe("/demo/manage/inquiries");
    expect(JSON.parse(w.get(".detail").attributes("data-props")!)).toEqual({
      id: "req-1",
      org: "org1",
      isBoard: true,
      via: "area",
      channel: { slug: "ticket-leak" },
      isSubmitter: false,
      isAssignee: true,
    });
    await w.get(".detail").trigger("click");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("shows the spinner while loading and says so when the inquiry is not there", async () => {
    status.value = "idle";
    data.value = null;
    let w = await mountPage();
    expect(w.find(".spinner-ios").exists()).toBe(true);
    status.value = "success";
    w = await mountPage();
    expect(w.find(".detail").exists()).toBe(false);
    expect(w.text()).toContain("Inquiry not found.");
  });
});
