/**
 * The thread's sheets (docs/plan-ux-rollout.md W2.2): channel members is a
 * bottom sheet (no reka dialog; `form-dialogs` stays 0), muting there tells the
 * roster's shared state, and an image attachment opens large in AppPhotoSheet
 * instead of a new tab.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));

const setMuted = vi.fn();
vi.stubGlobal("useChannelUnread", () => ({ setMuted }));
vi.stubGlobal("useDirectusItems", () => ({ list: vi.fn(async () => []) }));
vi.stubGlobal("useDirectusAuth", () => ({ user: ref({ id: "u1" }) }));
vi.stubGlobal("useMemberNames", () => ({ nameOf: (u: any) => u?.first_name ?? "Someone" }));
vi.stubGlobal("useDirectusFiles", () => ({
  getUrl: (id: string) => `/assets/${id}`,
  getAuthUrl: (id: string, o?: { download?: boolean }) => `/api/directus/assets/${id}${o?.download ? "?download" : ""}`,
}));
const fetchMock = vi.fn(async (url: string) =>
  url === "/api/hoa/channels/attachments"
    ? [
        { id: "a", title: "Gate.jpg", type: "image/jpeg" },
        { id: "b", title: "Minutes.pdf", type: "application/pdf", filesize: 1000 },
        { id: "c", title: "Pool.png", type: "image/png" },
      ]
    : { ok: true },
);
vi.stubGlobal("$fetch", fetchMock);

const AppBottomSheet = defineComponent({
  props: ["open", "title", "description"],
  emits: ["update:open"],
  setup: (p, { slots }) => () => (p.open ? h("section", { "data-sheet": p.title }, [h("p", p.description), slots.default?.()]) : null),
});
const AppPhotoSheet = defineComponent({
  props: ["open", "index", "photos", "title"],
  setup: (p) => () => (p.open ? h("div", { "data-photo-sheet": p.index, "data-count": p.photos.length }) : null),
});
const AppSwitch = defineComponent({
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup: (p, { emit }) => () => h("button", { "data-switch": "", onClick: () => emit("update:modelValue", !p.modelValue) }),
});
const pass = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
const Icon = defineComponent({ setup: () => () => h("i") });

beforeEach(() => {
  setMuted.mockClear();
  fetchMock.mockClear();
});

describe("ChannelsChannelMembersPanel", () => {
  it("is a bottom sheet with the mute switch first", async () => {
    const Panel = (await import("~/components/channels/ChannelMembersPanel.vue")).default;
    const w = mount(Panel as any, {
      props: { channelId: "c1", organizationId: "o1", open: true },
      global: { components: { AppBottomSheet, AppSwitch, AppInput: pass, Icon } },
    });
    await flushPromises();
    expect(w.get("[data-sheet='Channel members']").text()).toContain("People who can see this channel.");
    await w.get("[data-switch]").trigger("click");
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith("/api/hoa/channels/c1/mute", { method: "POST", body: { muted: true } });
    expect(setMuted).toHaveBeenCalledWith("c1", true);
  });
});

describe("ChannelsChannelAttachments", () => {
  it("links a file that is not an image through the app, which Directus would refuse", async () => {
    const Att = (await import("~/components/channels/ChannelAttachments.vue")).default;
    const w = mount(Att as any, { props: { ids: ["a", "b", "c"] }, global: { components: { AppPhotoSheet, Icon } } });
    await flushPromises();
    expect(w.findAll("a").map((a) => a.attributes("href"))).toEqual(["/assets/a", "/api/directus/assets/b?download", "/assets/c"]);
  });

  it("opens an image in the photo sheet at its place among the images", async () => {
    const Att = (await import("~/components/channels/ChannelAttachments.vue")).default;
    const w = mount(Att as any, {
      props: { ids: ["a", "b", "c"] },
      global: { components: { AppPhotoSheet, Icon } },
    });
    await flushPromises();
    const imgs = w.findAll("[data-testid=channel-attachment-image]");
    expect(imgs).toHaveLength(2);
    expect(imgs[1]!.attributes("target")).toBeUndefined();
    await imgs[1]!.trigger("click");
    const sheet = w.get("[data-photo-sheet]");
    expect(sheet.attributes("data-photo-sheet")).toBe("1");
    expect(sheet.attributes("data-count")).toBe("2");
  });
});
