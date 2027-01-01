/**
 * Meetings for admins and managers (docs/plan-ux-rollout.md W11.1): the page
 * leads with the next meeting (agenda, RSVP count, Send reminder); on a phone
 * the rest are grouped rows that open the edit sheet, and the minutes are read
 * there with "Write minutes on a computer · Copy link" (2.8). The reminder's
 * sheet counts through the remind route's dry run; its Send confirms with that
 * count and sends nothing on Cancel; a refusal from the route is said. The desk
 * keeps its cards. No email is sent: the route is a fake.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref, resolveComponent, Suspense } from "vue";
import AppDeskOnly from "../../app/components/App/DeskOnly.vue";
import { useDeskLink } from "../../core/app/composables/useDeskLink";
import { TabLineStandIn, emptyStandIn, PageHeaderStandIn, BottomSheetStandIn, SkeletonStandIn } from "../helpers/stand-ins";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }) }));

const confirmMock = vi.fn(async (_o: { title: string }) => false);
const phone = ref(true);
const mayRemind = ref(true);

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
const meetings = [
  { id: "m-next", title: "December board meeting", type: "board", status: "scheduled", is_published: true, target_audience: "owners", meeting_date: inDays(3), location: "Clubhouse", agenda: "Budget\nRoof\nPool\nParking\nPets\nTrees", minutes: null, attendees: [] },
  { id: "m-later", title: "Annual meeting", type: "annual", status: "scheduled", is_published: false, target_audience: "all", meeting_date: inDays(40), location: null, agenda: null, attendees: [] },
  { id: "m-past", title: "November board meeting", type: "board", status: "completed", is_published: true, target_audience: "all", meeting_date: inDays(-20), minutes: "Approved the budget.", attendees: [] },
];

const fetchMock = vi.fn(async (url: string, _o?: any) => {
  if (url === "/api/org/meetings") return { meetings, members: [], boardTerms: [] };
  if (url === "/api/org/meetings/m-next/remind") {
    if (!mayRemind.value) throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
    return { success: true, dryRun: !!_o?.body?.dryRun, sent: 2, skipped: 0, audience: "owners" };
  }
  throw new Error(`unexpected ${url}`);
});

vi.stubGlobal("$fetch", fetchMock);
vi.stubGlobal("resolveComponent", resolveComponent);
vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("useDeskLink", useDeskLink);
vi.stubGlobal("useConfirm", () => ({ confirm: confirmMock }));
vi.stubGlobal("useNotifyEvent", () => ({ announce: vi.fn() }));
vi.stubGlobal("useCurrentDomainAccess", () => ({ isAdminOfCurrentDomain: ref(false), canWorkArea: () => true }));
vi.stubGlobal("useModules", () => ({ modules: ref({}) }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("useState", (_k: string, init: () => unknown) => ref(init()));
vi.stubGlobal("useBoardroomMinutes", () => ({ refresh: vi.fn(), list: ref([]), loading: ref(false) }));
// The Meetings hub (package 2.5): the tab and the live room are the page's composables; here, the tab is a ref.
const meetingsTab = ref("upcoming");
vi.stubGlobal("useMeetingsTabs", () => ({ tabs: ref([{ key: "upcoming", label: "Upcoming" }, { key: "past", label: "Past and minutes" }]), active: meetingsTab, go: vi.fn() }));
vi.stubGlobal("useMeetingRooms", () => ({
  canRun: ref(false), live: ref([]), otherRooms: ref([]), roomOf: () => null, openSessionId: ref(null), planOpen: ref(false), roomOpen: ref(false),
  starting: ref(null), error: ref(null), refresh: vi.fn(), start: vi.fn(), join: vi.fn(), openPlan: vi.fn(), close: vi.fn(),
}));

vi.stubGlobal("usePresentationsBase", () => ({ editor: (id: string) => `/admin/presentations/${id}`, meetings: () => "/admin/meetings" }));
vi.stubGlobal("useSelectedOrg", async () => ({ currentOrg: ref({ organization: { id: "org1", name: "Harborview Lofts" } }), selectedOrgId: ref("org1") }));
const answered = ref(true);
vi.stubGlobal("useAsyncData", async (_k: string, fn: () => Promise<unknown>) => {
  const data = ref(answered.value ? await fn() : undefined);
  return { data, refresh: async () => void (data.value = await fn()) };
});
vi.stubGlobal("useCreateIntent", () => {});
vi.stubGlobal("useAiContext", () => ({ setContext: vi.fn(), clearContext: vi.fn() }));
vi.stubGlobal("refreshNuxtData", vi.fn());

const { default: MeetingsAdminPage } = await import("../../app/components/pages/MeetingsAdminPage.vue");
const { default: NextMeeting } = await import("../../app/components/Meetings/NextMeeting.vue");
const { default: PaperMissing } = await import("../../app/components/Meetings/PaperMissing.vue");
const { default: ReminderSheet } = await import("../../app/components/Meetings/ReminderSheet.vue");
const { default: AppGroupedRow } = await import("../../app/components/App/GroupedRow.vue");

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", { type: "button", ...attrs }, slots.default?.()) });
const field = (tag: string) =>
  defineComponent({
    inheritAttrs: false,
    props: ["modelValue"],
    emits: ["update:modelValue"],
    setup: (p, { attrs, emit }) => () =>
      h(tag, { ...attrs, value: p.modelValue, onInput: (e: Event) => emit("update:modelValue", (e.target as HTMLInputElement).value) }),
  });
const AppBottomSheet = BottomSheetStandIn;
const AppGroupedList = defineComponent({ inheritAttrs: false, props: ["as"], setup: (p, { slots, attrs }) => () => h(p.as ?? "div", attrs, slots.default?.()) });
const AppGroupedField = defineComponent({
  inheritAttrs: false,
  props: ["label", "value"],
  setup: (p, { attrs }) => () => h("div", attrs, [h("dt", p.label), h("dd", p.value)]),
});
const AppStatusDot = defineComponent({ inheritAttrs: false, props: ["tone", "label"], setup: (p, { attrs }) => () => h("span", attrs, p.label) });
const RsvpCount = defineComponent({ props: ["meetingId"], setup: (p) => () => h("p", { "data-testid": "meeting-rsvp-count", "data-id": p.meetingId }, "RSVPs") });

async function mountPage(extra: Record<string, any> = {}) {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(MeetingsAdminPage) }) }), {
    attachTo: document.body,
    global: {
      components: { AppDeskOnly,
        PageContainer: pass(), AppPageHeader: PageHeaderStandIn, AppTabLine: TabLineStandIn, AppTabPanels: pass(), PresentationsList: pass(),
        AppPhoneFold: pass(), AdminMeetingsGlance: pass(), BoardroomMinutesStrip: pass(),
        MeetingsNextMeeting: NextMeeting, MeetingsReminderSheet: ReminderSheet, MeetingsRsvpCount: RsvpCount,
        AppGroupedList, AppGroupedRow, AppGroupedField, AppStatusDot, AppButton, AppBottomSheet, AppEmptyState: emptyStandIn("aside"), WidgetRowSkeleton: SkeletonStandIn,
        AppSortable: pass(), DateInput: field("input"), AppInput: field("input"), AppTextarea: field("textarea"), Label: pass("label"),
        Icon: pass("i"), NuxtLink: pass("a"), ...extra,
      },
    },
  });
  await flushPromises();
  return w;
}

beforeEach(() => {
  meetingsTab.value = "upcoming";
  answered.value = true;
  phone.value = true;
  mayRemind.value = true;
  confirmMock.mockClear();
  confirmMock.mockResolvedValue(false);
  fetchMock.mockClear();
});

describe("before the meetings are read", () => {
  it("shows rows loading, never the empty state", async () => {
    answered.value = false;
    const waiting = await mountPage();
    expect(waiting.find("[role=progressbar]").exists()).toBe(true);
    expect(waiting.find("aside").exists()).toBe(false);
    waiting.unmount();
  });

  it("the empty state is for a community with none", async () => {
    fetchMock.mockImplementationOnce(async () => ({ meetings: [], members: [], boardTerms: [] }) as any);
    const none = await mountPage();
    expect(none.find("[role=progressbar]").exists()).toBe(false);
    expect(none.find("aside").exists()).toBe(true);
    none.unmount();
  });
});

describe("past meetings with papers missing", () => {
  const attachment = (id: string, name: string, kind: string | null = null) => ({ id: `l-${id}`, kind, directus_files_id: { id, type: "application/pdf", filename_download: name, filesize: 10 } });
  const old = (id: string, over: object) => ({ id, title: id, type: "board", status: "completed", is_published: true, target_audience: "all", meeting_date: inDays(-60), agenda: null, minutes: null, attendees: [], ...over });
  const list = () => [
    old("bare", {}),
    old("filed", { attachments: [attachment("f1", "2023-01-03-Agenda.pdf"), attachment("f2", "2023-01-03-Minutes")] }),
    old("half", { attachments: [attachment("f3", "scan.pdf", "minutes")] }),
    old("gone", { status: "canceled" }),
  ];
  const Segmented = defineComponent({
    props: ["items", "modelValue"],
    emits: ["update:modelValue"],
    setup: (p, { emit, attrs }) => () => h("div", attrs, (p.items as any[]).map((i) => h("button", { "data-view": i.value, onClick: () => emit("update:modelValue", i.value) }, `${i.label} ${i.count ?? ""}`))),
  });
  const titles = (w: any) => w.findAll(".stagger-item h3").map((x: any) => x.text());

  it("tags each on the desk, filters to them, and leaves filed and canceled ones alone", async () => {
    phone.value = false;
    meetingsTab.value = "past";
    fetchMock.mockImplementationOnce(async () => ({ meetings: list(), members: [], boardTerms: [] }) as any);
    const w = await mountPage({ AppSegmentedControl: Segmented });
    expect(w.findAll("[data-testid=meeting-missing-papers]").map((t) => t.text())).toEqual(["No agenda or minutes", "No agenda"]);
    expect(titles(w)).toEqual(["bare", "filed", "half", "gone"]);
    expect(w.get("[data-view=missing]").text()).toBe("Missing papers 2");
    await w.get("[data-view=missing]").trigger("click");
    expect(titles(w)).toEqual(["bare", "half"]);
    w.unmount();
  });

  it("on a phone the row says it, and the sheet marks a paper not available and labels a file", async () => {
    meetingsTab.value = "past";
    const served = list();
    const real = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, o?: any) => {
      if (url === "/api/org/meetings") return { meetings: JSON.parse(JSON.stringify(served)), members: [], boardTerms: [] } as any;
      if (url.endsWith("/papers-unavailable")) return void ((served[2] as any)[`${o.body.paper}_unavailable`] = o.body.unavailable) as any;
      if (url.endsWith("/attachments/f3")) return void ((served[2] as any).attachments[0].kind = o.body.kind) as any;
      if (url === "/api/org/presentations") return { presentations: [] } as any;
      return real(url, o);
    });
    try {
      const w = await mountPage({ AppSegmentedControl: Segmented, MeetingsPaperMissing: PaperMissing });
      const row = w.findAll("[data-testid=meeting-row]")[2]!;
      // In words on the row: the dot alone says nothing to a sighted reader.
      expect(row.text()).toContain("No agenda");
      await row.trigger("click");
      expect(w.find("[data-testid=meeting-minutes-missing]").exists()).toBe(false);
      await w.get("[data-testid=meeting-agenda-missing] button").trigger("click");
      await flushPromises();
      expect(fetchMock).toHaveBeenCalledWith("/api/org/meetings/half/papers-unavailable", { method: "PUT", body: { orgId: "org1", paper: "agenda", unavailable: true } });
      expect(w.get("[data-testid=meeting-agenda-missing]").text()).toContain("Marked not available");
      await w.get("[data-testid=meeting-attachment-kind]").setValue("other");
      await flushPromises();
      expect(fetchMock).toHaveBeenCalledWith("/api/org/meetings/half/attachments/f3", { method: "PATCH", body: { orgId: "org1", kind: "other" } });
      expect(w.get("[data-testid=meeting-minutes-missing]").text()).toContain("This meeting has no minutes");
      w.unmount();
    } finally {
      fetchMock.mockImplementation(real);
    }
  });
});

describe("meetings on a phone", () => {
  it("leads with the next meeting: when, where, RSVP count, the first five agenda items", async () => {
    const w = await mountPage();
    const next = w.get("[data-testid=next-meeting]");
    expect(next.text()).toContain("December board meeting");
    expect(next.text()).toContain("Clubhouse");
    expect(next.get("[data-testid=meeting-rsvp-count]").attributes("data-id")).toBe("m-next");
    const items = next.findAll("[data-testid=next-meeting-agenda] li").map((li) => li.text());
    expect(items).toEqual(["Budget", "Roof", "Pool", "Parking", "Pets"]);
    expect(next.text()).toContain("and 1 more");
    expect(next.find("[data-testid=next-meeting-remind]").exists()).toBe(true);
    w.unmount();
  });

  it("lists the rest as grouped rows, not the next meeting again, and no desk cards", async () => {
    const w = await mountPage();
    const titles = w.findAll("[data-testid=meeting-row]").map((r) => r.find(".type-card").text());
    expect(titles).toEqual(["Annual meeting"]);
    expect(w.find(".stagger-item").exists()).toBe(false);
    w.unmount();
    // Past and minutes is its own tab (package 2.5), without the next meeting.
    meetingsTab.value = "past";
    const past = await mountPage();
    expect(past.findAll("[data-testid=meeting-row]").map((r) => r.find(".type-card").text())).toEqual(["November board meeting"]);
    expect(past.find("[data-testid=next-meeting]").exists()).toBe(false);
    past.unmount();
  });

  it("a row opens its edit sheet, where the minutes are read-only with a way to read them on their page and Delete is offered", async () => {
    meetingsTab.value = "past";
    const w = await mountPage();
    await w.findAll("[data-testid=meeting-row]")[0]!.trigger("click");
    const sheet = w.get(".sheet");
    expect(sheet.attributes("data-title")).toBe("Edit meeting");
    const minutes = sheet.get("[data-testid=meeting-minutes-link]");
    expect(minutes.text()).toContain("Approved the budget.");
    expect(minutes.text()).toContain("Read the minutes");
    expect(minutes.find("textarea").exists()).toBe(false);
    expect(sheet.find("textarea").exists()).toBe(false);
    expect(sheet.find("[data-testid=meeting-delete-phone]").exists()).toBe(true);
    w.unmount();
  });

  it("Send reminder: the sheet names the audience and count; Send confirms with the count; Cancel sends nothing", async () => {
    const w = await mountPage();
    await w.get("[data-testid=next-meeting-remind]").trigger("click");
    await flushPromises();
    const sheet = w.get("[data-testid=meeting-reminder-sheet]");
    expect(sheet.get("[data-testid=meeting-reminder-to]").text()).toContain("Owners · 2 members");
    await sheet.trigger("submit");
    await flushPromises();
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(confirmMock.mock.calls[0]![0].title).toBe("Remind 2 members?");
    const remindCalls = fetchMock.mock.calls.filter((c) => c[0] === "/api/org/meetings/m-next/remind");
    expect(remindCalls.map((c) => c[1].body.dryRun)).toEqual([true]);
    w.unmount();
  });

  it("a confirmed reminder asks the meeting's remind route to send; the server picks who", async () => {
    confirmMock.mockResolvedValue(true);
    const w = await mountPage();
    await w.get("[data-testid=next-meeting-remind]").trigger("click");
    await flushPromises();
    await w.get("[data-testid=meeting-reminder-sheet]").trigger("submit");
    await flushPromises();
    const remindCalls = fetchMock.mock.calls.filter((c) => c[0] === "/api/org/meetings/m-next/remind");
    expect(remindCalls.map((c) => c[1])).toEqual([
      { method: "POST", body: { orgId: "org1", dryRun: true } },
      { method: "POST", body: { orgId: "org1", dryRun: false } },
    ]);
    w.unmount();
  });

  it("refused by the route (no Meetings area), the sheet says so and has no Send", async () => {
    mayRemind.value = false;
    const w = await mountPage();
    await w.get("[data-testid=next-meeting-remind]").trigger("click");
    await flushPromises();
    expect(w.get("[data-testid=meeting-reminder-blocked]").text()).toContain("needs the Meetings area");
    expect(w.find("[data-testid=meeting-reminder-send]").exists()).toBe(false);
    w.unmount();
  });
});

describe("meetings at the desk", () => {
  it("keeps its cards with Edit and Delete and the minutes field; the next meeting leads there too", async () => {
    phone.value = false;
    const up = await mountPage();
    expect(up.find("[data-testid=next-meeting]").exists()).toBe(true);
    expect(up.findAll("[data-testid=meeting-row]")).toHaveLength(0);
    expect(up.findAll(".stagger-item")).toHaveLength(1);
    up.unmount();
    meetingsTab.value = "past";
    const w = await mountPage();
    expect(w.findAll(".stagger-item")).toHaveLength(1);
    await w.get('[aria-label="Edit November board meeting"]').trigger("click");
    const sheet = w.get(".sheet");
    expect(sheet.find("[data-testid=meeting-minutes-phone]").exists()).toBe(false);
    // The agenda and the minutes are their own pages: the sheet has a way into each, not a field for either.
    expect(sheet.findAll("textarea")).toHaveLength(0);
    expect(sheet.get("[data-testid=meeting-write-minutes]").text()).toContain("Edit the minutes");
    expect(sheet.find("[data-testid=meeting-agenda-link]").exists()).toBe(true);
    expect(sheet.find("[data-testid=meeting-write-agenda]").exists() || sheet.find("[data-testid=meeting-agenda-link]").text().includes("Agenda")).toBe(true);
    expect(sheet.find("[data-testid=meeting-delete-phone]").exists()).toBe(false);
    w.unmount();
  });
});
