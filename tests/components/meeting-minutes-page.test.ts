/**
 * The minutes page on a phone (docs/spec-meeting-papers.md): read-only, with the
 * quorum the meeting has recorded, since a board seat may approve from here.
 */
import { describe, it, expect, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, h, onMounted, ref, Suspense } from "vue";
import MeetingMinutesPage from "../../app/components/pages/MeetingMinutesPage.vue";
import MeetingPaperView from "../../app/components/MeetingPaperView.vue";
import MeetingPaperItems from "../../app/components/MeetingPaperItems.vue";
import { EmptyStandIn, PageHeaderStandIn, StatusDotStandIn } from "../helpers/stand-ins";

const meeting = ref<Record<string, unknown>>({ id: "m1", title: "Board meeting", quorum: "met" });
const blocks = [{ id: "p", type: "paragraph", text: "The meeting opened at 7." }];
const paper = ref<Record<string, unknown>>({ status: "posted", posted_blocks: blocks, posted_at: "2026-12-11T00:00:00Z" });
const maySign = ref(false);
const hasUnposted = ref(false);
const idle = { run: async (_k: string, fn: () => unknown) => fn(), is: () => false, root: () => {} };

const editors = ref<{ id: string; name: string; avatar: string | null }[]>([]);
const presenceCalls: unknown[][] = [];
vi.stubGlobal("useEditingPresence", (...a: unknown[]) => (presenceCalls.push(a), { others: editors }));
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("useConfirm", () => ({ confirm: async () => true }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => p }));
vi.stubGlobal("usePresentationsBase", () => ({ meetings: () => "/admin/meetings" }));
vi.stubGlobal("useSelectedOrg", async () => ({ selectedOrgId: ref("org1") }));
const phone = ref(true);
vi.stubGlobal("usePhoneLayout", () => phone);
vi.stubGlobal("$fetch", async () => ({ paper: null, seed: [] }));
vi.stubGlobal("useMeetingPaper", () => ({
  saving: idle, posting: idle, approving: idle, signing: idle, sign: async () => true, reloadSigning: async () => {}, signature: ref(null), maySign, signPlanMessage: ref(null), loaded: ref(true), loadError: ref(""), meeting, members: ref([]), allMeetings: ref([]),
  paper, hasUnposted, mayApprove: ref(true), blocks: ref(blocks), origin: ref("blank"),
  conflict: ref(null), dirty: ref(false), showPost: ref(false), sendNotice: ref(false), notice: ref(null), revising: computed(() => true),
  published: computed(() => true), empty: computed(() => false), canPost: computed(() => true), statusLine: computed(() => "Posted Dec 11"),
}));

const pass = (tag = "div") => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });

async function mountPage() {
  const w = mount(defineComponent({ setup: () => () => h(Suspense, null, { default: () => h(MeetingMinutesPage, { meetingId: "m1" }) }) }), {
    global: {
      components: { PageContainer: pass(), AppPageHeader: PageHeaderStandIn, AppEmptyState: EmptyStandIn, AppStatusDot: StatusDotStandIn, AppButton: pass("button"), Icon: pass("i"), AppDeskOnly: pass(), AppEditingPresence: defineComponent({ props: { others: { type: Array, default: () => [] } }, setup: (p: any) => () => h("p", { "data-testid": "presence" }, p.others.map((o: any) => o.name).join(", ")) }), MeetingPaperView, MeetingPaperItems },
      stubs: { MeetingPaperApproveSheet: true, MeetingPaperSignSheet: true, MeetingPaperPostSheet: true },
    },
  });
  await flushPromises();
  return w;
}

describe("the minutes page on a phone", () => {
  it.each([["met", "Quorum present"], ["not_met", "No quorum"]])("shows the recorded quorum (%s) where the minutes are approved", async (value, text) => {
    meeting.value = { ...meeting.value, quorum: value };
    const w = await mountPage();
    expect(w.get("[data-testid=minutes-approve]").exists()).toBe(true);
    expect(w.get("[data-testid=paper-quorum]").text()).toBe(text);
  });

  it("says nothing about a quorum nobody recorded", async () => {
    meeting.value = { ...meeting.value, quorum: null };
    const w = await mountPage();
    expect(w.get("[data-testid=meeting-paper]").text()).toContain("The meeting opened at 7.");
    expect(w.find("[data-testid=paper-quorum]").exists()).toBe(false);
  });
});

describe("signing from the minutes page", () => {
  it("offers Sign only while the page shows the approved version, not changes nobody has posted", async () => {
    paper.value = { ...paper.value, status: "approved", approved_at: "2026-12-12" };
    maySign.value = true;
    let w = await mountPage();
    expect(w.find("[data-testid=minutes-sign]").exists()).toBe(true);
    expect(w.find("[data-testid=minutes-sign-unposted]").exists()).toBe(false);
    hasUnposted.value = true;
    w = await mountPage();
    expect(w.find("[data-testid=minutes-sign]").exists()).toBe(false);
    expect(w.get("[data-testid=minutes-sign-unposted]").text()).toContain("aren't posted");
  });
});

describe("editing presence on the minutes page", () => {
  it("is asked for this paper and shows the other editor", async () => {
    phone.value = false;
    editors.value = [{ id: "u2", name: "Dana Lee", avatar: null }];
    presenceCalls.length = 0;
    const w = await mountPage();
    expect(presenceCalls[0]?.slice(0, 2)).toEqual(["hoa_meeting_papers", "m1:minutes"]);
    expect(w.find("[data-testid=paper-editing-presence]").text()).toBe("Dana Lee");
    editors.value = [];
    phone.value = true;
  });
});
