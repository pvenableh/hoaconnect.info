/**
 * The Building feed (docs/plan-ux-rollout.md W2.3): a sent email's card opens
 * its web view, and Comment opens the thread in a sheet on a phone and inline
 * at the desk.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { Suspense, defineComponent, h, ref } from "vue";

const compact = ref(true);
vi.stubGlobal("useWidthClass", () => ({ isCompact: compact }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));

const { default: FeedItem } = await import("../../app/components/feed/FeedItem.vue");

const NuxtLink = defineComponent({ props: ["to"], setup: (p, { slots }) => () => h("a", { href: p.to }, slots.default?.()) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) });
const AppBottomSheet = defineComponent({
  props: ["open", "title"],
  setup: (p, { slots }) => () => (p.open ? h("section", { "data-sheet": p.title }, slots.default?.()) : null),
});
const CommentsCommentThread = defineComponent({ setup: () => () => h("div", { class: "thread" }) });
const stub = defineComponent({ setup: () => () => h("div") });

const item = (extra: Record<string, unknown> = {}) => ({
  id: "a-1",
  sourceCollection: "hoa_announcements",
  sourceId: "1",
  kind: "announcement",
  title: "Pool opens Saturday",
  date: new Date().toISOString(),
  icon: "lucide:megaphone",
  accent: "blue",
  ...extra,
});

const mountIt = (it = item()) =>
  mount(FeedItem as any, {
    props: { item: it, organizationId: "o1", isMember: true },
    global: {
      components: { NuxtLink, AppButton, AppBottomSheet, CommentsCommentThread, CommentsReactionBar: stub, PollsPollCard: stub, Icon: stub },
    },
  });

beforeEach(() => {
  compact.value = true;
});

describe("FeedItem", () => {
  it("links a sent email's card to its web view", () => {
    const w = mountIt(item({ sourceCollection: "hoa_emails", sourceId: "e9", kind: "email", title: "Annual meeting" }));
    expect(w.get("a").attributes("href")).toBe("/demo/announcements/email/e9");
  });

  it("leaves an announcement's title unlinked", () => {
    expect(mountIt().find("a").exists()).toBe(false);
  });

  it("opens comments in a sheet on a phone, titled with the post", async () => {
    const w = mountIt();
    await w.get("[data-testid=feed-comment]").trigger("click");
    expect(w.get("[data-sheet='Pool opens Saturday']").find(".thread").exists()).toBe(true);
    expect(w.get("[data-testid=feed-comment]").text()).toBe("Comment");
  });

  it("opens comments inline at the desk", async () => {
    compact.value = false;
    const w = mountIt();
    await w.get("[data-testid=feed-comment]").trigger("click");
    expect(w.find("[data-sheet]").exists()).toBe(false);
    expect(w.find(".thread").exists()).toBe(true);
    expect(w.get("[data-testid=feed-comment]").text()).toBe("Hide comments");
  });
});

describe("announcements/email/[id]", () => {
  const mountPage = async (back: string | null) => {
    window.history.replaceState({ back }, "");
    vi.stubGlobal("definePageMeta", () => {});
    vi.stubGlobal("useHead", () => {});
    vi.stubGlobal("navigateTo", vi.fn());
    vi.stubGlobal("createError", (e: unknown) => e);
    vi.stubGlobal("useRoute", () => ({ params: { slug: "demo", id: "e9" }, path: "/demo/announcements/email/e9" }));
    const routerBack = vi.fn();
    vi.stubGlobal("useRouter", () => ({ back: routerBack }));
    vi.stubGlobal("useFetch", async () => ({ data: ref({ id: "e9", subject: "Annual meeting" }), error: ref(null) }));
    const Page = (await import("../../app/pages/[slug]/announcements/email/[id].vue")).default;
    const Wrapper = defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(Page as any) }) });
    const w = mount(Wrapper, { global: { components: { AppButton, Icon: stub } } });
    await flushPromises();
    return { w, routerBack };
  };

  it("shows the subject, and Back when you came from the app", async () => {
    const { w, routerBack } = await mountPage("/demo/feed");
    expect(w.get("[data-testid=email-web-bar]").text()).toContain("Annual meeting");
    await w.get("[data-testid=email-web-back]").trigger("click");
    expect(routerBack).toHaveBeenCalled();
    expect(w.get("iframe").attributes("src")).toBe("/api/email/view/e9");
  });

  it("has no Back when opened from a mail client", async () => {
    const { w } = await mountPage(null);
    expect(w.find("[data-testid=email-web-back]").exists()).toBe(false);
  });
});
