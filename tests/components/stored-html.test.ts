/**
 * What people write is stored by their browser, so a hand-made request can
 * store any HTML. Comments, channel messages, request descriptions,
 * announcements, the bell's sheet and rules show it through v-html: nothing in
 * it may run, and what the editors make must survive.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { computed, defineComponent, h, inject, onBeforeUnmount, onMounted, provide, ref, useId } from "vue";
import { openScreen } from "../helpers/saving-page";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));

for (const [name, value] of Object.entries({ inject, provide, onMounted, onBeforeUnmount, useId })) vi.stubGlobal(name, value);
vi.stubGlobal("$fetch", vi.fn(async () => ({})));
vi.stubGlobal("useRuntimeConfig", () => ({ public: { directus: { url: "http://d" } } }));
vi.stubGlobal("useDirectusAuth", () => ({ user: ref({ id: "me" }) }));
vi.stubGlobal("useDirectusItems", () => ({ create: vi.fn(), update: vi.fn(), remove: vi.fn(), get: vi.fn(async () => null), list: vi.fn(async () => []) }));
vi.stubGlobal("useDirectusFiles", () => ({ getUrl: () => "", getAuthUrl: () => "" }));
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn(), prompt: vi.fn() }));
vi.stubGlobal("useMemberNames", () => ({ nameOf: () => "Ann" }));
vi.stubGlobal("usePostingPause", () => ({ paused: ref(false), composerLine: ref("") }));
vi.stubGlobal("useNotifyEvent", () => ({ announce: vi.fn() }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => p }));
vi.stubGlobal("useModules", () => ({ isEnabled: () => false }));
// RequestDetail's editing presence and save check (docs/spec-presence.md): silent here.
vi.stubGlobal("useEditingPresence", () => ({ others: ref([]) }));
vi.stubGlobal("useSaveGuard", () => ({ stamp: ref(null), expect: () => ({ date_updated: null }), save: async (run: any) => run(undefined) }));
vi.stubGlobal("useCurrentDomainAccess", () => ({
  isAdminOfCurrentDomain: ref(false), isBoardMemberOfCurrentDomain: ref(false), isPropertyManagerOfCurrentDomain: ref(false), canWorkArea: () => false,
}));
vi.stubGlobal("useRealtimeSubscription", () => ({ data: ref([]), isLoading: ref(false), isConnected: ref(true), error: ref(null), refresh: vi.fn() }));
vi.stubGlobal("useComments", () => ({ isAuthor: () => false }));
vi.stubGlobal("useRequests", () => ({ currentState: () => "open" }));
vi.stubGlobal("useInquiries", () => ({}));
vi.stubGlobal("useProjects", () => ({}));
vi.stubGlobal("useRequestQueueActions", () => ({ held: ref(new Set()), view: (r: any[]) => r }));
vi.stubGlobal("useShortcuts", vi.fn());
vi.stubGlobal("useShortcutsSheet", () => ({ isOpen: ref(false) }));
vi.stubGlobal("useWidthClass", () => ({ isCompact: computed(() => false) }));
vi.stubGlobal("navigateTo", vi.fn());
vi.stubGlobal("useRouter", () => ({ push: vi.fn() }));
vi.stubGlobal("useRoute", () => ({ query: {}, params: {} }));
vi.stubGlobal("definePageMeta", vi.fn());
vi.stubGlobal("useSelectedOrg", async () => ({ isAdmin: ref(false), selectedOrgId: ref("o1") }));
vi.stubGlobal("refDebounced", (r: unknown) => r);
vi.stubGlobal("useAnnouncements", () => ({
  selectedAnnouncement: ref({ id: "a1", title: "News", announcement_type: "general", content: shown }), isSheetOpen: ref(true), closeAnnouncement: vi.fn(), getTypeClasses: () => ({ bg: "", text: "", icon: "", label: "" }), formatDate: () => "", expiresSoon: () => false,
}));
vi.stubGlobal("useNotifications", () => ({
  selectedNotification: ref({ id: "n1", type: bellType, title: "News", content: shown, metadata: {} }), isSheetOpen: ref(true), closeNotification: vi.fn(), getNotificationStyle: () => ({}),
}));
vi.stubGlobal("useGovernance", () => ({
  listRules: vi.fn(async () => [{ id: "g1", title: "Pets", status: "published" }]), search: vi.fn(async () => []), getRule: vi.fn(async () => ({ id: "g1", title: "Pets", content: shown })),
  createRule: vi.fn(), updateRule: vi.fn(), removeRule: vi.fn(), GOVERNANCE_CATEGORIES: [],
}));

/** What the sheets' composables hand them. */
let shown = "";
let bellType = "announcement";

