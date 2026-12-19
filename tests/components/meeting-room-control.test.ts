/**
 * Start and Join on a meeting (package 2.5, spec §7 point 2): for an admin or a seated board member only; a live
 * room shows Live and Join, otherwise a startable meeting shows Start meeting. Anyone else sees nothing.
 */
import { describe, it, expect, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";
import { roomForMeeting } from "#core/shared/meetings/room";
import RoomControl from "../../app/components/Meetings/RoomControl.vue";

const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) });
const Icon = defineComponent({ setup: () => () => h("i") });

function rooms(o: { canRun: boolean; live?: any[] }) {
  const live = ref(o.live ?? []);
  return {
    canRun: ref(o.canRun),
    live,
    roomOf: (id: string) => roomForMeeting(live.value, id),
    starting: ref<string | null>(null),
    start: vi.fn(),
    join: vi.fn(),
  } as any;
}
const meeting = { id: "m1", title: "March board meeting" };
const mountControl = (r: any, startable = true) => mount(RoomControl, { props: { rooms: r, meeting, startable }, global: { components: { AppButton, Icon } } });

describe("MeetingsRoomControl", () => {
  it("shows nothing to someone who is neither an admin nor a seat, live room or not", () => {
    expect(mountControl(rooms({ canRun: false })).find("[data-testid=meeting-room-control]").exists()).toBe(false);
    const live = rooms({ canRun: false, live: [{ id: "s1", status: "live", entityType: "meeting", entityId: "m1" }] });
    expect(mountControl(live).find("[data-testid=meeting-join]").exists()).toBe(false);
  });

  it("offers Start meeting to an admin or seat, and starts THIS meeting", async () => {
    const r = rooms({ canRun: true });
    const w = mountControl(r);
    expect(w.find("[data-testid=meeting-join]").exists()).toBe(false);
    await w.get("[data-testid=meeting-start]").trigger("click");
    expect(r.start).toHaveBeenCalledWith(meeting);
  });

  it("offers Join, not Start, while the meeting's room is live", async () => {
    const r = rooms({ canRun: true, live: [{ id: "s7", status: "live", entityType: "meeting", entityId: "m1" }] });
    const w = mountControl(r);
    expect(w.find("[data-testid=meeting-live]").exists()).toBe(true);
    expect(w.find("[data-testid=meeting-start]").exists()).toBe(false);
    await w.get("[data-testid=meeting-join]").trigger("click");
    expect(r.join).toHaveBeenCalledWith("s7");
  });

  it("a meeting that may not start shows nothing until a room is live", () => {
    expect(mountControl(rooms({ canRun: true }), false).find("[data-testid=meeting-room-control]").exists()).toBe(false);
  });
});
