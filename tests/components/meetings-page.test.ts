/**
 * Meetings (docs/plan-ux-rollout.md W1.6): upcoming and past meetings are
 * grouped by month, each upcoming row carries RSVP, which opens the home's
 * "Are you coming?" sheet around HomeRsvp; the meeting opens in a sheet.
 */
import { describe, it, expect, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref, Suspense } from "vue";
import MeetingsPage from "../../app/components/pages/MeetingsPage.vue";
import MeetingPaperView from "../../app/components/MeetingPaperView.vue";
import MeetingPaperItems from "../../app/components/MeetingPaperItems.vue";

const year = new Date().getFullYear();
const meetings = [
  { id: "m1", title: "Board meeting", type: "board", meeting_date: `${year + 1}-01-14T18:00:00`, location: "Lobby", status: "scheduled" },
  { id: "m2", title: "Annual meeting", type: "annual", meeting_date: `${year + 1}-02-04T18:00:00`, status: "scheduled", agenda: "Call to order\nAdjourn" },
  { id: "m0", title: "Old meeting", type: "board", meeting_date: `${year - 1}-11-23T18:00:00`, status: "completed", minutes: "Done" },
];

vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("usePresentationsBase", () => ({ viewer: (id: string) => `/presentations/${id}` }));
vi.stubGlobal("useSelectedOrg", async () => ({ currentOrg: ref({ organization: { name: "Demo" } }), selectedOrgId: ref("org1") }));
vi.stubGlobal("useAsyncData", async () => ({ data: ref(meetings), status: ref("success") }));
vi.stubGlobal("useMarkItemRead", () => {});

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppBottomSheet = defineComponent({
  props: ["open", "title"],
  setup: (p, { slots }) => () => (p.open ? h("section", { class: "sheet", "data-title": p.title }, slots.default?.()) : null),
});
const HomeRsvp = defineComponent({ props: ["meetingId"], setup: (p) => () => h("div", { class: "rsvp", "data-meeting": p.meetingId }) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) });

async function mountPage() {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(MeetingsPage) }) }), {
    global: {
      components: {
        PageContainer: pass(), AppPageHeader: pass("header"), AppGroupedList: defineComponent({ props: ["as"], setup: (p, { slots }) => () => h(p.as ?? "div", slots.default?.()) }),
        AppBottomSheet, HomeRsvp, AppButton, Icon: pass("i"), AppEmptyState: pass(), NuxtLink: pass("a"), MeetingPaperView, MeetingPaperItems,
      },
    },
  });
  await flushPromises();
  return w;
}

describe("MeetingsPage", () => {
  it("groups upcoming and past meetings by month", async () => {
    const w = await mountPage();
    const months = w.findAll("[data-testid=meetings-month]").map((m) => m.text());
    expect(months).toEqual([`January ${year + 1}`, `February ${year + 1}`, `November ${year - 1}`]);
    expect(w.get("[data-testid=meetings-upcoming]").findAll("li")).toHaveLength(2);
    expect(w.get("[data-testid=meetings-past]").text()).toContain("Minutes");
  });

  it("RSVP opens the home's sheet for that meeting, and a row opens the meeting", async () => {
    const w = await mountPage();
    expect(w.find(".rsvp").exists()).toBe(false);
    await w.findAll("[data-testid=meeting-rsvp]")[1]!.trigger("click");
    const sheet = w.get(".sheet[data-title='Are you coming?']");
    expect(sheet.get(".rsvp").attributes("data-meeting")).toBe("m2");

    await w.get(".meeting-row__open").trigger("click");
    expect(w.get("[data-testid=meeting-detail]").exists()).toBe(true);
    expect(w.get("[data-testid=meeting-detail-rsvp] .rsvp").attributes("data-meeting")).toBe("m1");
  });
});

