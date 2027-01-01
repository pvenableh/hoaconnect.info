/**
 * The Communications list (docs/plan-ux-rollout.md W9.3): on phones it leads
 * with `Sent · Scheduled · Drafts` as grouped rows (when, and for a sent email
 * how much was delivered; the list carries no open counts), a status dot, a
 * draft's Delete and a scheduled email's Unschedule on the swipe and in the
 * row's ⋯, both written only once the 6 s Undo window ends. The desk keeps its
 * tabs and stat band and gains Compose ▾ Quick notice.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref, resolveComponent, Suspense, watch } from "vue";
import { deliveredRate, emailPhoneMeta, unschedulePayload } from "#core/shared/email/list-phone";
import { EmptyStandIn, TabLineStandIn } from "../helpers/stand-ins";

const toastCalls: { msg: string; opts: any }[] = [];
vi.mock("vue-sonner", () => ({
  toast: Object.assign((msg: string, opts: any) => toastCalls.push({ msg, opts }), {
    error: vi.fn(),
    success: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

// The shadcn menu as plain markup: the trigger and items render in place.
vi.mock("@/components/ui/dropdown-menu", () => {
  const pass = defineComponent({
    setup:
      (_, { slots }) =>
      () =>
        slots.default?.(),
  });
  return {
    DropdownMenu: pass,
    DropdownMenuTrigger: pass,
    DropdownMenuSeparator: defineComponent({ setup: () => () => h("hr") }),
    DropdownMenuItem: defineComponent({
      emits: ["select"],
      inheritAttrs: false,
      setup(_, { slots, attrs, emit }) {
        return () => h("div", { role: "menuitem", ...attrs, onClick: () => emit("select") }, slots.default?.());
      },
    }),
  };
});

const rows = [
  {
    id: "s1",
    status: "sent",
    subject: "Pool opens",
    sent_at: "2026-12-03T15:00:00Z",
    recipient_count: 50,
    delivered_count: 48,
    failed_count: 0,
  },
  { id: "c1", status: "scheduled", subject: "Board meeting", scheduled_at: "2026-12-20T17:00:00Z" },
  { id: "d1", status: "draft", subject: "Snow plan", date_created: "2026-12-01T10:00:00Z" },
  { id: "d2", status: "draft", subject: "Parking", date_created: "2026-11-28T10:00:00Z" },
];
const fullScheduled = {
  id: "c1",
  status: "scheduled",
  subject: "Board meeting",
  content: "<p>Join us</p>",
  email_type: "notice",
  greeting: "Hi",
  include_board_footer: false,
  recipient_filter: "owners",
  recipient_ids: null,
  visibility: "private",
  attachments: [{ id: 9, directus_files_id: { id: "f1", title: "Agenda" } }],
  scheduled_at: "2026-12-20T17:00:00Z",
};

const tab = ref("all");
const phone = ref(true);
const navigateToOrg = vi.fn();
const fetchMock = vi.fn(
  async (url: string, _o?: any): Promise<any> => (url === "/api/email/c1" ? { success: true, email: fullScheduled } : { success: true })
);
const listEmails = vi.fn(async (_org: string, o: { status?: string }) => {
  const emails = o.status ? rows.filter((r) => r.status === o.status) : rows;
  return {
    success: true,
    emails,
    pagination: { page: 1, limit: 20, total: emails.length, totalPages: 1 },
    counts: { sent: 1, scheduled: 1, draft: 2, failed: 0 },
  };
});
vi.stubGlobal("$fetch", fetchMock);
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("useTabQuery", () => tab);
vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("useSelectedOrg", async () => ({
  currentOrg: ref({ organization: { name: "Elm Court" } }),
  selectedOrgId: ref("org1"),
  isLoading: ref(false),
}));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}`, navigateToOrg }));
vi.stubGlobal("useCommsBase", () => ({
  managed: ref(false),
  base: ref("/admin/communications"),
  path: (s = "") => `/admin/communications${s}`,
}));
const duplicateEmail = vi.fn(async (_id: string) => ({ draftId: "copy-1" }));
vi.stubGlobal("useEmailSystem", () => ({
  listEmails,
  duplicateEmail,
  deleteEmail: (id: string) => fetchMock(`/api/email/${id}`, { method: "DELETE" }),
}));
vi.stubGlobal("useSeoMeta", () => {});
vi.stubGlobal("useAsyncData", async (_key: string, fn: () => Promise<any>, opts: { watch?: any[] }) => {
  const data = ref(await fn());
  if (opts?.watch) watch(opts.watch, async () => (data.value = await fn()));
  return { data, status: ref("success"), refresh: async () => (data.value = await fn()) };
});

const { default: EmailPage } = await import("../../app/components/pages/EmailPage.vue");
const { default: AppSwipeRow } = await import("../../app/components/App/SwipeRow.vue");
const { default: AppSwipeList } = await import("../../app/components/App/SwipeList.vue");
const { default: AppGroupedRow } = await import("../../app/components/App/GroupedRow.vue");
const { default: AppSplitButton } = await import("../../app/components/App/SplitButton.vue");

const pass = (tag = "div") =>
  defineComponent({
    inheritAttrs: false,
    setup:
      (_, { slots, attrs }) =>
      () =>
        h(tag, attrs, slots.default?.()),
  });
const AppPageHeader = defineComponent({
  props: ["title", "more"],
  setup:
    (p, { slots }) =>
    () =>
      h("header", { "data-more": (p.more ?? []).map((m: any) => m.label).join(",") }, [p.title, slots.actions?.()]),
});
const AppButton = defineComponent({
  inheritAttrs: false,
  setup:
    (_, { slots, attrs }) =>
    () =>
      h("button", { type: "button", ...attrs }, slots.default?.()),
});
const AppTabLine = TabLineStandIn;

async function mountPage() {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(EmailPage) }) }), {
    attachTo: document.body,
    global: {
      components: {
        PageContainer: pass(),
        AppPageHeader,
        AppButton,
        AppTabLine,
        AppSwipeRow,
        AppSwipeList,
        AppGroupedRow,
        AppSplitButton,
        AppGroupedList: pass(),
        AppCard: pass(),
        CardTitle: pass(),
        CardDescription: pass(),
        AppStatBand: pass(),
        AppStatCard: pass(),
        AppEmptyState: EmptyStandIn,
        WidgetRowSkeleton: pass(),
        AppDropdownMenuContent: pass(),
        Icon: pass("i"),
        NuxtLink: pass("a"),
        AppInput: pass("input"),
        EmailNewEmailSheet: pass(),
        Dialog: pass(),
        AppDialogContent: pass(),
        Alert: pass(),
        AlertTitle: pass(),
        AlertDescription: pass(),
      },
    },
  });
  await flushPromises();
  return w;
}

const phoneRows = (w: Awaited<ReturnType<typeof mountPage>>) => w.findAll("[data-testid=email-phone-row]");
const menuItem = (row: any, label: string) => row.findAll("[data-testid=swipe-row-menu-item]").find((m: any) => m.text() === label)!;

// The dates below are 2026's: another year's are written with the year.
beforeEach(() => {
  vi.setSystemTime(new Date("2026-12-30T15:00:00Z"));
  fetchMock.mockClear();
  listEmails.mockClear();
  navigateToOrg.mockClear();
  toastCalls.length = 0;
  phone.value = true;
  tab.value = "all";
});
afterEach(() => vi.useRealTimers());

describe("on a phone", () => {
  it("leads with Sent · Scheduled · Drafts, Sent by default; rows carry when and the delivered rate, status as a dot", async () => {
    const w = await mountPage();
    const tabs = w.get("[role=tablist]");
    expect(tabs.findAll("[role=tab]").map((s) => s.text())).toEqual(["Sent", "Scheduled", "Drafts"]);
    expect(tabs.attributes("data-value")).toBe("sent");
    expect(listEmails).toHaveBeenLastCalledWith("org1", expect.objectContaining({ status: "sent" }));
    const [sent] = phoneRows(w);
    expect(sent!.find(".type-card").text()).toBe("Pool opens");
    expect(sent!.find(".type-meta").text()).toMatch(/^Sent Dec 3 · 96% delivered$/);
    expect(sent!.find(".status-dot--ok").attributes("aria-label")).toBe("Sent");
    // No pill, no stat band, no swipe or ⋯ on a sent email.
    expect(sent!.find("[data-testid=swipe-row-more]").exists()).toBe(false);
    expect(w.text()).not.toContain("Failed");
    expect(w.get("header").attributes("data-more")).toBe("Templates,Activity");
    w.unmount();
  });

  it("keeps a tab the query names", async () => {
    tab.value = "scheduled";
    const w = await mountPage();
    expect(w.get("[role=tablist]").attributes("data-value")).toBe("scheduled");
    expect(phoneRows(w).map((r) => r.find(".type-card").text())).toEqual(["Board meeting"]);
    expect(phoneRows(w)[0]!.find(".type-meta").text()).toMatch(/^Goes out Dec 20, /);
    w.unmount();
  });

  it("a draft's Delete hides the row at once and sends the DELETE only when the window ends", async () => {
    tab.value = "drafts";
    const w = await mountPage();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await menuItem(phoneRows(w)[0], "Delete").trigger("click");
    await flushPromises();
    expect(phoneRows(w).map((r) => r.find(".type-card").text())).toEqual(["Parking"]);
    expect(toastCalls.at(-1)!.msg).toBe("Draft deleted");
    await vi.advanceTimersByTimeAsync(5900);
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(fetchMock).toHaveBeenCalledWith("/api/email/d1", { method: "DELETE" });
    w.unmount();
  });

  it("Undo inside the window brings the draft back and sends nothing", async () => {
    tab.value = "drafts";
    const w = await mountPage();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await menuItem(phoneRows(w)[0], "Delete").trigger("click");
    await flushPromises();
    toastCalls.at(-1)!.opts.action.onClick();
    await flushPromises();
    expect(phoneRows(w).map((r) => r.find(".type-card").text())).toEqual(["Snow plan", "Parking"]);
    await vi.advanceTimersByTimeAsync(7000);
    expect(fetchMock).not.toHaveBeenCalled();
    w.unmount();
  });

  it("Unschedule moves the email back to drafts through the save route, content kept", async () => {
    tab.value = "scheduled";
    const w = await mountPage();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await menuItem(phoneRows(w)[0], "Unschedule").trigger("click");
    await flushPromises();
    expect(phoneRows(w)).toHaveLength(0);
    expect(toastCalls.at(-1)!.msg).toBe("Moved to drafts");
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(6000);
    await flushPromises();
    const save = fetchMock.mock.calls.find((c) => c[0] === "/api/email/save")!;
    expect(save[1]).toEqual({
      method: "POST",
      body: {
        emailId: "c1",
        organizationId: "org1",
        subject: "Board meeting",
        content: "<p>Join us</p>",
        emailType: "notice",
        status: "draft",
        greeting: "Hi",
        includeBoardFooter: false,
        recipientFilter: "owners",
        attachmentIds: ["f1"],
        visibility: "private",
      },
    });
    w.unmount();
  });

  it("New notice goes to the compose route", async () => {
    const w = await mountPage();
    expect(w.find("[data-testid=split-button-chevron]").exists()).toBe(false);
    await w.get("[data-testid=email-new-notice]").trigger("click");
    expect(navigateToOrg).toHaveBeenCalledWith("/admin/communications/compose");
    w.unmount();
  });
});

describe("at the desk", () => {
  it("keeps All and the stat band, and offers Compose ▾ Quick notice", async () => {
    phone.value = false;
    const w = await mountPage();
    const tabs = w.get("[role=tablist]");
    expect(tabs.findAll("[role=tab]").map((s) => s.text())).toEqual(["All", "Sent", "Scheduled", "Drafts"]);
    expect(tabs.attributes("data-value")).toBe("all");
    expect(w.find("[data-testid=email-phone-list]").exists()).toBe(false);
    expect(w.text()).toContain("Templates");
    expect(w.get("[data-testid=email-compose]").text()).toContain("New email");
    await w.get("[data-testid=email-quick-notice]").trigger("click");
    expect(navigateToOrg).toHaveBeenCalledWith("/admin/communications/compose?mode=notice");
    w.unmount();
  });
});

describe("duplicating from the list", () => {
  it("copies the row to a draft and opens it in the composer", async () => {
    phone.value = false;
    const w = await mountPage();
    await w.get("[data-testid=email-duplicate]").trigger("click");
    await flushPromises();
    expect(duplicateEmail).toHaveBeenCalledTimes(1);
    expect(navigateToOrg).toHaveBeenCalledWith("/admin/communications/compose?id=copy-1");
    w.unmount();
  });
});

describe("the phone row helpers", () => {
  it("reads delivery, not opens, and builds a draft save body", () => {
    expect(deliveredRate({ recipient_count: 0 })).toBeNull();
    expect(emailPhoneMeta({ status: "draft", date_created: "2026-12-01T10:00:00Z" }, new Date("2026-12-12"))).toBe("Started Dec 1");
    expect(
      emailPhoneMeta(
        { status: "sent", sent_at: "2025-06-01T10:00:00Z", recipient_count: 4, delivered_count: 1, failed_count: 3 },
        new Date("2026-12-12")
      )
    ).toBe("Sent Jun 1, 2025 · 25% delivered · 3 failed");
    const body = unschedulePayload({ ...fullScheduled, content_mode: "mjml", cc: ["@board"], header_text: null }, "org1");
    expect(body).toMatchObject({ status: "draft", contentMode: "mjml", cc: ["@board"], headerText: null });
    expect(body).not.toHaveProperty("scheduledAt");
  });
});
