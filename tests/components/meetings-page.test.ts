/**
 * Meetings (docs/plan-ux-rollout.md W1.6): upcoming and past meetings are
 * grouped by month, each upcoming row carries RSVP, which opens the home's
 * "Are you coming?" sheet around HomeRsvp; the meeting opens in a sheet.
 */
import { describe, it, expect, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, ref, Suspense } from "vue";
import MeetingsPage from "../../app/components/pages/MeetingsPage.vue";

const year = new Date().getFullYear();
const meetings = [
  { id: "m1", title: "Board meeting", type: "board", meeting_date: `${year + 1}-01-14T18:00:00`, location: "Lobby", status: "scheduled" },
  { id: "m2", title: "Annual meeting", type: "annual", meeting_date: `${year + 1}-02-04T18:00:00`, status: "scheduled" },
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
        AppBottomSheet, HomeRsvp, AppButton, Icon: pass("i"), AppEmptyState: pass(), NuxtLink: pass("a"),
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