describe("MeetingsPage papers", () => {
  const post = [
    { id: "s", type: "section", title: "Business" },
    { id: "i1", type: "item", text: "Reserves", children: [{ id: "i1a", type: "item", text: "Findings", children: [] }] },
  ];
  const draft = [{ id: "d1", type: "item", text: "UNPOSTED EDIT", children: [] }];
  const memberAnswer = { kind: "agenda", paper: { status: "posted", blocks: post, posted_at: "2027-01-01", revised_at: "2027-01-12", approved_at: null } };
  const workAnswer = {
    kind: "agenda",
    seed: [],
    paper: { id: "p", status: "posted", blocks: draft, posted_blocks: post, posted_at: "2027-01-01", revised_at: null, approved_at: null, approved_at_meeting: null, date_updated: null, has_changes: true },
  };
  const none = { kind: "agenda", paper: null };

  async function open(index: number, answer: (url: string) => unknown) {
    const fetchMock = vi.fn(async (url: string) => answer(url));
    vi.stubGlobal("$fetch", fetchMock);
    const w = await mountPage();
    expect(fetchMock).not.toHaveBeenCalled(); // nothing is read for the list
    await w.findAll(".meeting-row__open")[index]!.trigger("click");
    await flushPromises();
    return { w, fetchMock };
  }

  it("draws a posted agenda from its blocks, with Revised and its date", async () => {
    const { w, fetchMock } = await open(0, () => memberAnswer);
    const agenda = w.get("[data-testid=meeting-agenda]");
    expect(agenda.find("[data-testid=meeting-paper]").exists()).toBe(true);
    expect(agenda.findAll("[data-testid=paper-item-label]").map((l) => l.text())).toEqual(["1.", "a."]);
    expect(agenda.get("[data-testid=paper-revised]").text()).toMatch(/^Revised Jan 12, \d{4}$/);
    // m1 is still ahead: its agenda only, no minutes read.
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(["/api/org/meetings/m1/papers/agenda"]);
  });

  it("shows someone with meetings work the posted version, never the draft", async () => {
    const { w } = await open(0, () => workAnswer);
    expect(w.get("[data-testid=meeting-agenda]").text()).toContain("Reserves");
    expect(w.text()).not.toContain("UNPOSTED EDIT");
  });

  it("a past meeting reads its minutes too and draws them", async () => {
    const minutes = { kind: "minutes", paper: { status: "posted", blocks: post, posted_at: null, revised_at: null, approved_at: null } };
    const { w, fetchMock } = await open(2, (url) => (url.endsWith("/minutes") ? minutes : none));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const m = w.get("[data-testid=meeting-minutes]");
    expect(m.find("[data-testid=meeting-paper]").exists()).toBe(true);
    expect(m.get("[data-testid=paper-approval]").text()).toBe("Draft minutes, not yet approved");
  });

  it("old text and no paper keeps showing the text", async () => {
    const { w } = await open(1, () => none);
    const agenda = w.get("[data-testid=meeting-agenda]");
    expect(agenda.find("[data-testid=meeting-paper]").exists()).toBe(false);
    expect(agenda.findAll("li").map((l) => l.text())).toEqual(["Call to order", "Adjourn"]);
  });

  it("old minutes text shows when a past meeting has no paper", async () => {
    const { w } = await open(2, () => none);
    expect(w.get("[data-testid=meeting-minutes]").text()).toContain("Done");
    expect(w.find("[data-testid=meeting-paper]").exists()).toBe(false);
  });

  it("a failed read falls back to the text rather than an error", async () => {
    const { w } = await open(1, () => {
      throw new Error("500");
    });
    expect(w.get("[data-testid=meeting-agenda]").text()).toContain("Call to order");
  });

  it("neither a paper nor text shows no agenda or minutes", async () => {
    const { w } = await open(0, () => none);
    expect(w.get("[data-testid=meeting-detail]").exists()).toBe(true);
    expect(w.find("[data-testid=meeting-agenda]").exists()).toBe(false);
    expect(w.find("[data-testid=meeting-minutes]").exists()).toBe(false);
  });
});
