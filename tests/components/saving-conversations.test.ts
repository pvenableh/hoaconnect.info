/**
 * Channels, comments and requests while they save (docs/spec-saving-state.md).
 * Enter pressed twice posted a message twice. A report that failed closed its
 * dialog as if it had been sent, and a failed comment, request or status change
 * said nothing. On manage/inquiries a failed details save closed the sheet with
 * "Details saved", and the reread after any change took the request off the
 * screen, with a half-written reply in it.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { computed, defineComponent, h, inject, onBeforeUnmount, onMounted, provide, ref, useId } from "vue";
import { gate, openScreen, pass } from "../helpers/saving-page";
import { useSaveGuard } from "#core/app/composables/useSaveGuard";
// Presence and the stale-save check: presence is silent here (editing-surfaces.test.ts covers it).
vi.stubGlobal("useEditingPresence", () => ({ others: ref([]) }));
vi.stubGlobal("useSaveGuard", useSaveGuard);

const { toast } = vi.hoisted(() => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), dismiss: vi.fn() }) }));
vi.mock("vue-sonner", () => ({ toast }));

const creates: Record<string, ReturnType<typeof vi.fn>> = {};
const createIn = (c: string) => (creates[c] ??= vi.fn(async (): Promise<any> => ({ id: "new" })));
const updateIn = vi.fn(async (): Promise<any> => ({}));
const fetchMock = vi.fn(async (..._a: any[]): Promise<any> => ({}));
vi.stubGlobal("$fetch", fetchMock);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("inject", inject);
vi.stubGlobal("provide", provide);
vi.stubGlobal("useId", useId);
vi.stubGlobal("useRuntimeConfig", () => ({ public: {} }));
vi.stubGlobal("useDirectusAuth", () => ({ user: ref({ id: "me" }) }));
vi.stubGlobal("useDirectusItems", (c: string) => ({
  create: createIn(c),
  remove: vi.fn(),
  update: updateIn,
  get: vi.fn(async () => null),
  list: vi.fn(async () => []),
  aggregate: vi.fn(async () => []),
}));
const upload = vi.fn();
vi.stubGlobal("useDirectusFiles", () => ({ getUrl: () => "", getAuthUrl: () => "", upload }));
vi.stubGlobal("useOrgStorage", () => ({ upload }));
vi.stubGlobal("useMemberNames", () => ({ nameOf: (p: any) => p?.first_name ?? "Someone" }));
vi.stubGlobal("usePostingPause", () => ({ paused: ref(false), composerLine: ref("") }));
vi.stubGlobal("useNotifyEvent", () => ({ announce: vi.fn() }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("useDirectMessages", () => ({ peerFor: () => null, refreshPeers: vi.fn() }));
vi.stubGlobal("useChannelSearch", () => ({ searchInChannel: vi.fn(async () => []) }));
vi.stubGlobal("useChannelPresence", () => ({ here: ref([]) }));
vi.stubGlobal("useChannelUnread", () => ({ refresh: vi.fn(), watchLive: vi.fn(), markRead: vi.fn(), setMuted: vi.fn(), lastReadAtFor: () => null, countFor: () => 0, isMuted: () => false }));
vi.stubGlobal("useChannelQuickActions", () => ({ countFor: () => 0, isMuted: () => false, isPinned: () => false, actionsFor: () => ({}) }));
vi.stubGlobal("useWidthClass", () => ({ isCompact: ref(false) }));
vi.stubGlobal("useModules", () => ({ isEnabled: () => false }));
vi.stubGlobal("useCurrentDomainAccess", () => ({
  isAdminOfCurrentDomain: ref(true),
  isBoardMemberOfCurrentDomain: ref(false),
  isPropertyManagerOfCurrentDomain: ref(false),
  canWorkArea: () => true,
}));
vi.stubGlobal("useProjects", () => ({ promoteRequest: vi.fn() }));
vi.stubGlobal("navigateTo", vi.fn());
vi.stubGlobal("useShortcuts", vi.fn());
vi.stubGlobal("useShortcutsSheet", () => ({ isOpen: ref(false) }));
vi.stubGlobal("useAppSlideOver", () => ({ open: vi.fn() }));
vi.stubGlobal("useMediaQuery", () => ref(false));

// What the dialog does with `save`: a refusal stays in it, with the typed text.
let typed = "";
let refused = "";
const prompt = vi.fn(async (o: any) => {
  try {
    await o.save?.(typed);
    return typed;
  } catch (e: any) {
    refused = e.message;
    return null;
  }
});
vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn(async () => true), prompt }));

let live: Record<string, any> = {};
vi.stubGlobal("useRealtimeSubscription", (c: string) => live[c] ?? { data: ref([]), isLoading: ref(false), isConnected: ref(true), error: ref(null), refresh: vi.fn() });

const comments = { createComment: vi.fn(), editComment: vi.fn(), deleteComment: vi.fn(), hideComment: vi.fn(), unhideComment: vi.fn(), reportComment: vi.fn(), isAuthor: () => false };
vi.stubGlobal("useComments", () => comments);
const requestsApi = { applyTransition: vi.fn(), updateRequest: vi.fn(), createRequest: vi.fn(), getOne: vi.fn(), currentState: (r: any) => r.metadata?.workflow_state ?? "open" };
vi.stubGlobal("useRequests", () => requestsApi);
const inquiries = { transition: vi.fn(), saveDetails: vi.fn(), spawnTask: vi.fn(), getOne: vi.fn() };
vi.stubGlobal("useInquiries", () => inquiries);
vi.stubGlobal("useRequestAssignees", () => ({ people: ref([]), load: vi.fn() }));
const queue = { assign: vi.fn(), closeMany: vi.fn(), close: vi.fn(), settle: vi.fn(), held: ref(new Set<string>()), view: (r: any[]) => r };
vi.stubGlobal("useRequestQueueActions", () => queue);

const load = async (p: string) => (await import(/* @vite-ignore */ `../../app/${p}.vue`)).default;
const refusal = (message: string) => ({ data: { message, statusMessage: message }, message });

beforeEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
  refused = "";
  live = {};
  fetchMock.mockImplementation(async () => ({}));
});

describe("channels", () => {
  it("sends one message for two presses of Enter, and keeps the words when it fails", async () => {
    live.hoa_channels = { data: ref([{ id: "c1", slug: "general", name: "general" }]), isLoading: ref(false), isConnected: ref(true), error: ref(null), refresh: vi.fn() };
    const reading = ref(true);
    live.hoa_channel_messages = { data: ref([]), isLoading: reading, isConnected: ref(true), error: ref(null), refresh: vi.fn() };
    const { state } = await openScreen(await load("components/channels/ChannelThread"), { organizationId: "o1", channelSlug: "general" });
    reading.value = false;
    await flushPromises();
    const create = createIn("hoa_channel_messages");
    const g = gate({ id: "m1" });
    create.mockImplementationOnce(() => g.wait);
    state.newMessage = "<p>Gate is stuck</p>";
    const [a, b] = [state.sendMessage(), state.sendMessage()];
    await flushPromises();
    expect(create).toHaveBeenCalledTimes(1);
    g.fail(new Error("offline"));
    await Promise.all([a, b]);
    expect(state.newMessage).toBe("<p>Gate is stuck</p>");
  });

  const message = { id: "m1", content: "<p>Hi</p>", user_created: { id: "other" }, channel: "c1", date_created: "2026-12-01T00:00:00Z" };

  it("sends one reply for two presses, and keeps a report's reason when it is refused", async () => {
    const { state } = await openScreen(await load("components/channels/ChannelMessage"), { message, channelId: "c1", organizationId: "o1" });
    const create = createIn("hoa_channel_messages");
    const g = gate({ id: "m2" });
    create.mockImplementationOnce(() => g.wait);
    state.replyContent = "<p>Same here</p>";
    const sends = [state.sendReply(), state.sendReply()];
    await flushPromises();
    expect(create).toHaveBeenCalledTimes(1);
    g.go();
    await Promise.all(sends);

    fetchMock.mockRejectedValueOnce(refusal("Try later"));
    typed = "Rude";
    await state.report();
    expect(refused).toBe("Try later");
  });

  it("says so when a file can't be uploaded into a message", async () => {
    const { state } = await openScreen(await load("components/channels/ChannelEditor"), { modelValue: "", organizationId: "o1", allowFileAttachments: true });
    upload.mockRejectedValueOnce(new Error("offline"));
    await state.handleFiles([new File(["x"], "bylaws.pdf", { type: "application/pdf" })]);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith("The file couldn't be uploaded. Try again.");
  });

  it("keeps the channel list on screen through a reread", async () => {
    const isLoading = ref(true);
    live.hoa_channels = { data: ref([{ id: "c1", slug: "general", name: "general" }]), isLoading, error: ref(null), refresh: vi.fn() };
    const { w } = await openScreen(await load("components/channels/ChannelsList"), { organizationId: "o1", bare: true });
    isLoading.value = false;
    await flushPromises();
    expect(w.text()).toContain("general");
    isLoading.value = true;
    await flushPromises();
    expect(w.text()).toContain("general");
  });
});

