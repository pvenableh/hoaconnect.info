/**
 * A board motion on the meeting room's screen (docs/spec-decision-track.md,
 * slice 2, "In the meeting"). Everything drawn is what the screen route
 * answered: these tests give it that answer and look at what the room and a
 * director would see and press.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h, onBeforeUnmount, onMounted } from "vue";

vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("vue-sonner", () => ({ toast }));

import RoomMotion from "../../app/components/Meetings/RoomMotion.vue";

const passthrough = (tag: string) =>
  defineComponent({
    inheritAttrs: false,
    setup:
      (_, { slots, attrs }) =>
      () =>
        h(tag, attrs, slots.default?.()),
  });
const AppButton = defineComponent({
  inheritAttrs: false,
  props: { saving: Boolean, disabled: Boolean, variant: String, size: String, type: { type: String, default: "button" } },
  setup:
    (p, { slots, attrs }) =>
    () =>
      h("button", { ...attrs, type: p.type, "data-variant": p.variant }, slots.default?.()),
});
const AppStatusDot = defineComponent({
  inheritAttrs: false,
  props: ["tone", "label"],
  setup:
    (p, { attrs }) =>
    () =>
      h("span", { ...attrs, "data-tone": p.tone }, p.label),
});
const components = { AppButton, AppStatusDot, Icon: passthrough("i") };

const screen = (over: Record<string, unknown> = {}) => ({
  id: "ap1",
  motion: "Approve Option 2, Dark, at $18,400",
  method: "meeting_vote",
  status: "pending",
  option: { label: "Dark", cost: 18400, image: "/api/directus/assets/f1" },
  open: true,
  voted: 3,
  seats: 5,
  turnout: "3 of 5 directors have voted",
  roll: null,
  signedOff: null,
  note: null,
  viewer: { canVote: false, myVote: null },
  ...over,
});

let api: Record<string, ReturnType<typeof vi.fn>>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  api = { screen: vi.fn(), vote: vi.fn() };
  vi.stubGlobal("useBoardApprovals", () => api);
  vi.stubGlobal("useSaving", () => {
    let busy = false;
    return {
      active: {
        get value() {
          return busy;
        },
      },
      is: () => false,
      run: async (_k: string, fn: () => unknown) => {
        busy = true;
        try {
          return await fn();
        } finally {
          busy = false;
        }
      },
    };
  });
});
afterEach(() => vi.useRealTimers());

/** Lets the reads and the render settle; the 10 s timer is far off. */
const flushPromises = () => vi.advanceTimersByTimeAsync(1);

async function shown(...reads: unknown[]) {
  for (const r of reads) api.screen.mockResolvedValueOnce(r);
  const w = mount(RoomMotion, { props: { approvalId: "ap1" }, global: { components } });
  await flushPromises();
  return w;
}
const testid = (id: string) => `[data-testid=${id}]`;

describe("the motion on screen", () => {
  it("shows the motion, the option's image and cost, and the count; no buttons for someone without a seat", async () => {
    const w = await shown(screen());
    expect(w.get(testid("room-motion-text")).text()).toBe("Approve Option 2, Dark, at $18,400");
    expect(w.get(testid("room-motion-image")).attributes("src")).toContain("/api/directus/assets/f1");
    expect(w.get(testid("room-motion-cost")).text()).toBe("$18,400");
    expect(w.get(testid("room-motion-turnout")).text()).toBe("3 of 5 directors have voted");
    expect(w.get(testid("room-motion-status")).text()).toBe("Voting open");
    expect(w.find(testid("room-motion-mine")).exists()).toBe(false);
    expect(w.find(testid("room-motion-roll")).exists()).toBe(false);
    expect(api.screen).toHaveBeenCalledWith("ap1", true);
  });

  it("reads again every 10 s while open, without the image, and keeps the image shown", async () => {
    const w = await shown(screen(), screen({ voted: 4, turnout: "4 of 5 directors have voted", option: { label: "Dark", cost: 18400, image: null } }));
    await vi.advanceTimersByTimeAsync(10_000);
    await flushPromises();
    expect(api.screen).toHaveBeenLastCalledWith("ap1", false);
    expect(w.get(testid("room-motion-turnout")).text()).toBe("4 of 5 directors have voted");
    expect(w.find(testid("room-motion-image")).exists()).toBe(true);
  });

  it("a director votes from their own device and sees only their own vote", async () => {
    const w = await shown(
      screen({ viewer: { canVote: true, myVote: null } }),
      screen({ voted: 4, turnout: "4 of 5 directors have voted", viewer: { canVote: true, myVote: "yes" } })
    );
    api.vote.mockResolvedValue({});
    await w.get(testid("room-motion-yes")).trigger("click");
    await flushPromises();
    expect(api.vote).toHaveBeenCalledWith("ap1", "yes");
    expect(toast.success).toHaveBeenCalledWith("Your vote: Yes");
    expect(w.get(testid("room-motion-yes")).attributes("aria-pressed")).toBe("true");
    expect(w.get(testid("room-motion-no")).attributes("aria-pressed")).toBe("false");
    expect(w.get(testid("room-motion-turnout")).text()).toBe("4 of 5 directors have voted");
  });

  it("once decided: the result and the roll call by name, no count, no buttons, no more reads", async () => {
    const roll = {
      result: "Passed 3 to 1.",
      sentence: "",
      yes: ["Ann Lee", "Cy Chen", "Di Diaz"],
      no: ["Bo Park"],
      abstain: [],
      notVoting: ["Ed Ito"],
    };
    const w = await shown(screen({ status: "passed", open: false, roll, viewer: { canVote: false, myVote: "yes" } }));
    expect(w.get(testid("room-motion-result")).text()).toBe("Passed 3 to 1.");
    expect(w.get(testid("room-motion-roll-yes")).text()).toBe("Ann Lee, Cy Chen, Di Diaz");
    expect(w.get(testid("room-motion-roll-notVoting")).text()).toBe("Ed Ito");
    expect(w.find(testid("room-motion-roll-abstain")).exists()).toBe(false);
    expect(w.find(testid("room-motion-turnout")).exists()).toBe(false);
    expect(w.find(testid("room-motion-mine")).exists()).toBe(false);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(api.screen).toHaveBeenCalledTimes(1);
  });

  it("a sign-off says who signed it, with no count", async () => {
    const w = await shown(screen({ method: "sign_off", status: "passed", open: false, signedOff: "Approved by Avery Admin." }));
    expect(w.get(testid("room-motion-signed-off")).text()).toBe("Approved by Avery Admin.");
    expect(w.find(testid("room-motion-turnout")).exists()).toBe(false);
  });

  it("a vote that lands after the vote closed says so and reads the result", async () => {
    const w = await shown(
      screen({ viewer: { canVote: true, myVote: null } }),
      screen({
        status: "failed",
        open: false,
        roll: { result: "Failed 1 to 2.", sentence: "", yes: ["Ann Lee"], no: ["Bo Park", "Cy Chen"], abstain: [], notVoting: [] },
      })
    );
    api.vote.mockRejectedValue(
      Object.assign(new Error("closed"), {
        data: { statusMessage: "The vote closed before yours landed. It was not counted.", data: { reason: "closed" } },
      })
    );
    await w.get(testid("room-motion-no")).trigger("click");
    await flushPromises();
    expect(toast.error).toHaveBeenCalled();
    expect(w.get(testid("room-motion-result")).text()).toBe("Failed 1 to 2.");
  });
});
