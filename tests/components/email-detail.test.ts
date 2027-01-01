/**
 * One email's page (docs/plan-ux-rollout.md W9.4): a facts sentence leads
 * (sent when, to how many, opened, bounced, failed); on phones the recipients
 * are grouped by what happened to them, with counts; "Resend to the unknown"
 * opens a sheet saying who it reaches and ends in a confirm naming the count,
 * and only that confirm makes the draft (Cancel sends nothing). The desk keeps
 * its stats strip and recipient table.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref, resolveComponent, shallowRef, Suspense } from "vue";
import { emailFactsSentence, groupRecipients, openedAddresses } from "../../core/shared/email/detail-summary";
import { SegmentedStandIn } from "../helpers/stand-ins";

vi.mock("vue-sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// The dates below are 2026's: another year's are written with the year.
vi.setSystemTime(new Date("2026-12-30T15:00:00Z"));
const hoursAgo = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString();

const recipients = [
  {
    id: "r1",
    recipient_name: "Ann Archer",
    recipient_email: "ann@x.test",
    status: "sent",
    delivery_status: "delivered",
    member: { id: "m1" },
  },
  {
    id: "r2",
    recipient_name: "Ben Bell",
    recipient_email: "ben@x.test",
    status: "sent",
    delivery_status: "delivered",
    member: { id: "m2" },
  },
  { id: "r3", recipient_name: "Cat Cole", recipient_email: "cat@x.test", status: "sent", delivery_status: "bounced", member: { id: "m3" } },
  {
    id: "r4",
    recipient_name: "Dan Dee",
    recipient_email: "dan@x.test",
    status: "failed",
    error_message: "Mailbox full",
    member: { id: "m4" },
  },
  { id: "r5", recipient_name: "Eve Eng", recipient_email: "eve@x.test", status: "unknown", claimed_at: hoursAgo(2), member: { id: "m5" } },
  { id: "r6", recipient_name: "Fay Fox", recipient_email: "fay@x.test", status: "unknown", claimed_at: null, member: { id: "m6" } },
  { id: "r7", recipient_name: "Gus Gray", recipient_email: "gus@x.test", status: "unknown", claimed_at: hoursAgo(3), member: { id: "m7" } },
  {
    id: "r8",
    recipient_name: "Hal Hunt",
    recipient_email: "hal@x.test",
    status: "suppressed",
    suppressed_reason: "opted_out",
    member: { id: "m8" },
  },
];
const email = {
  id: "e1",
  organization: "org1",
  subject: "Pool closes for winter",
  status: "sent",
  email_type: "general",
  send_run_key: "m:1",
  sent_at: "2026-12-03T17:00:00.000Z",
  recipient_count: 8,
  delivered_count: 2,
  failed_count: 1,
  content: "<p>Hello</p>",
  recipients,
};
const activity = {
  success: true,
  noResult: 3,
  failed: { stats: false, links: false, feed: false, noResult: false },
  stats: { opens: 2, uniqueOpens: 1, clicks: 0, uniqueClicks: 0, bounces: 1, delivered: 2, dropped: 0, spamReports: 0, unsubscribes: 0 },
  clickedUrls: [],
  recentActivity: [{ id: "a1", event: "open", email: "ANN@x.test", timestamp: "2026-12-03T18:00:00.000Z", recipientName: "Ann Archer" }],
};

const phone = ref(true);
const navigateToOrg = vi.fn();
const confirmMock = vi.fn(async (_o: unknown) => true);
const fetchMock = vi.fn(async (url: string, _opts?: unknown): Promise<any> => {
  if (url.endsWith("/activity")) return activity;
  if (url.endsWith("/resend-unknown")) return { draftId: "d9" };
  return {};
});
vi.stubGlobal("$fetch", fetchMock);
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("useConfirm", () => ({ confirm: confirmMock }));
vi.stubGlobal("useOrgNavigation", () => ({ navigateToOrg }));
vi.stubGlobal("useCommsBase", () => ({ path: (p = "") => `/admin/communications${p}` }));
vi.stubGlobal("useEmailSystem", () => ({ getEmail: vi.fn(), deleteEmail: vi.fn(), defaultSalutations: {} }));
vi.stubGlobal("useSendProgress", () => ({
  progress: ref(null),
  resuming: ref(false),
  resumeError: ref(null),
  watchSend: vi.fn(),
  resume: vi.fn(),
}));
vi.stubGlobal("useRequestHeaders", () => ({}));
vi.stubGlobal("useSeoMeta", () => {});
vi.stubGlobal("shallowRef", shallowRef);
// Nuxt 4 hands useAsyncData's answer back in a shallowRef: the rows are plain objects, not proxies.
vi.stubGlobal("useAsyncData", async () => ({ data: shallowRef({ success: true, email }), status: ref("success"), refresh: vi.fn() }));

const { default: EmailDetailPage } = await import("../../app/components/pages/EmailDetailPage.vue");
const { default: AppGroupedRow } = await import("../../app/components/App/GroupedRow.vue");

const pass = (tag = "div") =>
  defineComponent({
    inheritAttrs: false,
    setup:
      (_, { slots, attrs }) =>
      () =>
        h(tag, attrs, slots.default?.()),
  });
const AppButton = defineComponent({
  inheritAttrs: false,
  setup:
    (_, { slots, attrs }) =>
    () =>
      h("button", attrs, slots.default?.()),
});
const AppBottomSheet = defineComponent({
  props: ["open", "title", "description"],
  emits: ["update:open"],
  setup:
    (p, { slots }) =>
    () =>
      p.open
        ? h("section", { class: "sheet", "data-title": p.title, "data-description": p.description }, [slots.default?.(), slots.footer?.()])
        : null,
});

async function mountPage(components: Record<string, any> = {}) {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(EmailDetailPage, { emailId: "e1" }) }) }), {
    attachTo: document.body,
    global: {
      components: {
        PageContainer: pass(),
        AppButton,
        AppBottomSheet,
        AppGroupedRow,
        AppGroupedList: pass(),
        AppFactsLine: pass("p"),
        AppCard: pass(),
        CardContent: pass(),
        CardTitle: pass(),
        CardDescription: pass("p"),
        AppSummaryStrip: pass(),
        AppDataTable: pass("table"),
        AppSegmentedControl: SegmentedStandIn,
        AppTabPanels: pass(),
        AppDialogContent: pass(),
        CommunicationsSendProgress: pass(),
        Icon: pass("i"),
        NuxtLink: pass("a"),
        Alert: pass(),
        AlertTitle: pass(),
        AlertDescription: pass(),
        ...components,
      },
    },
  });
  await flushPromises();
  return w;
}

beforeEach(() => {
  fetchMock.mockClear();
  confirmMock.mockClear();
  confirmMock.mockResolvedValue(true);
  navigateToOrg.mockClear();
  phone.value = true;
});

describe("the facts sentence", () => {
  it("leads with sent when, to how many, opened, bounced and failed", async () => {
    const w = await mountPage();
    expect(w.get("[data-testid=email-facts]").text()).toBe("Sent Dec 3 to 8 · 1 opened · 1 bounced · 1 failed");
    w.unmount();
  });

  it("leaves opens out until they are known, and reads drafts and schedules plainly", () => {
    const now = Date.parse("2026-12-12T12:00:00Z");
    expect(emailFactsSentence({ status: "sent", sent_at: "2026-12-03T17:00:00Z", recipient_count: 42 }, [], { nowMs: now })).toBe(
      "Sent Dec 3 to 42"
    );
    expect(
      emailFactsSentence({ status: "sent", sent_at: "2026-12-03T17:00:00Z", recipient_count: 42 }, [], {
        nowMs: now,
        uniqueOpens: 26,
        bounces: 1,
      })
    ).toBe("Sent Dec 3 to 42 · 26 opened · 1 bounced");
    expect(emailFactsSentence({ status: "sent", sent_at: "2025-12-03T17:00:00Z", recipient_count: 2 }, [], { nowMs: now })).toBe(
      "Sent Dec 3, 2025 to 2"
    );
    expect(emailFactsSentence({ status: "draft", recipient_count: 1 }, [], { nowMs: now })).toBe("Draft · 1 recipient");
    expect(emailFactsSentence({ status: "draft" }, [], { nowMs: now })).toBe("Draft · no recipients yet");
    expect(
      emailFactsSentence({ status: "scheduled", scheduled_at: "2026-12-20T17:00:00Z", recipient_count: 5 }, [], { nowMs: now })
    ).toMatch(/^Scheduled for Dec 20, \d{1,2}:00 [AP]M to 5$/);
  });
});

describe("the email's own HTML", () => {
  it("is shown in a frame that runs no script and has no origin of ours", async () => {
    const was = { ...email };
    Object.assign(email, { greeting: "Dear <b>Ann</b>", salutation: "Warmly" });
    email.content = '<style>.x{color:red}</style><p class="x" onclick="x()">Hello</p><script>x()</script>';
    const w = await mountPage();
    const frame = w.get("[data-testid=email-preview]");
    expect(frame.attributes("sandbox")!.split(" ").sort()).toEqual(["allow-popups", "allow-popups-to-escape-sandbox"]);
    expect(frame.attributes("srcdoc")).toContain(`<p><em>Dear &lt;b&gt;Ann&lt;/b&gt;</em></p>${email.content}<p>Warmly,</p>`);
    // Nothing of it is in the page itself.
    expect(w.element.querySelector("script, [onclick], .x")).toBeNull();
    w.unmount();
    Object.assign(email, { greeting: undefined, salutation: undefined }, was);
  });
});

describe("recipients grouped", () => {
  it("on a phone: Opened · Not opened yet · Bounced or failed · Unknown · Held back, each with its count", async () => {
    const w = await mountPage();
    const groups = w.findAll("[data-testid^=recipient-group-]").filter((g) => g.find("h2").exists());
    expect(groups.map((g) => g.get("h2").text())).toEqual([
      "Opened · 1",
      "Not opened yet · 1",
      "Bounced or failed · 2",
      "Unknown · 3",
      "Held back · 1",
    ]);
    expect(w.get("[data-testid=recipient-group-opened]").text()).toContain("Ann Archer");
    expect(w.get("[data-testid=recipient-group-problem]").text()).toContain("Cat Cole");
    expect(w.get("[data-testid=recipient-group-problem]").text()).toContain("Dan Dee");
    // The desk's table and stats strip stay off the phone.
    expect(w.find("table").exists()).toBe(false);
    w.unmount();
  });

  it("the desk keeps its recipient table and has no groups", async () => {
    phone.value = false;
    const w = await mountPage();
    expect(w.find("[data-testid=recipient-groups]").exists()).toBe(false);
    expect(w.find("table").exists()).toBe(true);
    expect(w.get("[data-testid=email-facts]").text()).toContain("Sent Dec 3 to 8");
    w.unmount();
  });

  it("names the delivered group Delivered until opens are read", () => {
    const rows = Array.from({ length: 7 }, (_, i) => ({ id: `x${i}`, recipient_email: `p${i}@x.test`, status: "sent" }));
    const [group] = groupRecipients(rows, openedAddresses([]), false);
    // Without the activity read nobody can be said not to have opened.
    expect(group!.label).toBe("Delivered");
    expect(group!.rows).toHaveLength(7);
  });
});

describe("resend to the unknown", () => {
  it("opens a sheet naming who it reaches; the POST goes only after the confirm naming the count", async () => {
    const w = await mountPage();
    fetchMock.mockClear();
    await w.get("[data-testid=detail-resend-open]").trigger("click");
    const sheet = w.get("[data-testid=resend-sheet]");
    expect(sheet.findAll("[data-testid=resend-sheet-person]").map((r) => r.find(".type-card").text())).toEqual([
      "Eve Eng",
      "Fay Fox",
      "Gus Gray",
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(w.get("[data-testid=resend-sheet-confirm]").text()).toBe("Make Draft for 3 people");
    await w.get("[data-testid=resend-sheet-confirm]").trigger("click");
    await flushPromises();
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect((confirmMock.mock.calls[0]![0] as any).title).toBe("Make a resend draft for 3 people?");
    expect(fetchMock).toHaveBeenCalledWith("/api/email/e1/resend-unknown", { method: "POST" });
    expect(navigateToOrg).toHaveBeenCalledWith("/admin/communications/compose?id=d9");
    w.unmount();
  });

  it("Cancel in the sheet sends nothing, and neither does a cancelled confirm", async () => {
    const w = await mountPage();
    fetchMock.mockClear();
    await w.get("[data-testid=detail-resend-open]").trigger("click");
    await w.get("[data-testid=resend-sheet-cancel]").trigger("click");
    await flushPromises();
    expect(w.find("[data-testid=resend-sheet]").exists()).toBe(false);
    expect(confirmMock).not.toHaveBeenCalled();

    confirmMock.mockResolvedValueOnce(false);
    await w.get("[data-testid=detail-resend-open]").trigger("click");
    await w.get("[data-testid=resend-sheet-confirm]").trigger("click");
    await flushPromises();
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    w.unmount();
  });

  it("is the same sheet at the desk", async () => {
    phone.value = false;
    const w = await mountPage();
    await w.get("[data-testid=detail-resend-open]").trigger("click");
    expect(w.get(".sheet").attributes("data-title")).toBe("Resend to the unknown");
    w.unmount();
  });
});

describe("one recipient's timeline", () => {
  const DataTable = defineComponent({
    name: "DataTableStub",
    props: ["rows"],
    emits: ["row-click"],
    setup: () => () => h("table"),
  });
  const openEvent = { id: "a1", event: "open", clickedUrl: null, reason: null, timestamp: "2026-12-03T18:00:00.000Z" };
  const answers = (reply: (recipientId: string) => Promise<unknown>) =>
    fetchMock.mockImplementation(async (url: string, opts?: any) => {
      if (url.endsWith("/recipient-activity")) return reply(opts.query.recipientId);
      return url.endsWith("/activity") ? activity : {};
    });
  async function desk() {
    phone.value = false;
    const w = await mountPage({ AppDataTable: DataTable });
    const table = w.findComponent(DataTable);
    const click = async (i: number) => {
      table.vm.$emit("row-click", table.props("rows")[i]);
      await flushPromises();
    };
    return { w, click, text: () => w.get("[data-testid=recipient-timeline]").text() };
  }

  it("shows the events once they are read", async () => {
    answers(async () => ({ events: [openEvent] }));
    const { w, click, text } = await desk();
    await click(0);
    expect(text()).not.toContain("Loading");
    expect(text()).toContain("(estimate)");
    w.unmount();
  });

  it("says so when the read fails", async () => {
    answers(async () => Promise.reject(new Error("down")));
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const { w, click, text } = await desk();
    await click(0);
    expect(text()).toContain("Couldn't load this person's activity");
    quiet.mockRestore();
    w.unmount();
  });

  it("ignores a late answer for the person it has moved on from", async () => {
    let late!: (v: unknown) => void;
    answers((id) => (id === "r1" ? new Promise((r) => (late = r)) : Promise.resolve({ events: [] })));
    const { w, click, text } = await desk();
    await click(0);
    await click(1);
    late({ events: [openEvent] });
    await flushPromises();
    expect(text()).toContain("Nothing has been reported");
    w.unmount();
  });
});