const load = async (p: string) => (await import(/* @vite-ignore */ `../../app/components/${p}.vue`)).default;
const Open = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
const sheet = (path: string, type = "") => async (html: string) => {
  shown = html;
  bellType = type;
  return (await openScreen(await load(path), {}, { AppSheetContent: Open, AppSheetHeader: Open })).w.element as HTMLElement;
};

const SHOWN: [string, (html: string) => Promise<HTMLElement>][] = [
  ["a comment", async (body) => {
    const comment = { id: "c1", body, user_created: { id: "other" }, replies: [] };
    return (await openScreen(await load("comments/CommentItem"), { comment, targetCollection: "hoa_requests", targetId: "r1", organizationId: "o1" })).w.element as HTMLElement;
  }],
  ["a channel message", async (content) => {
    const message = { id: "m1", content, user_created: { id: "other" }, channel: "c1", date_created: "2026-12-01T00:00:00Z" };
    return (await openScreen(await load("channels/ChannelMessage"), { message, channelId: "c1", organizationId: "o1" })).w.element as HTMLElement;
  }],
  ["a request's description", async (description) => {
    const request = { id: "r1", type: "maintenance", status: "open", title: "Leak", metadata: {}, submitted_by: { id: "other" }, description };
    return (await openScreen(await load("requests/RequestDetail"), { request, organizationId: "o1" })).w.element as HTMLElement;
  }],
  ["an announcement", sheet("Announcement/Sheet")],
  ["an announcement in the bell", sheet("Notification/Sheet", "announcement")],
  ["a meeting in the bell", sheet("Notification/Sheet", "meeting")],
  ["a community rule", async (html) => {
    shown = html;
    const { w, state } = await openScreen((await import("../../app/components/library/RulesTab.vue")).default);
    state.detailCache = { g1: { id: "g1", content: html } };
    state.results = [{ id: "g1", title: "Pets", status: "published" }];
    state.openRuleId = "g1";
    await flushPromises();
    return w.element as HTMLElement;
  }],
];
const shownBody = () => document.querySelector(".prose, .tiptap-content")!;

const IMG = "https://files.example/a.png";
const HOSTILE =
  `<p>Hello</p><img src="${IMG}" onerror="steal()"><img src="x" onerror="steal()"><script>steal()</script><svg onload="steal()"></svg>` +
  `<p onclick="steal()">there</p><a href="java&#x73;cript:steal()">link</a><iframe src="https://evil.example"></iframe>` +
  `<form action="https://evil.example"><input name="password"></form><p style="position:fixed;inset:0" class="fixed inset-0">cover</p>`;

beforeEach(() => void (document.body.innerHTML = ""));

describe.each(SHOWN)("%s", (_name, show) => {
  it("shows the words of hostile HTML and runs none of it", async () => {
    await show(HOSTILE);
    const body = shownBody();
    expect(body.textContent).toContain("Hello");
    expect(body.textContent).toContain("there");
    expect(body.querySelectorAll("script, svg, iframe, form, input, [class*=fixed]")).toHaveLength(0);
    for (const el of body.querySelectorAll("*")) {
      for (const a of el.attributes) {
        expect(a.name).not.toMatch(/^on/i);
        expect(a.value).not.toMatch(/script:|steal|position/i);
      }
    }
  });

  it("keeps what the editor makes: formatting, links, photos and mentions", async () => {
    await show(
      `<p><strong>Bold</strong> <a class="text-primary underline" href="https://ok.example/?a=1&amp;b=2">site</a> ` +
        `<span class="mention" data-type="mention" data-id="u1" data-label="Bo">@Bo</span></p><ul><li><p>One</p></li></ul><img src="${IMG}">`,
    );
    const body = shownBody();
    expect(body.querySelector("strong")!.textContent).toBe("Bold");
    expect(body.querySelector("li")!.textContent).toBe("One");
    expect(body.querySelector("a")!.getAttribute("href")).toBe("https://ok.example/?a=1&b=2");
    expect(body.querySelector("a")!.className).toBe("text-primary underline");
    expect(body.querySelector(".mention")!.textContent).toBe("@Bo");
    expect(body.querySelector("img")!.getAttribute("src")).toBe(IMG);
  });
});
