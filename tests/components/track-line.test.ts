/** TrackLine draws trackOf's five stops; "Where things stand" lists what is unfinished. */
import { describe, expect, it, vi } from "vitest";
import { flushPromises, mount, RouterLinkStub } from "@vue/test-utils";
import { computed, defineComponent, h, onMounted, ref } from "vue";

vi.stubGlobal("computed", computed);
vi.stubGlobal("ref", ref);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("useTrackHref", () => (r: any) => `/demo/${r.kind}/${r.id}`);
vi.stubGlobal("useRoute", () => ({ params: { slug: "demo" } }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => `/demo${p}` }));
vi.stubGlobal("usePresentationsBase", () => ({ meetings: () => "/meetings" }));
const modules = ref<Record<string, boolean>>({});
vi.stubGlobal("useModules", () => ({ isEnabled: (k: string) => modules.value[k] !== false }));

const facts = {
  idea: { id: "i1", title: "Lobby rug", status: "voting", dateCreated: "2026-11-02T12:00:00Z" },
  decision: { id: "d1", title: "Which rug?", status: "open", closesAt: null, turnout: "3 people have voted", outcome: null },
};
const tracks = Array.from({ length: 6 }, (_, i) => ({ idea: { id: `i${i}`, title: `Idea ${i}`, status: "submitted", dateCreated: null } }));
vi.stubGlobal("$fetch", vi.fn(async () => ({ tracks })));

const { default: TrackLine } = await import("../../app/components/track/TrackLine.vue");
const { default: Where } = await import("../../app/components/track/WhereThingsStand.vue");

describe("TrackLine", () => {
  it("five stops, the current one marked, each with its sentence", () => {
    const w = mount(TrackLine, { props: { facts, here: "idea" }, global: { components: { NuxtLink: RouterLinkStub } } });
    const stops = w.findAll("[data-stage]");
    expect(stops.map((s) => s.attributes("data-state"))).toEqual(["done", "done", "current", "ahead", "ahead"]);
    expect(w.get("[aria-current=step]").text()).toContain("Voting is open. 3 people have voted.");
    expect(stops.every((s) => s.get("p").text().length > 0)).toBe(true);
    // The page's own record is not a link; the decision is.
    expect(stops[0]!.findComponent(RouterLinkStub).exists()).toBe(false);
    expect(stops[2]!.getComponent(RouterLinkStub).props("to")).toBe("/demo/decision/d1");
  });

  it("links the minutes from the Board stop when it was told the meeting", () => {
    const approval = { id: "a1", status: "passed", method: "meeting_vote", yes: 4, no: 1, decidedAt: null, decidedByName: null, meeting: { id: "m1", title: "Board meeting", date: null } };
    const closed = { ...facts, decision: { ...facts.decision, status: "closed", outcome: { outcome: "chosen", sentence: "Option 2 was chosen" } } };
    const w = mount(TrackLine, { props: { facts: { ...closed, approval }, here: "decision" }, global: { components: { NuxtLink: RouterLinkStub } } });
    const link = w.get("[data-stage=board] [data-testid=track-minutes]");
    expect(link.text()).toBe("The minutes");
    expect(w.get("[data-stage=board]").findAllComponents(RouterLinkStub).at(-1)!.props("to")).toBe("/demo/meetings/m1/minutes");
    // A member is not told the meeting's id: no link.
    const member = { ...approval, meeting: { title: "Board meeting", date: null } };
    const m = mount(TrackLine, { props: { facts: { ...closed, approval: member }, here: "decision" }, global: { components: { NuxtLink: RouterLinkStub } } });
    expect(m.find("[data-testid=track-minutes]").exists()).toBe(false);
  });

  it("draws nothing for a project with no track", () => {
    const w = mount(TrackLine, { props: { facts: { project: { id: "p", title: "Roof", status: "active" } } } });
    expect(w.find("[data-testid=track-line]").exists()).toBe(false);
  });
});

describe("Where things stand", () => {
  const Row = defineComponent({ props: ["title", "meta", "to"], setup: (p) => () => h("a", { href: p.to }, `${p.title} | ${p.meta}`) });
  const pass = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
  const Button = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) });

  it("five tracks, then the rest on request, each linking to its furthest record", async () => {
    const w = mount(Where, { global: { components: { AppGroupedList: pass, AppGroupedRow: Row, AppButton: Button, NuxtLink: RouterLinkStub } } });
    await flushPromises();
    expect(w.findAll("[data-testid=where-row]")).toHaveLength(5);
    expect(w.get("[data-testid=where-row] a").attributes("href")).toBe("/demo/idea/i0");
    expect(w.get("[data-testid=where-row]").text()).toContain("Idea 0 | Idea · Shared.");
    await w.get("[data-testid=where-toggle]").trigger("click");
    expect(w.findAll("[data-testid=where-row]")).toHaveLength(6);
  });

  it("leaves out tracks waiting at a stage the community switched off, and reads nothing with both off", async () => {
    const global = { components: { AppGroupedList: pass, AppGroupedRow: Row, AppButton: Button, NuxtLink: RouterLinkStub } };
    modules.value = { ideas: false };
    const w = mount(Where, { global });
    await flushPromises();
    expect(w.findAll("[data-testid=where-row]")).toHaveLength(0);
    modules.value = { ideas: false, polls: false };
    const fetch = vi.mocked($fetch as any);
    fetch.mockClear();
    mount(Where, { global });
    await flushPromises();
    expect(fetch).not.toHaveBeenCalled();
    modules.value = {};
  });
});