describe("comments", () => {
  it("keeps the report dialog, and what was typed, when the report fails", async () => {
    const ReportDialog = await load("components/comments/ReportDialog");
    const comment = { id: "k1", body: "<p>Spam</p>", user_created: { id: "other" }, date_created: "2026-12-01T00:00:00Z", replies: [], reactions: [] };
    const { w, state } = await openScreen(
      await load("components/comments/CommentItem"),
      { comment, targetCollection: "hoa_requests", targetId: "r1", organizationId: "o1" },
      { CommentsReportDialog: ReportDialog, Teleport: pass() },
    );
    comments.reportComment.mockRejectedValue(refusal("Reports are closed"));
    state.showReportDialog = true;
    await flushPromises();
    const dialog = w.findComponent(ReportDialog);
    (dialog.vm as any).$.setupState.submit();
    await flushPromises();
    expect(comments.reportComment).toHaveBeenCalledTimes(1);
    expect(w.findComponent(ReportDialog).exists()).toBe(true);
    expect(toast.error).toHaveBeenCalledWith("Reports are closed");
  });

  it("says so when a comment can't be posted", async () => {
    const { state } = await openScreen(await load("components/comments/CommentComposer"), { targetCollection: "hoa_requests", targetId: "r1", organizationId: "o1" });
    comments.createComment.mockRejectedValue(refusal("Posting is paused"));
    state.body = "<p>Hello</p>";
    await state.submit();
    expect(toast.error).toHaveBeenCalledWith("Posting is paused");
    expect(state.body).toBe("<p>Hello</p>");
  });
});

const request = (o: Record<string, any> = {}) => ({
  id: "r1",
  type: "maintenance",
  status: "open",
  title: "Leaky faucet",
  metadata: { workflow_state: "open", location: "3B" },
  submitted_by: { id: "u1", first_name: "Ann" },
  assigned_to: null,
  ...o,
});

