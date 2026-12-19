/**
 * Support (docs/plan-ux-rollout.md W2.4, the thread rules): the request's
 * subject is the page header with Back to the list, the reply box is the
 * pinned composer (two rows on a phone), and image attachments open in
 * AppPhotoSheet instead of a new tab.
 */
import { describe, it, expect, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { Suspense, defineComponent, h, ref } from "vue";
import { EmptyStandIn } from "../helpers/stand-ins";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));

const compact = ref(true);
vi.stubGlobal("useWidthClass", () => ({ isCompact: compact }));
vi.stubGlobal("definePageMeta", () => {});
vi.stubGlobal("useHead", () => {});
vi.stubGlobal("useRoute", () => ({ params: { id: "s1" } }));
vi.stubGlobal("useFetch", async () => ({
  data: ref({
    request: { subject: "Can't upload a photo", category: "bug", status: "open", mine: true },
    messages: [
      {
        id: "m1",
        author: "Owen",
        at: "2026-12-10T10:00:00Z",
        body: "It spins forever.",
        attachments: [
          { id: "f1", name: "shot.png", type: "image/png", size: 1000, url: "/a/f1" },
          { id: "f2", name: "log.txt", type: "text/plain", size: 20, url: "/a/f2" },
          { id: "f3", name: "shot2.jpg", type: "image/jpeg", size: 1000, url: "/a/f3" },
        ],
      },
    ],
  }),
  error: ref(null),
  refresh: vi.fn(),
}));

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppPageHeader = defineComponent({
  props: ["title", "description", "backTo", "backLabel"],
  setup: (p) => () => h("header", { "data-title": p.title, "data-back": p.backTo }, p.description),
});
const AppTextarea = defineComponent({ props: ["rows", "modelValue"], setup: (p) => () => h("textarea", { rows: p.rows }) });
const AppPhotoSheet = defineComponent({
  props: ["open", "index", "photos"],
  setup: (p) => () => (p.open ? h("div", { "data-photo-sheet": p.index, "data-count": p.photos.length }) : null),
});

const mountPage = async () => {
  const Page = (await import("../../app/pages/support/[id].vue")).default;
  const Wrapper = defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(Page as any) }) });
  const w = mount(Wrapper, {
    global: {
      components: {
        PageContainer: pass(),
        AppPageHeader,
        AppEmptyState: EmptyStandIn,
        AppTextarea,
        AppButton: pass("button"),
        Label: pass("label"),
        SupportAttachmentPicker: pass(),
        SupportAttachmentList: (await import("../../app/components/Support/AttachmentList.vue")).default,
        AppPhotoSheet,
        Icon: pass("i"),
      },
    },
  });
  await flushPromises();
  return w;
};

describe("support/[id]", () => {
  it("puts the subject in the header with Back to Help & support", async () => {
    const w = await mountPage();
    const header = w.get("header");
    expect(header.attributes("data-title")).toBe("Can't upload a photo");
    expect(header.attributes("data-back")).toBe("/support");
    expect(header.text()).toBe("Something isn't working · Open");
  });

  it("gives the pinned reply two rows on a phone", async () => {
    const w = await mountPage();
    expect(w.get("[data-testid=support-reply] textarea").attributes("rows")).toBe("2");
  });

  it("opens an image attachment in the photo sheet, not a new tab", async () => {
    const w = await mountPage();
    const imgs = w.findAll("[data-testid=support-attachment-image]");
    expect(imgs).toHaveLength(2);
    expect(imgs[1]!.attributes("target")).toBeUndefined();
    await imgs[1]!.trigger("click");
    expect(w.get("[data-photo-sheet]").attributes("data-photo-sheet")).toBe("1");
    expect(w.get("[data-photo-sheet]").attributes("data-count")).toBe("2");
  });
});
