/**
 * EmailComposePage on a phone (docs/plan-ux-rollout.md W9.2): a new or plain
 * email opens the NoticeComposer; a designed (block or MJML) email shows its
 * recipients, Preview, Send and Schedule (each confirm names the count),
 * Unschedule when scheduled, and "Edit this on a computer"; the desk keeps
 * its composer. `mode=notice` (the desk's Quick notice) opens the notice at
 * any width. `template` starts a new email from a template.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref, resolveComponent, shallowRef, Suspense } from "vue";
import AppDeskOnly from "../../app/components/App/DeskOnly.vue";
import SendCheckSheet from "../../app/components/Communications/SendCheckSheet.vue";
import Checkbox from "../../app/components/ui/checkbox/Checkbox.vue";
import SendUnclear from "../../app/components/Communications/SendUnclear.vue";
import { useDeskLink } from "../../core/app/composables/useDeskLink";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
const { toast } = await import("vue-sonner");

const phone = ref(true);
const orgLoading = ref(false);
const ELM = { organization: { id: "org1", name: "Elm Court" } };
const currentOrg = ref<typeof ELM | null>(ELM);
let draft: Record<string, unknown> | null = null;
const confirmMock = vi.fn(async (_o: { title: string }) => false);
const saveDraft = vi.fn(async () => ({ success: true, email: { id: "e1", status: "draft", subject: "s" } }));
const sendEmail = vi.fn();
const deleteEmail = vi.fn(async (_id: string) => ({ success: true, message: "ok" }));
const navigateToOrg = vi.fn();
const CHECKED = {
  people: [
    { id: "m1", name: "Owen", email: "o@x.test", held: null },
    { id: "m2", name: "Tess", email: "t@x.test", held: null },
  ],
  alreadySent: false,
  refusal: null,
  blanks: [] as Array<{ tag: string; missing: string[] }>,
  foreign: [] as string[],
};
let sendCheck: typeof CHECKED | Error = CHECKED;
const fetchMock = vi.fn(async (url: string, _o?: any): Promise<any> => {
  if (url === "/api/org/communications/send-check") {
    if (sendCheck instanceof Error) throw sendCheck;
    return sendCheck;
  }
  if (url === "/api/org/communications/recipients") return { members, ccBccThreshold: 5 };
  if (url === "/api/org/communications/templates")
    return {
      templates: [
        { id: "t1", name: "Water", subject: "Water off", content: "<p>Tuesday</p>", content_mode: "visual", email_type: "notice" },
      ],
    };
  return {};
});
const members = [
  { id: "m1", first_name: "Owen", email: "o@x.test", units: [{ member_type: "owner", is_primary_unit: true }] },
  { id: "m2", first_name: "Tess", email: "t@x.test", units: [{ member_type: "tenant", is_primary_unit: true }] },
];

vi.stubGlobal("$fetch", fetchMock);
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("useDeskLink", useDeskLink);
vi.stubGlobal("useConfirm", () => ({ confirm: confirmMock }));
vi.stubGlobal("useOrgNavigation", () => ({ navigateToOrg, buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("useCommsBase", () => ({ path: (p = "") => `/admin/communications${p}`, managed: ref(false) }));
vi.stubGlobal("useEmailSystem", () => ({
  saveDraft,
  sendEmail,
  deleteEmail,
  isSending: ref(false),
  isLoading: ref(false),
  defaultGreeting: "Hello",
  defaultSalutations: {},
  getEmail: vi.fn(async () => ({ email: draft })),
  previewEmail: vi.fn(),
}));
vi.stubGlobal("useEmailTemplates", () => ({}));
const leaveGuards: Array<() => Promise<boolean>> = [];
vi.stubGlobal("onBeforeRouteLeave", (fn: () => Promise<boolean>) => leaveGuards.push(fn));
vi.stubGlobal("shallowRef", shallowRef);
vi.stubGlobal("useEditingPresence", () => ({ others: ref([]) }));
vi.stubGlobal("useSaveGuard", (await import("#core/app/composables/useSaveGuard")).useSaveGuard);
vi.stubGlobal("useOrgStorage", () => ({}));
vi.stubGlobal("useSendProgress", () => ({
  done: ref(false),
  progress: ref(null),
  resumeError: ref(null),
  resuming: ref(false),
  resume: vi.fn(),
  watchSend: vi.fn(),
  stop: vi.fn(),
}));
vi.stubGlobal("useSendingEmails", () => ({ refresh: vi.fn() }));
vi.stubGlobal("useUserSession", () => ({ user: ref({ email: "me@x.test" }) }));
vi.stubGlobal("useSeoMeta", () => {});
vi.stubGlobal("useSelectedOrg", async () => ({
  currentOrg,
  selectedOrgId: ref("org1"),
  isLoading: orgLoading,
}));
vi.stubGlobal("useAsyncData", async (_key: string, fn: () => Promise<unknown>) => {
  const data = ref<unknown>(await fn());
  return { data, status: ref("success"), refresh: vi.fn() };
});

const { default: EmailComposePage } = await import("../../app/components/pages/EmailComposePage.vue");

const NoticeComposer = defineComponent({
  props: ["orgId", "members", "email", "emailId", "audience"],
  setup: (p) => () =>
    h("div", {
      "data-testid": "notice-stub",
      "data-members": (p.members ?? []).length,
      "data-subject": (p.email as any)?.subject ?? "",
      "data-audience": p.audience ?? "",
    }),
});
const AppButton = defineComponent({
  inheritAttrs: false,
  setup:
    (_, { slots, attrs }) =>
    () =>
      h("button", { type: "button", ...attrs }, slots.default?.()),
});
const AppGroupedRow = defineComponent({
  props: ["title", "meta"],
  setup: (p) => () => h("div", { class: "row" }, `${p.title} ${p.meta ?? ""}`),
});
const AppBottomSheet = defineComponent({
  props: ["open", "title"],
  setup:
    (p, { slots }) =>
    () =>
      p.open ? h("section", { class: "sheet", "data-title": p.title }, [slots.default?.(), slots.footer?.()]) : null,
});
const field = defineComponent({
  inheritAttrs: false,
  props: ["modelValue"],
  emits: ["update:modelValue"],
  setup:
    (p, { attrs, emit }) =>
    () =>
      h("input", { ...attrs, value: p.modelValue, onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
});

async function mountPage(props: Record<string, unknown> = {}, components: Record<string, any> = {}) {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(EmailComposePage, props) }) }), {
    attachTo: document.body,
    global: {
      components,
      stubs: {
        AppDeskOnly,
        Suspense: false,
        CommunicationsNoticeComposer: NoticeComposer,
        CommunicationsSendCheckSheet: SendCheckSheet,
        CommunicationsSendUnclear: SendUnclear,
        AppInput: field,
        AppButton,
        AppGroupedRow,
        AppBottomSheet,
        DateTimeInput: field,
        AppPageHeader: defineComponent({ props: ["title"], setup: (p) => () => h("header", { class: "page-header" }, p.title) }),
      },
      renderStubDefaultSlot: false,
    },
    shallow: false,
  });
  await flushPromises();
  return w;
}

beforeEach(() => {
  phone.value = true;
  orgLoading.value = false;
  currentOrg.value = ELM;
  draft = null;
  sendCheck = CHECKED;
  confirmMock.mockReset().mockResolvedValue(false);
  saveDraft.mockClear();
  sendEmail.mockClear();
  deleteEmail.mockReset().mockResolvedValue({ success: true, message: "ok" });
  navigateToOrg.mockClear();
});

type Page = Awaited<ReturnType<typeof mountPage>>;
/** Press Send, tick every warning in the check sheet, and send. */
async function sendThrough(w: Page, button = "desk-send") {
  await w.find(`[data-testid=${button}]`).trigger("click");
  await flushPromises();
  for (const box of w.findAll("[data-testid=send-checklist] input[type=checkbox]")) await box.trigger("change");
  const send = w.find("[data-testid=send-check-send]");
  if (send.exists()) await send.trigger("click");
  await flushPromises();
}

