/**
 * The board's pipeline (docs/spec-decision-track.md, "Slice 3"): a column per
 * stage, a card per track, and a drag or a button that does the real step
 * through the existing routes. A refused drag says why on the card.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h } from "vue";
import type { TrackFacts } from "../../core/shared/track/stage";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("vue-sonner", () => ({ toast }));

import Pipeline from "../../app/components/track/Pipeline.vue";
import AppDropTarget from "../../app/components/App/DropTarget.vue";

const MIME = "application/x-track-card";
const passthrough = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
const AppButton = defineComponent({
  inheritAttrs: false,
  props: { saving: Boolean, disabled: Boolean, variant: String, size: String, savingLabel: String, type: { type: String, default: "button" } },
  setup: (p, { slots, attrs }) => () => h("button", { ...attrs, type: p.type, disabled: p.disabled || undefined }, slots.default?.()),
});
const NuxtLink = defineComponent({ props: ["to"], setup: (p, { slots }) => () => h("a", { href: p.to }, slots.default?.()) });
const AppBottomSheet = defineComponent({
  props: ["open", "title"],
  setup: (p, { slots }) => () => (p.open ? h("section", { "data-sheet": p.title }, [h("h2", p.title), slots.default?.(), slots.footer?.()]) : null),
});
const Preflight = defineComponent({ props: ["preflight", "audience", "untilClosed"], setup: (p) => () => h("div", { "data-testid": "preflight" }, `${p.preflight.ok ? "ok" : p.preflight.sentence} | ${p.audience}`) });
const Handoff = defineComponent({ props: ["open", "approvalId"], setup: (p) => () => h("div", { "data-testid": "handoff", "data-open": String(p.open), "data-approval": p.approvalId }) });
const components = { AppButton, NuxtLink, AppBottomSheet, AppDropTarget, Icon: passthrough("i"), DecisionsOpenPreflight: Preflight, DecisionsProjectHandoffSheet: Handoff };

const chosen = { outcome: "chosen", sentence: "Option 2 was chosen" };
const facts: TrackFacts[] = [
  { idea: { id: "i1", title: "Lobby rug", status: "submitted", dateCreated: null } },
  { idea: { id: "i2", title: "Bike room", status: "submitted", dateCreated: null }, decision: { id: "d2", title: "Which racks?", status: "draft", closesAt: null, turnout: null, outcome: null, kind: "ballot", audience: "owners" } },
  { decision: { id: "d3", title: "Pool hours", status: "open", closesAt: "2027-01-31T12:00:00Z", turnout: null, outcome: null } },
  {
    decision: { id: "d4", title: "Roof", status: "closed", closesAt: null, turnout: null, outcome: chosen },
    approval: { id: "a4", status: "passed", method: "sign_off", yes: 0, no: 0, decidedAt: null, decidedByName: null, meeting: null },
  },
];

let ideas: { putToVote: ReturnType<typeof vi.fn> };
let polls: { openDecision: ReturnType<typeof vi.fn> };
const ON = { ideas: true, polls: true };

beforeEach(() => {
  vi.clearAllMocks();
  ideas = { putToVote: vi.fn(async () => ({ id: "dnew", kind: "poll", status: "draft", ideaId: "i1" })) };
  polls = { openDecision: vi.fn() };
  vi.stubGlobal("useIdeas", () => ideas);
  vi.stubGlobal("usePolls", () => polls);
  vi.stubGlobal("useTrackHref", () => (r: any) => `/demo/${r.kind}/${r.id}`);
  vi.stubGlobal("useDecisionsBase", () => ({ editor: (id: string) => `/admin/polls/${id}` }));
  vi.stubGlobal("useOrgNavigation", () => ({ navigateToOrg: vi.fn() }));
});

const mountIt = (features = ON) => mount(Pipeline, { props: { facts, features }, global: { components }, attachTo: document.body });
const card = (w: ReturnType<typeof mountIt>, key: string) => w.get(`[data-card="${key}"]`);
async function drop(w: ReturnType<typeof mountIt>, key: string, column: string) {
  const dataTransfer = { types: [MIME], files: [], getData: (t: string) => (t === MIME ? key : ""), setData: vi.fn(), dropEffect: "move" };
  await card(w, key).trigger("dragstart", { dataTransfer });
  await w.get(`[data-column="${column}"]`).trigger("drop", { dataTransfer });
  await flushPromises();
}

describe("TrackPipeline", () => {
  it("a column per stage, a card per track, each in the stage it waits on", () => {
    const w = mountIt();
    const cols = w.findAll("[data-column]").map((c) => c.attributes("data-column"));
    expect(cols).toEqual(["idea", "discussion", "vote", "board", "project"]);
    expect(w.get('[data-column="idea"]').text()).toContain("Lobby rug");
    expect(w.get('[data-column="discussion"]').text()).toContain("Which racks?");
    expect(w.get('[data-column="vote"]').text()).toContain("Pool hours");
    expect(w.get('[data-column="board"]').text()).toContain("Roof");
    expect(w.get('[data-column="project"]').text()).toContain("No project is under way.");
  });

  it("drops the Idea column when ideas are switched off", () => {
    const w = mountIt({ ideas: false, polls: true });
    expect(w.find('[data-column="idea"]').exists()).toBe(false);
    expect(w.find('[data-card="idea:i1"]').exists()).toBe(false);
  });

  it("dragging an idea to Discussion asks poll or ballot, then makes the draft", async () => {
    const w = mountIt();
    await drop(w, "idea:i1", "discussion");
    expect(w.find('[data-testid="pipeline-kind"]').exists()).toBe(true);
    await w.get('[data-testid="pipeline-kind-ballot"]').trigger("click");
    await flushPromises();
    expect(ideas.putToVote).toHaveBeenCalledWith("i1", "ballot");
    expect(w.emitted("changed")).toHaveLength(1);
    expect(toast.success).toHaveBeenCalled();
  });

  it("the button does the same as the drag", async () => {
    const w = mountIt();
    const button = card(w, "idea:i1").get('[data-testid="pipeline-step"]');
    expect(button.text()).toContain("Put to a vote");
    await button.trigger("click");
    expect(w.find('[data-testid="pipeline-kind"]').exists()).toBe(true);
  });

  it("dragging a draft to Vote shows the preflight, and opens only on confirm", async () => {
    polls.openDecision.mockResolvedValueOnce({ opened: false, preflight: { kind: "ballot", ok: true, options: 3 } });
    polls.openDecision.mockResolvedValueOnce({ opened: true, preflight: { kind: "ballot", ok: true, options: 3 } });
    const w = mountIt();
    await drop(w, "idea:i2", "vote");
    expect(polls.openDecision).toHaveBeenCalledWith("d2", false);
    expect(w.get('[data-testid="preflight"]').text()).toBe("ok | owners");
    expect(w.get('[data-testid="pipeline-open-confirm"]').text()).toBe("Open ballot");
    await w.get('[data-testid="pipeline-open-confirm"]').trigger("click");
    await flushPromises();
    expect(polls.openDecision).toHaveBeenLastCalledWith("d2", true);
    expect(w.emitted("changed")).toHaveLength(1);
  });

  it("a refused preflight cannot be confirmed", async () => {
    polls.openDecision.mockResolvedValueOnce({ opened: false, preflight: { kind: "ballot", ok: false, reason: "options", sentence: "A decision needs at least 2 options before it opens.", units: [] } });
    const w = mountIt();
    await card(w, "idea:i2").get('[data-testid="pipeline-step"]').trigger("click");
    await flushPromises();
    expect(w.get('[data-testid="preflight"]').text()).toContain("at least 2 options");
    expect(w.get('[data-testid="pipeline-open-confirm"]').attributes("disabled")).toBeDefined();
  });

  it("a vote dragged to Board stays and says when it closes", async () => {
    const w = mountIt();
    expect(card(w, "decision:d3").find('[data-testid="pipeline-step"]').exists()).toBe(false);
    await drop(w, "decision:d3", "board");
    expect(card(w, "decision:d3").get('[data-testid="pipeline-refused"]').text()).toBe("Voting closes on January 31, 2027. It moves to Board by itself once it closes.");
    expect(w.get('[data-column="vote"]').find('[data-card="decision:d3"]').exists()).toBe(true);
    expect(polls.openDecision).not.toHaveBeenCalled();
  });

  it("a skip or a step back is refused in one sentence", async () => {
    const w = mountIt();
    await drop(w, "idea:i1", "board");
    expect(card(w, "idea:i1").get('[data-testid="pipeline-refused"]').text()).toBe("One stage at a time: Discussion comes next.");
    await drop(w, "decision:d4", "idea");
    expect(card(w, "decision:d4").get('[data-testid="pipeline-refused"]').text()).toBe("A card can't go back to Idea. Change it on its own page.");
    expect(ideas.putToVote).not.toHaveBeenCalled();
  });

  it("dragging an approved card to Project opens the hand-off sheet", async () => {
    const w = mountIt();
    expect(w.find('[data-testid="handoff"]').exists()).toBe(false);
    await drop(w, "decision:d4", "project");
    expect(w.get('[data-testid="handoff"]').attributes()).toMatchObject({ "data-open": "true", "data-approval": "a4" });
  });
});