describe("requests", () => {
  const Grouped = { AppGroupedList: pass("ul") };

  it("keeps Edit details open when the save fails on manage/inquiries", async () => {
    const { w, state } = await openScreen(await load("components/requests/RequestDetail"), { request: request(), organizationId: "o1", isBoard: true, via: "area" }, Grouped);
    inquiries.saveDetails.mockRejectedValue(refusal("Not yours to change"));
    state.detailsOpen = true;
    await flushPromises();
    state.metaEdit.location = "4C";
    await state.saveDetailsSheet();
    await flushPromises();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("Not yours to change");
    expect(w.find("[data-testid=request-details-form]").exists()).toBe(true);
    expect(state.metaEdit.location).toBe("4C");
  });

  it("says so when an admin's status change fails, and the dot stays where it was", async () => {
    const { state } = await openScreen(await load("components/requests/RequestDetail"), { request: request(), organizationId: "o1", isBoard: true }, Grouped);
    requestsApi.applyTransition.mockRejectedValue(refusal("Couldn't reach the server"));
    const before = state.shownState;
    await Promise.resolve(state.pickStatus("assigned")).catch(() => {});
    expect(toast.error).toHaveBeenCalledWith("Couldn't reach the server");
    expect(state.shownState).toBe(before);
  });

  it("says so when a request can't be sent", async () => {
    const { state } = await openScreen(await load("components/requests/RequestForm"), { organizationId: "o1" });
    requestsApi.createRequest.mockRejectedValue(refusal("Try again soon"));
    state.form.title = "Leak";
    await state.submit();
    expect(toast.error).toHaveBeenCalledWith("Try again soon");
    expect(state.form.title).toBe("Leak");
  });

  it("keeps the selection when an assign or a close failed", async () => {
    const { state } = await openScreen(await load("components/requests/RequestQueue"), {
      requests: [request(), request({ id: "r2" })],
      basePath: "/demo/admin/requests",
      orgId: "o1",
    });
    state.selectedIds = new Set(["r1", "r2"]);
    await flushPromises();
    queue.assign.mockResolvedValue(1);
    state.askAssign(state.selectedRows, true);
    await state.onPick({ id: "p1", name: "Max", role: "Manager" });
    expect([...state.selectedIds]).toEqual(["r1", "r2"]);
    queue.closeMany.mockResolvedValue(0);
    await state.bulkActions[1].run();
    expect([...state.selectedIds]).toEqual(["r1", "r2"]);
  });

  it("shows a moved card in its new column while it saves, and puts it back on failure", async () => {
    const { state } = await openScreen(await load("components/requests/RequestBoard"), { requests: [request()], basePath: "/x", orgId: "o1" });
    const g = gate(undefined);
    requestsApi.applyTransition.mockImplementation(() => g.wait);
    const target = (await import("../../core/shared/requests/board")).moveTargets(request() as any)[0]!.key;
    const moving = state.move(request(), target);
    await flushPromises();
    expect(state.columns[target].map((r: any) => r.id)).toEqual(["r1"]);
    g.fail(new Error("no"));
    await moving;
    expect(state.columns.open.map((r: any) => r.id)).toEqual(["r1"]);
  });
});

describe("a request's page keeps it on screen through the reread after a save", () => {
  const status = ref("success");
  const row = { id: "r1", title: "Leak", type: "maintenance" };
  const data = ref<any>(null);
  const RequestsRequestDetail = defineComponent({ props: ["request"], setup: (p) => () => h("article", { class: "detail" }, p.request.title) });

  it.each([
    ["pages/[slug]/admin/requests/[id]", false],
    ["pages/[slug]/requests/[id]", false],
    ["pages/[slug]/manage/inquiries/[id]", true],
    ["components/panels/RequestPanel", false],
  ])("%s", async (path, wrapped) => {
    vi.stubGlobal("definePageMeta", vi.fn());
    vi.stubGlobal("useRoute", () => ({ params: { id: "r1" } }));
    vi.stubGlobal("useMarkItemRead", vi.fn());
    vi.stubGlobal("useAiContext", () => ({ setContext: vi.fn(), clearContext: vi.fn() }));
    vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("o1"), isAdmin: ref(true), isBoardMember: ref(false) }));
    data.value = wrapped ? { request: row } : row;
    status.value = "success";
    vi.stubGlobal("useAsyncData", async () => ({ data, status, pending: computed(() => status.value === "pending"), refresh: vi.fn() }));
    const { w } = await openScreen(await load(path), { id: "r1" }, { RequestsRequestDetail, PageContainer: pass(), AppSlideOverShell: pass() });
    expect(w.find(".detail").exists()).toBe(true);
    status.value = "pending";
    await flushPromises();
    expect(w.find(".detail").exists()).toBe(true);
  });
});