describe("EmailComposePage on a phone", () => {
  it("opens the NoticeComposer for a new email, with the members read once and the audience preset", async () => {
    const w = await mountPage({ audience: "owners" });
    const notice = w.find("[data-testid=notice-stub]");
    expect(notice.exists()).toBe(true);
    expect(notice.attributes("data-members")).toBe("2");
    expect(notice.attributes("data-audience")).toBe("owners");
    expect(w.find(".page-header").text()).toBe("New notice");
    expect(fetchMock.mock.calls.filter(([u]) => u === "/api/org/communications/recipients")).toHaveLength(1);
  });

  it("opens a plain draft in the NoticeComposer", async () => {
    draft = { id: "d1", subject: "Pool closed", content: "<p>x</p>", content_mode: "visual", status: "draft" };
    const w = await mountPage({ emailId: "d1" });
    expect(w.find("[data-testid=notice-stub]").attributes("data-subject")).toBe("Pool closed");
    expect(w.find(".page-header").text()).toBe("Edit notice");
  });

  it("shows a designed email's recipients and sends only after a confirm that names the count", async () => {
    draft = { id: "d2", subject: "Spring newsletter", content: "<mjml/>", content_mode: "mjml", status: "draft", recipient_filter: "all" };
    const w = await mountPage({ emailId: "d2" });
    expect(w.find("[data-testid=notice-stub]").exists()).toBe(false);
    expect(w.find("[data-testid=designed-email-phone]").exists()).toBe(true);
    expect(w.find("[data-testid=designed-recipients]").text()).toContain("All Members · 2 members");
    expect(w.find("[data-testid=designed-desk-only]").text()).toContain("Edit this on a computer");
    await w.find("[data-testid=designed-send]").trigger("click");
    await flushPromises();
    expect(w.find(".sheet").attributes("data-title")).toBe("Send to 2 members?");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("refuses a past schedule for a designed email in its sheet", async () => {
    draft = { id: "d2", subject: "Spring newsletter", content: "<mjml/>", content_mode: "mjml", status: "draft", recipient_filter: "all" };
    const w = await mountPage({ emailId: "d2" });
    await w.find("[data-testid=designed-schedule]").trigger("click");
    await w.find("#designed-when").setValue("2020-01-01T09:00");
    await w.find("[data-testid=designed-schedule-confirm]").trigger("click");
    await flushPromises();
    expect(w.find(".sheet [role=alert]").text()).toBe("Pick a time in the future");
    expect(confirmMock).not.toHaveBeenCalled();
    expect(saveDraft).not.toHaveBeenCalled();
  });

  it("unschedules a scheduled designed email back to drafts after a confirm", async () => {
    draft = {
      id: "d3",
      subject: "Dues",
      content: "<mjml/>",
      content_mode: "mjml",
      status: "scheduled",
      scheduled_at: "2027-01-02T09:00:00Z",
      recipient_filter: "owners",
    };
    confirmMock.mockResolvedValue(true);
    const w = await mountPage({ emailId: "d3" });
    await w.find("[data-testid=designed-unschedule]").trigger("click");
    await flushPromises();
    expect(confirmMock.mock.calls[0]![0].title).toBe("Unschedule this email?");
    expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ emailId: "d3", status: "draft" }));
  });

  it("keeps the desk composer above 768 px, and Quick notice opens the notice there", async () => {
    phone.value = false;
    const desk = await mountPage();
    expect(desk.find("[data-testid=notice-stub]").exists()).toBe(false);
    expect(desk.find("[data-testid=designed-email-phone]").exists()).toBe(false);
    const quick = await mountPage({ mode: "notice" });
    expect(quick.find("[data-testid=notice-stub]").exists()).toBe(true);
  });

  it("asks the same send confirm at the desk before anything goes out", async () => {
    phone.value = false;
    draft = { id: "d2", subject: "Spring newsletter", content: "<mjml/>", content_mode: "mjml", status: "draft", recipient_filter: "all" };
    const w = await mountPage({ emailId: "d2" });
    const send = w.find("[data-testid=desk-send]");
    expect(send.exists()).toBe(true);
    await send.trigger("click");
    await flushPromises();
    expect(w.find(".sheet").attributes("data-title")).toBe("Send to 2 members?");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("starts a new notice from ?template=", async () => {
    const w = await mountPage({ template: "t1" });
    expect(w.find("[data-testid=notice-stub]").attributes("data-subject")).toBe("Water off");
  });
});

describe("EmailComposePage's chosen members", () => {
  it("ticks the people a reopened draft was saved with, and follows a click", async () => {
    phone.value = false;
    draft = {
      id: "d5",
      subject: "Pool",
      content: "<p>x</p>",
      content_mode: "visual",
      status: "draft",
      recipient_filter: "custom",
      recipient_ids: ["m2"],
    };
    const w = await mountPage({ emailId: "d5" }, { Checkbox });
    const ticks = () => w.findAll("[role=checkbox]").map((c) => c.attributes("aria-checked"));
    expect(ticks()).toEqual(["false", "true"]);
    await w.findAll("[role=checkbox]")[0]!.trigger("click");
    expect(ticks()).toEqual(["true", "true"]);
    await w.findAll("[role=checkbox]")[1]!.trigger("click");
    expect(ticks()).toEqual(["true", "false"]);
  });
});

/** A session refresh (every return to the tab) rereads the memberships, so `isLoading` turns on again. */
describe("EmailComposePage through a session refresh", () => {
  const refreshSession = async () => {
    orgLoading.value = true;
    await flushPromises();
    orgLoading.value = false;
    await flushPromises();
  };

  const openBuilder = async () => {
    phone.value = false;
    const canvas = {
      version: 1,
      backgroundColor: "#ffffff",
      blocks: [{ block: { id: "b1", name: "Hero", category: "hero", mjml_source: "<mj-text>x</mj-text>" }, variables: {} }],
    };
    draft = { id: "d4", subject: "Pool", content: "<mjml/>", content_mode: "mjml", builder_canvas: canvas, status: "draft" };
    return mountPage({ emailId: "d4" });
  };

  it("keeps the same builder, with its undo history, at the desk", async () => {
    const w = await openBuilder();
    const builder = w.find("emailbuilderroot").element;
    expect(builder).toBeTruthy();
    await refreshSession();
    expect(w.find("emailbuilderroot").element).toBe(builder);
  });

  it("keeps it when the session can't be read, as when a laptop wakes before its network", async () => {
    const w = await openBuilder();
    const builder = w.find("emailbuilderroot").element;
    currentOrg.value = null;
    await flushPromises();
    expect(w.find("emailbuilderroot").exists()).toBe(true);
    expect(w.find("emailbuilderroot").element).toBe(builder);
  });

  it("keeps the same notice on a phone", async () => {
    const w = await mountPage();
    const notice = w.find("[data-testid=notice-stub]").element;
    await refreshSession();
    expect(w.find("[data-testid=notice-stub]").element).toBe(notice);
  });

  it("still waits for the community the first time", async () => {
    orgLoading.value = true;
    const w = await mountPage();
    expect(w.find("[data-testid=notice-stub]").exists()).toBe(false);
    orgLoading.value = false;
    await flushPromises();
    expect(w.find("[data-testid=notice-stub]").exists()).toBe(true);
  });
});

/**
 * One draft behind every button (docs/spec-saving-state.md). Send and the test
 * send each store a new email as a draft first; Save draft, Send and Schedule
 * then ignored that id and stored another, so a failed send tried again, or a
 * test followed by the real send, left two copies. Nothing is sent here: both
 * send calls are fakes.
 */
describe("EmailComposePage keeps one draft", () => {
  const sendTestEmail = vi.fn(async () => ({ results: [], message: "ok", details: { totalFailed: 0 } }));
  async function desk() {
    phone.value = false;
    confirmMock.mockResolvedValue(true);
    vi.stubGlobal("useEmailSystem", () => ({
      saveDraft,
      sendEmail,
      sendTestEmail,
      deleteEmail,
      isSending: ref(false),
      isLoading: ref(false),
      defaultGreeting: "Hello",
      defaultSalutations: {},
      getEmail: vi.fn(async () => ({ email: draft })),
      previewEmail: vi.fn(),
    }));
    const w = await mountPage();
    const state = (w.findComponent(EmailComposePage).vm as any).$.setupState;
    Object.assign(state.form, { subject: "Pool closed", content: "<p>Until Friday</p>" });
    await flushPromises();
    return { w, state };
  }
  const stored = () => saveDraft.mock.calls.map((c) => (c as any[])[0].emailId);

  it("a send that failed is tried again on the same email", async () => {
    sendEmail
      .mockRejectedValueOnce(Object.assign(new Error("refused"), { statusCode: 400 }))
      .mockResolvedValueOnce({ emailId: "e1", stats: { total: 2, delivered: 2, failed: 0 } });
    const { w } = await desk();
    await sendThrough(w);
    await sendThrough(w);
    expect(stored()).toEqual([undefined]);
    expect(sendEmail.mock.calls.map((c) => c[0].emailId)).toEqual(["e1", "e1"]);
  });

  it("a second press cannot send twice: while it runs, after it worked, or when the answer was lost", async () => {
    let answer!: (v: unknown) => void;
    sendEmail.mockReset().mockImplementation(() => new Promise((r) => (answer = r)));
    const first = await desk();
    await first.w.find("[data-testid=desk-send]").trigger("click");
    await flushPromises();
    await first.w.find("[data-testid=send-checklist] input").trigger("change");
    const go = first.w.find("[data-testid=send-check-send]");
    // Two presses in one tick, then the page's own button, all while the first is out.
    void go.trigger("click");
    void go.trigger("click");
    await flushPromises();
    await sendThrough(first.w);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    answer({ emailId: "e1", stats: { total: 2, delivered: 2, failed: 0 } });
    await flushPromises();
    await sendThrough(first.w);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    first.w.unmount();

    sendEmail.mockReset().mockRejectedValue(new Error("Failed to fetch"));
    const { w, state } = await desk();
    await sendThrough(w);
    expect(w.find("[data-testid=send-unclear]").text()).toContain("this may have gone out");
    expect(w.find("[data-testid=desk-send]").attributes("disabled")).toBeDefined();
    await sendThrough(w);
    // Straight past the button, and by Schedule, which would send it again.
    await state.handleSend({ recipientIds: ["m1"], leftOut: 0 });
    saveDraft.mockClear();
    state.scheduledAt = "2099-01-01T09:00";
    await state.handleSchedule();
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(saveDraft).not.toHaveBeenCalled();
  });

  it("sends the ids the server resolved, less anyone left out, as a list of people", async () => {
    sendEmail.mockReset().mockResolvedValue({ emailId: "e1", stats: { total: 1, delivered: 1, failed: 0 } });
    const { w } = await desk();
    await w.find("[data-testid=desk-send]").trigger("click");
    await flushPromises();
    expect(fetchMock.mock.lastCall![1].body).toMatchObject({ recipientFilter: "all", subject: "Pool closed" });
    await w.find("[data-testid=send-people-toggle]").trigger("click");
    await w.find("[data-person=m2]").trigger("change");
    expect(w.find(".sheet").attributes("data-title")).toBe("Send to 1 member?");
    await w.find("[data-testid=send-checklist] input").trigger("change");
    await w.find("[data-testid=send-check-send]").trigger("click");
    await flushPromises();
    expect(sendEmail.mock.calls[0]![0]).toMatchObject({ recipientIds: ["m1"], recipientFilter: "custom" });
  });

  it("holds Send until each warning is ticked, and when the check can't be read", async () => {
    sendEmail.mockReset();
    sendCheck = { ...CHECKED, blanks: [{ tag: "{{unit}}", missing: ["m2"] }], foreign: ["{{frist}}"] };
    const { w } = await desk();
    await w.find("[data-testid=desk-send]").trigger("click");
    await flushPromises();
    const checks = w.findAll("[data-testid=send-checklist] [data-check]").map((c) => c.attributes("data-check"));
    expect(checks).toEqual(["blank:{{unit}}", "foreign-tags", "test"]);
    expect(w.find("[data-testid=send-check-send]").attributes("disabled")).toBeDefined();
    await w.find("[data-testid=send-check-send]").trigger("click");
    expect(sendEmail).not.toHaveBeenCalled();
    w.unmount();

    sendCheck = new Error("down");
    const again = await desk();
    await again.w.find("[data-testid=desk-send]").trigger("click");
    await flushPromises();
    expect(again.w.find("[data-testid=send-check-failed]").exists()).toBe(true);
    expect(again.w.find("[data-testid=send-check-send]").exists()).toBe(false);
  });

  it("after a test send, Save draft and Schedule write to the email the test stored", async () => {
    const { w, state } = await desk();
    state.testEmails = ["me@x.test"];
    await state.handleTestEmail();
    await w.find("[data-testid=desk-draft]").trigger("click");
    await flushPromises();
    state.scheduleEnabled = true;
    state.scheduledAt = "2099-01-01T09:00";
    await flushPromises();
    await w.find("[data-testid=desk-schedule]").trigger("click");
    await flushPromises();
    expect(stored()).toEqual([undefined, "e1", "e1"]);
  });

  const lists = { cc: ["@board", "cc@x.test"], bcc: ["bcc@x.test"] };
  const saved = () => (saveDraft.mock.lastCall as any[])[0];

  it("Schedule stores the CC and BCC lists", async () => {
    const scheduled = await desk();
    Object.assign(scheduled.state.form, lists);
    scheduled.state.scheduledAt = "2099-01-01T09:00";
    await scheduled.state.handleSchedule();
    expect(saved()).toMatchObject({ status: "scheduled", scheduledAt: new Date("2099-01-01T09:00").toISOString(), ...lists });
    scheduled.w.unmount();
  });

  it("Save Draft and Send now carry the CC and BCC lists too", async () => {
    sendEmail.mockReset().mockResolvedValue({ emailId: "e1", stats: { total: 2, delivered: 2, failed: 0 } });
    const drafted = await desk();
    Object.assign(drafted.state.form, lists);
    await drafted.state.handleSaveDraft();
    expect(saved()).toMatchObject({ status: "draft", ...lists });
    drafted.w.unmount();

    const sent = await desk();
    Object.assign(sent.state.form, lists);
    await sent.state.handleSend({ recipientIds: ["m1", "m2"], leftOut: 0 });
    expect(sendEmail.mock.calls[0]![0]).toMatchObject(lists);
    sent.w.unmount();
  });

  it("a draft opened from the list sends its stamp on save and on send (docs/spec-presence.md §3)", async () => {
    draft = {
      id: "d3",
      subject: "Pool",
      content: "<p>Shut</p>",
      content_mode: "visual",
      status: "draft",
      recipient_filter: "all",
      date_updated: "2026-12-19T10:00:00.000Z",
    };
    phone.value = false;
    confirmMock.mockResolvedValue(true);
    saveDraft.mockClear();
    sendEmail.mockReset().mockResolvedValue({ emailId: "d3", stats: { total: 2, delivered: 2, failed: 0 } });
    vi.stubGlobal("useEmailSystem", () => ({
      saveDraft,
      sendEmail,
      sendTestEmail,
      deleteEmail,
      isSending: ref(false),
      isLoading: ref(false),
      defaultGreeting: "Hello",
      defaultSalutations: {},
      getEmail: vi.fn(async () => ({ email: draft })),
      previewEmail: vi.fn(),
    }));
    sendEmail.mockRejectedValueOnce(Object.assign(new Error("refused"), { statusCode: 400 }));
    const w = await mountPage({ emailId: "d3" });
    await sendThrough(w);
    expect(sendEmail.mock.calls[0]![0]).toMatchObject({ emailId: "d3", expect: { date_updated: "2026-12-19T10:00:00.000Z" } });
    await w.find("[data-testid=desk-draft]").trigger("click");
    await flushPromises();
    expect((saveDraft.mock.calls as any[])[0][0]).toMatchObject({ emailId: "d3", expect: { date_updated: "2026-12-19T10:00:00.000Z" } });
    draft = null;
  });

  it("a phone schedule pressed twice is written once, with the sheet's button saying so", async () => {
    draft = { id: "d2", subject: "Spring newsletter", content: "<mjml/>", content_mode: "mjml", status: "draft", recipient_filter: "all" };
    confirmMock.mockResolvedValue(true);
    let go!: () => void;
    saveDraft.mockImplementationOnce(
      () => new Promise((r) => (go = () => r({ success: true, email: { id: "d2", status: "scheduled", subject: "s" } })))
    );
    const w = await mountPage({ emailId: "d2" });
    await w.find("[data-testid=designed-schedule]").trigger("click");
    await w.find("#designed-when").setValue("2099-01-01T09:00");
    await w.find("[data-testid=designed-schedule-confirm]").trigger("click");
    await w.find("[data-testid=designed-schedule-confirm]").trigger("click");
    await flushPromises();
    expect(saveDraft).toHaveBeenCalledTimes(1);
    go();
    await flushPromises();
  });
});

/**
 * The draft saves itself, and a builder draft reopens as blocks
 * (useEmailDraft.test.ts has the timing and the overlaps).
 */
describe("EmailComposePage autosave", () => {
  const canvas = {
    version: 1,
    backgroundColor: "#ffffff",
    blocks: [
      {
        block: {
          id: "b1",
          name: "Hero",
          slug: "hero",
          category: "hero",
          mjml_source: "<mj-text>{{{t}}}</mj-text>",
          variables_schema: null,
        },
        variables: { t: "Hi" },
      },
    ],
  };
  const setupState = (w: any) => (w.findComponent(EmailComposePage).vm as any).$.setupState;
  const leave = () => leaveGuards.at(-1)!();
  const calls = () => saveDraft.mock.calls.map((c) => (c as any[])[0]);
  async function edit(w: any, change: Record<string, unknown>) {
    await w.find(".min-h-screen").trigger("keydown", { key: "a" });
    Object.assign(setupState(w).form, change);
    await flushPromises();
  }
  beforeEach(() => {
    phone.value = false;
    window.history.replaceState({}, "", "/demo/admin/communications/compose");
  });

  it("stores a new email with no subject yet, puts its id in the address, and updates that one after", async () => {
    const w = await mountPage();
    await edit(w, { content: "<p>Until Friday</p>" });
    expect(await leave()).toBe(true);
    await edit(w, { subject: "Pool closed" });
    expect(await leave()).toBe(true);
    expect(calls().map((c) => [c.emailId, c.subject, c.autosave, c.status])).toEqual([
      [undefined, "", true, "draft"],
      ["e1", "Pool closed", true, "draft"],
    ]);
    expect(window.location.pathname + window.location.search).toBe("/demo/admin/communications/compose?id=e1");
    w.unmount();
  });

  describe("Cancel", () => {
    const LIST = "/admin/communications";
    const cancel = async (w: any) => {
      await w.find("[data-testid=desk-cancel]").trigger("click");
      await flushPromises();
    };

    it("deletes a draft that saved itself and was emptied again, without asking", async () => {
      const w = await mountPage();
      await edit(w, { subject: "Pool" });
      await leave();
      await edit(w, { subject: "" });
      await cancel(w);
      expect(confirmMock).not.toHaveBeenCalled();
      expect(deleteEmail.mock.calls).toEqual([["e1"]]);
      expect(navigateToOrg.mock.calls).toEqual([[LIST]]);
      // Leaving writes nothing more, and Back does not point at the deleted draft.
      const saves = saveDraft.mock.calls.length;
      expect(await leave()).toBe(true);
      w.unmount();
      await flushPromises();
      expect(saveDraft).toHaveBeenCalledTimes(saves);
      expect(window.location.search).toBe("");
    });

    it.each([
      ["Keep draft", false],
      ["Delete", true],
    ])("asks about a draft that saved itself with words in it: %s", async (_answer, yes) => {
      confirmMock.mockResolvedValue(yes);
      const w = await mountPage();
      await edit(w, { subject: "Pool closed" });
      await leave();
      await cancel(w);
      expect(confirmMock.mock.calls).toEqual([[expect.objectContaining({ confirmLabel: "Delete", cancelLabel: "Keep draft" })]]);
      expect(deleteEmail.mock.calls).toEqual(yes ? [["e1"]] : []);
      expect(navigateToOrg.mock.calls).toEqual([[LIST]]);
      w.unmount();
    });

    it("asks just the same when Cancel beats the first autosave, and stores the words before asking", async () => {
      const w = await mountPage();
      await edit(w, { subject: "Pool closed" });
      await cancel(w);
      expect(calls()).toHaveLength(1);
      expect(confirmMock).toHaveBeenCalledTimes(1);
      expect(deleteEmail).not.toHaveBeenCalled();
      w.unmount();
    });

    it("just leaves a new email nothing was typed in", async () => {
      const w = await mountPage();
      await cancel(w);
      expect(saveDraft).not.toHaveBeenCalled();
      expect(confirmMock).not.toHaveBeenCalled();
      expect(deleteEmail).not.toHaveBeenCalled();
      expect(navigateToOrg.mock.calls).toEqual([[LIST]]);
      w.unmount();
    });

    it.each(["draft", "scheduled", "sending", "sent"])("just leaves a reopened email that is %s, empty or not", async (status) => {
      for (const words of ["", "Dues"]) {
        draft = { id: "d5", subject: words, content: "", content_mode: "visual", status, recipient_filter: "all" };
        const w = await mountPage({ emailId: "d5" });
        await cancel(w);
        w.unmount();
      }
      expect(confirmMock).not.toHaveBeenCalled();
      expect(deleteEmail).not.toHaveBeenCalled();
      expect(navigateToOrg.mock.calls).toEqual([[LIST], [LIST]]);
    });

    it("never offers to delete an email that went out, may have, or is going out now", async () => {
      confirmMock.mockResolvedValue(true);
      let answer!: (v: unknown) => void;
      const outcomes = [
        () => Promise.reject(new Error("Failed to fetch")),
        () => Promise.resolve({ emailId: "e1", stats: { total: 1, delivered: 1, failed: 0 } }),
        () => new Promise((r) => (answer = r)),
      ];
      for (const outcome of outcomes) {
        sendEmail.mockReset().mockImplementation(outcome);
        const w = await mountPage();
        await edit(w, { subject: "Pool closed", content: "<p>x</p>" });
        void setupState(w).handleSend({ recipientIds: ["m1"], leftOut: 0 });
        await flushPromises();
        expect(sendEmail).toHaveBeenCalledTimes(1);
        await setupState(w).handleCancel();
        w.unmount();
      }
      answer({ emailId: "e1", stats: { total: 1, delivered: 1, failed: 0 } });
      await flushPromises();
      expect(confirmMock).not.toHaveBeenCalled();
      expect(deleteEmail).not.toHaveBeenCalled();
    });

    it("stays on the page and says so when the delete is refused", async () => {
      confirmMock.mockResolvedValue(true);
      deleteEmail.mockRejectedValue(new Error("no"));
      const w = await mountPage();
      await edit(w, { subject: "Pool closed" });
      await cancel(w);
      expect(toast.error).toHaveBeenCalled();
      expect(navigateToOrg).not.toHaveBeenCalled();
      w.unmount();
    });
  });

  it("reopens a stored builder draft in the builder and saves its blocks back", async () => {
    draft = {
      id: "d4",
      subject: "Untitled email",
      content: "<mjml>x</mjml>",
      content_mode: "mjml",
      builder_canvas: canvas,
      status: "draft",
      recipient_filter: "all",
    };
    const w = await mountPage({ emailId: "d4" });
    expect(setupState(w).form).toMatchObject({ contentMode: "builder", subject: "" });
    await edit(w, { subject: "Spring" });
    await leave();
    expect(calls()[0]).toMatchObject({ emailId: "d4", contentMode: "mjml", content: "<mjml>x</mjml>", canvas });
    // Written by hand instead: the blocks no longer say what the email says.
    await edit(w, { contentMode: "mjml" });
    await edit(w, { content: "<mjml>y</mjml>" });
    await leave();
    expect(calls().at(-1)).toMatchObject({ content: "<mjml>y</mjml>" });
    expect(calls().at(-1).canvas).toBeUndefined();
    w.unmount();
  });

  it("opens the same draft as MJML while the canvas field is absent", async () => {
    draft = { id: "d4", subject: "Spring", content: "<mjml>x</mjml>", content_mode: "mjml", status: "draft", recipient_filter: "all" };
    const w = await mountPage({ emailId: "d4" });
    expect(setupState(w).form.contentMode).toBe("mjml");
    w.unmount();
  });

  it("reopens a builder template as blocks", async () => {
    const w = await mountPage();
    setupState(w).applyTemplate({ id: "t9", name: "Newsletter", content: "<mjml>t</mjml>", content_mode: "mjml", builder_canvas: canvas });
    await flushPromises();
    expect(setupState(w).form).toMatchObject({ contentMode: "builder", content: "<mjml>t</mjml>" });
    expect(setupState(w).builderCanvas).toEqual(canvas);
    w.unmount();
  });

  it.each(["scheduled", "sending", "sent"])("never autosaves an email that is %s, or one that didn't load", async (status) => {
    draft = { id: "d5", subject: "Dues", content: "<p>x</p>", content_mode: "visual", status, recipient_filter: "all" };
    const w = await mountPage({ emailId: "d5" });
    await edit(w, { subject: "Dues, changed" });
    expect(await leave()).toBe(true);
    draft = null;
    const missing = await mountPage({ emailId: "d6" });
    await edit(missing, { subject: "Typed over nothing" });
    await leave();
    expect(saveDraft).not.toHaveBeenCalled();
    w.unmount();
    missing.unmount();
  });
});
