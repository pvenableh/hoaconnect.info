/**
 * The staff side of a request (docs/plan-ux-rollout.md W7.2): Status and
 * Assigned to are rows that open sheets (the workflow's moves and Close; the
 * person sheet), the request's fields are grouped rows edited together in a
 * sheet, and the pinned composer replies or, with the switch, adds an
 * internal note. A resident keeps their own moves inline and sees none of it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { useSaveConflict } from "#core/app/composables/useSaveGuard";
import { INTERNAL_NOTES_KEY } from "../../core/app/composables/useComments";
import { defineComponent, h, inject, nextTick, onMounted, ref, useId } from "vue";
import { useSaveGuard } from "#core/app/composables/useSaveGuard";
// Presence and the stale-save check: presence is silent here (editing-surfaces.test.ts covers it).
const presence = { calls: [] as any[], others: ref<any[]>([]) };
vi.stubGlobal("useEditingPresence", (...a: any[]) => (presence.calls.push(a), { others: presence.others }));
vi.stubGlobal("useSaveGuard", useSaveGuard);

const toastCalls: { msg: string; opts: any }[] = [];
vi.mock("vue-sonner", () => ({
  toast: Object.assign((msg: string, opts: any) => toastCalls.push({ msg, opts }), { error: vi.fn(), success: vi.fn(), dismiss: vi.fn() }),
}));
const fetchMock = vi.fn(async (..._a: unknown[]): Promise<any> => ({ commentId: null, announce: false }));
vi.stubGlobal("$fetch", fetchMock);
vi.stubGlobal("useNotifyEvent", () => ({ announce: vi.fn() }));
const applyTransition = vi.fn(async () => {});
vi.stubGlobal("useRequests", () => ({
  applyTransition,
  updateRequest: vi.fn(async () => {}),
  currentState: (r: any) => r.metadata?.workflow_state ?? "open",
  createRequest: vi.fn(),
}));
vi.stubGlobal("useInquiries", () => ({ transition: vi.fn(), saveDetails: vi.fn(), spawnTask: vi.fn() }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("useModules", () => ({ isEnabled: () => false }));
vi.stubGlobal("useDirectusItems", () => ({ list: vi.fn(async () => []) }));
vi.stubGlobal("useCurrentDomainAccess", () => ({
  isAdminOfCurrentDomain: ref(true),
  isBoardMemberOfCurrentDomain: ref(false),
  isPropertyManagerOfCurrentDomain: ref(false),
  canWorkArea: () => true,
}));
vi.stubGlobal("useMemberNames", () => ({ nameOf: (p: any) => [p.first_name, p.last_name].filter(Boolean).join(" ") }));
vi.stubGlobal("useProjects", () => ({ promoteRequest: vi.fn() }));
vi.stubGlobal("navigateTo", vi.fn());
vi.stubGlobal("inject", inject);
vi.stubGlobal("useId", useId);
vi.stubGlobal("onMounted", onMounted);
const queueActions = await import("../../core/app/composables/useRequestQueueActions");
vi.stubGlobal("useRequestQueueActions", queueActions.useRequestQueueActions);
// The desk keys (W7.5): the rows the record registers, run as the window listener would.
let keyRows: { key: string; when?: () => boolean; run: (e?: any) => void }[] = [];
vi.stubGlobal("useShortcuts", (list: typeof keyRows) => (keyRows = list));
const shortcutsListOpen = ref(false);
vi.stubGlobal("useShortcutsSheet", () => ({ isOpen: shortcutsListOpen }));
const press = (key: string) => {
  const row = keyRows.find((r) => r.key === key && (r.when?.() ?? true));
  row?.run();
  return !!row;
};

const RequestDetail = (await import("../../app/components/requests/RequestDetail.vue")).default;
const CommentComposer = (await import("../../app/components/comments/CommentComposer.vue")).default;

const pass = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, [slots.default?.(), slots.footer?.()]) });
const AppGroupedRow = defineComponent({
  props: { title: String, meta: String, trailing: String, button: Boolean, icon: String, accent: Boolean },
  setup: (p, { attrs }) => () => h(p.button ? "button" : "div", { ...attrs, class: "row" }, [p.title, p.trailing ? ` ${p.trailing}` : "", p.meta ? ` (${p.meta})` : ""]),
});
const AppGroupedField = defineComponent({ props: ["label", "value"], setup: (p) => () => h("div", { class: "field" }, `${p.label}: ${p.value}`) });
const AppBottomSheet = defineComponent({
  props: ["open", "title", "description"],
  emits: ["update:open"],
  setup: (p, { slots }) => () => (p.open ? h("section", { class: "sheet", "data-title": p.title }, [slots.default?.(), slots.footer?.()]) : null),
});
const RequestsAssignSheet = defineComponent({ props: ["open", "title", "current", "orgId"], setup: (p) => () => (p.open ? h("div", { class: "assign-sheet", "data-title": p.title }) : null) });
const focusComposer = vi.fn();
const CommentsCommentThread = defineComponent({ props: ["reply"], setup: (p, { expose }) => (expose({ focusComposer }), () => h("div", { class: "thread", "data-reply": String(!!p.reply) })) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) });

const components = {
  AppGroupedRow,
  AppGroupedField,
  AppGroupedList: pass("div"),
  AppBottomSheet,
  RequestsAssignSheet,
  CommentsCommentThread,
  AppButton,
  AppEditingPresence: defineComponent({ props: ["others", "verb"], setup: (p) => () => h("div", { "data-verb": p.verb }, p.others.length ? "on" : "") }),
  AppStatusDot: defineComponent({ props: ["tone", "label"], setup: (p) => () => h("span", { class: "dot" }, p.label) }),
  AppPhotoSheet: pass("div"),
  Icon: pass("i"),
  NuxtLink: pass("a"),
  ClientOnly: pass("div"),
  Label: pass("label"),
  AppInput: pass("input"),
  AppTextarea: pass("textarea"),
  DateInput: pass("input"),
};

const request = (o: Record<string, any> = {}) => ({
  id: "r1",
  type: "maintenance",
  status: "open",
  title: "Leaky faucet",
  metadata: { workflow_state: "open", location: "3B", vendor: "Acme" },
  submitted_by: { id: "u-ann", first_name: "Ann", last_name: "Lee" },
  assigned_to: null,
  date_created: "2026-12-01T00:00:00Z",
  ...o,
});
const mountIt = (props: Record<string, any>) =>
  mount(RequestDetail, { props: { request: request(), organizationId: "org", ...props }, global: { components } });

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockClear();
  applyTransition.mockClear();
  focusComposer.mockClear();
  toastCalls.length = 0;
});
afterEach(() => vi.useRealTimers());

describe("RequestDetail, staff", () => {
  it("shows Status and Assigned to as rows, no inline moves, and the fields with internal ones marked", () => {
    const w = mountIt({ isBoard: true });
    expect(w.get("[data-testid=request-status-row]").text()).toBe("Status Open");
    expect(w.get("[data-testid=request-assign-row]").text()).toBe("Assigned to Not assigned");
    expect(w.findAll(".field").map((f) => f.text())).toContain("Vendor · internal: Acme");
    expect(w.text()).not.toContain("Edit details\nSave");
    expect(w.findAll("button").some((b) => b.text() === "Assign")).toBe(false);
    expect(w.get(".thread").attributes("data-reply")).toBe("true");
  });

  it("moves the status from its sheet, and Close waits out the Undo window", async () => {
    const w = mountIt({ isBoard: true });
    await w.get("[data-testid=request-status-row]").trigger("click");
    const sheet = w.get("[data-testid=request-status-sheet]");
    expect(sheet.findAll("button").map((b) => b.text())).toEqual(["Assign (Assigned)", "Close request (Closed)"]);
    await sheet.findAll("button")[0]!.trigger("click");
    expect(applyTransition).toHaveBeenCalledWith(expect.objectContaining({ id: "r1" }), "assigned", "Assign", { date_updated: null });
    await flushPromises();

    await w.get("[data-testid=request-status-row]").trigger("click");
    await w.get("[data-testid=request-close]").trigger("click");
    await nextTick();
    expect(w.get("[data-testid=request-status-row]").text()).toBe("Status Closed");
    expect(fetchMock).not.toHaveBeenCalled();
    toastCalls.at(-1)!.opts.action.onClick();
    await vi.advanceTimersByTimeAsync(7000);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(w.get("[data-testid=request-status-row]").text()).toBe("Status Assigned");
  });

  it("opens the person sheet and the details sheet, and its exposed verbs reach the composer", async () => {
    const w = mountIt({ isBoard: true, request: request({ assigned_to: { id: "u-max", first_name: "Max", last_name: "Manager" } }) });
    expect(w.get("[data-testid=request-assign-row]").text()).toBe("Assigned to Max Manager");
    await w.get("[data-testid=request-assign-row]").trigger("click");
    expect(w.get(".assign-sheet").attributes("data-title")).toBe("Assign Leaky faucet");
    await w.get("[data-testid=request-edit-details]").trigger("click");
    expect(w.find("[data-testid=request-details-form]").exists()).toBe(true);
    (w.vm as any).focusReply(true);
    expect(focusComposer).toHaveBeenCalledWith(true);
  });
});

describe("RequestDetail, the desk keys (W7.5)", () => {
  it("r goes to Reply, a opens Assign, c closes with Undo; none while a sheet is up", async () => {
    const w = mountIt({ isBoard: true });
    expect(keyRows.map((r) => r.key)).toEqual(["r", "a", "c"]);
    expect(press("r")).toBe(true);
    expect(focusComposer).toHaveBeenCalledWith(undefined);

    expect(press("a")).toBe(true);
    await nextTick();
    expect(w.get(".assign-sheet").attributes("data-title")).toBe("Assign Leaky faucet");
    expect(press("c")).toBe(false);
    expect(press("r")).toBe(false);
    (w.vm as any).$.setupState.assignOpen = false;
    shortcutsListOpen.value = true;
    expect(press("c")).toBe(false);
    shortcutsListOpen.value = false;
    await nextTick();

    expect(press("c")).toBe(true);
    await nextTick();
    expect(w.get("[data-testid=request-status-row]").text()).toBe("Status Closed");
    expect(press("c")).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(7000);
    expect(fetchMock).toHaveBeenCalledWith("/api/org/inquiries/r1/transition", expect.objectContaining({ body: { orgId: "org", close: true } }));
  });

  it("are not live for a resident", () => {
    mountIt({ isSubmitter: true });
    expect(keyRows.some((r) => r.when?.() ?? true)).toBe(false);
  });
});

describe("RequestDetail, a resident", () => {
  it("keeps their own moves inline and none of the staff rows", () => {
    const w = mountIt({ isSubmitter: true, request: request({ type: "question", metadata: { workflow_state: "answered" } }) });
    expect(w.find("[data-testid=request-status-row]").exists()).toBe(false);
    expect(w.findAll("button").map((b) => b.text())).toContain("Ask again");
    expect(w.findAll(".field").map((f) => f.text())).toContain("Assigned to: Not assigned yet");
    expect(w.get(".thread").attributes("data-reply")).toBe("false");
  });
});

describe("CommentComposer as staff Reply", () => {
  const createComment = vi.fn(async () => ({}));
  vi.stubGlobal("useComments", () => ({ createComment }));
  vi.stubGlobal("usePostingPause", () => ({ paused: ref(false), composerLine: ref("") }));
  vi.stubGlobal("useRuntimeConfig", () => ({ public: { directus: { url: "http://d" } } }));
  vi.stubGlobal("useDirectusAuth", () => ({ user: ref({ id: "u1" }) }));
  const AppSwitch = defineComponent({
    props: ["modelValue", "id"],
    emits: ["update:modelValue"],
    setup: (p, { emit }) => () => h("input", { type: "checkbox", id: p.id, checked: p.modelValue, onChange: () => emit("update:modelValue", !p.modelValue) }),
  });
  const ChannelsChannelEditor = defineComponent({ props: ["placeholder"], setup: (p, { expose }) => (expose({ focus: vi.fn(), clear: vi.fn() }), () => h("div", { class: "editor" }, p.placeholder)) });

  it("reads Reply, and Add note with the internal switch on, which the placeholder explains", async () => {
    const w = mount(CommentComposer, {
      props: { targetCollection: "hoa_requests", targetId: "r1", organizationId: "org", canPostInternal: true, reply: true },
      global: { components: { AppSwitch, ChannelsChannelEditor, AppButton, Icon: pass("i") } },
    });
    expect(w.get("[data-testid=comment-submit]").text()).toBe("Reply");
    await w.get("[data-testid=comment-internal] input").trigger("change");
    expect(w.get("[data-testid=comment-submit]").text()).toBe("Add note");
    expect(w.get(".editor").text()).toContain("Internal note");
    (w.vm as any).focus(false);
    await nextTick();
    expect(w.get("[data-testid=comment-submit]").text()).toBe("Reply");
  });

  // Staff are served internal notes by Directus: the thread's notes route is a
  // helper's alone, so a staff note must not go looking for it (it threw before).
  it.each([
    [false, "Directus"],
    [true, "the thread's notes route"],
  ])("routed %s: an internal note goes through %s", async (routed) => {
    createComment.mockClear();
    const post = vi.fn(async () => ({ id: "n1" }));
    const w = mount(CommentComposer, {
      props: { targetCollection: "hoa_requests", targetId: "r1", organizationId: "org", canPostInternal: true, reply: true },
      global: {
        components: { AppSwitch, ChannelsChannelEditor, AppButton, Icon: pass("i") },
        provide: { [INTERNAL_NOTES_KEY as symbol]: { post, refresh: vi.fn(), routed: () => routed } },
      },
    });
    await w.get("[data-testid=comment-internal] input").trigger("change");
    (w.vm as any).$.setupState.body = "<p>Quote is 180</p>";
    await nextTick();
    await w.get("[data-testid=comment-submit]").trigger("click");
    await flushPromises();
    if (routed) {
      expect(post).toHaveBeenCalledWith(expect.objectContaining({ body: "<p>Quote is 180</p>" }));
      expect(createComment).not.toHaveBeenCalled();
    } else {
      expect(createComment).toHaveBeenCalledWith(expect.objectContaining({ body: "<p>Quote is 180</p>", isInternal: true }));
      expect(post).not.toHaveBeenCalled();
    }
  });

  it.each([false, true])("posts the mentions left in the text, not one deleted before posting (routed: %s)", async (routed) => {
    createComment.mockClear();
    const post = vi.fn(async () => ({ id: "n1" }));
    const w = mount(CommentComposer, {
      props: { targetCollection: "hoa_requests", targetId: "r1", organizationId: "org", canPostInternal: true, reply: true },
      global: {
        components: { AppSwitch, ChannelsChannelEditor, AppButton, Icon: pass("i") },
        provide: { [INTERNAL_NOTES_KEY as symbol]: { post, refresh: vi.fn(), routed: () => routed } },
      },
    });
    if (routed) await w.get("[data-testid=comment-internal] input").trigger("change");
    const editor = w.getComponent(ChannelsChannelEditor);
    editor.vm.$emit("mention", { id: "u-gone" });
    editor.vm.$emit("mention", { id: "u-kept" });
    (w.vm as any).$.setupState.body = '<p><span data-type="mention" data-id="u-kept">@Kept</span> hello</p>';
    await nextTick();
    await w.get("[data-testid=comment-submit]").trigger("click");
    await flushPromises();
    expect(routed ? post : createComment).toHaveBeenCalledWith(expect.objectContaining({ mentionedUsers: ["u-kept"] }));
  });
});


describe("RequestDetail, others working the request (plan §3.1, §3.2)", () => {
  const live = (_w: ReturnType<typeof mountIt>) => presence.calls.at(-1)![2] as () => boolean;
  const dana = [{ id: "u2", name: "Dana Lee", avatar: null }];

  it("announces only while the reply box has text or a sheet is open, and never for a viewer", async () => {
    presence.calls.length = 0;
    const w = mountIt({ isBoard: true });
    const [collection, id, active, org] = presence.calls[0];
    expect([collection, id(), org()]).toEqual(["hoa_requests", "r1", "org"]);
    expect(active()).toBe(false);
    (w.vm as any).$.setupState.replying = true;
    expect(active()).toBe(true);
    (w.vm as any).$.setupState.replying = false;
    await w.get("[data-testid=request-status-row]").trigger("click");
    expect(active()).toBe(true);
    const viewer = mountIt({ isBoard: false });
    (viewer.vm as any).$.setupState.replying = true;
    expect(live(viewer)()).toBe(false);
  });

  it("says Dana is replying too while only the reply box is in use", async () => {
    presence.others.value = dana;
    const w = mountIt({ isBoard: true });
    (w.vm as any).$.setupState.replying = true;
    await nextTick();
    expect(w.get("[data-testid=request-editing-presence]").attributes("data-verb")).toBe("replying");
    presence.others.value = [];
  });

  it("a stale status move opens the shared dialog, and Save mine anyway sends it again without the stamp", async () => {
    const conflict = Object.assign(new Error("changed"), { statusCode: 409, data: { data: { code: "changed", by: "Dana Lee", at: "2026-12-18T10:30:00Z" } } });
    applyTransition.mockRejectedValueOnce(conflict);
    const w = mountIt({ isBoard: true, request: request({ date_updated: "2026-12-18T10:00:00Z" }) });
    await w.get("[data-testid=request-status-row]").trigger("click");
    const moved = w.get("[data-testid=request-status-sheet]").findAll("button")[0]!.trigger("click");
    await nextTick();
    await vi.advanceTimersByTimeAsync(0);
    expect(applyTransition.mock.calls[0]![3]).toEqual({ date_updated: "2026-12-18T10:00:00Z" });
    expect(useSaveConflict().pending.value).toMatchObject({ by: "Dana Lee" });
    useSaveConflict().choose("mine");
    await moved;
    await vi.advanceTimersByTimeAsync(0);
    expect(applyTransition).toHaveBeenCalledTimes(2);
    expect(applyTransition.mock.calls[1]![3]).toBeUndefined();
  });

  it("a stale assignment sends the stamp to the route and opens the dialog", async () => {
    const conflict = Object.assign(new Error("changed"), { statusCode: 409, data: { data: { code: "changed", by: "Dana Lee", at: null } } });
    fetchMock.mockRejectedValueOnce(conflict);
    const w = mountIt({ isBoard: true, request: request({ date_updated: "2026-12-18T10:00:00Z" }) });
    const done = (w.vm as any).$.setupState.onAssign({ id: "u1", name: "Sam" });
    await vi.advanceTimersByTimeAsync(0);
    const [url, opts] = fetchMock.mock.calls[0] as any[];
    expect(url).toBe("/api/org/inquiries/r1/assign");
    expect(opts.body).toMatchObject({ userId: "u1", expect: { date_updated: "2026-12-18T10:00:00Z" } });
    expect(useSaveConflict().pending.value).toMatchObject({ by: "Dana Lee" });
    useSaveConflict().choose("theirs");
    await done;
    expect(w.emitted("updated")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
