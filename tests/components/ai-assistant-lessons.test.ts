/**
 * Account › Assistant › Lessons from your decisions: each lesson in plain words
 * with Forget, a plain empty state, and nothing for a person who may not use the
 * assistant. A failed read is an empty list, never an error toast.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { computed, onMounted, ref } from "vue";
import { openScreen } from "../helpers/saving-page";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
const { toast } = await import("vue-sonner");

let allowed = true;
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("ref", ref);
vi.stubGlobal("computed", computed);
vi.stubGlobal("useAiAccess", () => ({ can: () => allowed }));
vi.stubGlobal("useState", (_k: string, init: () => unknown) => ({ value: init() ?? "org-home" }));
const fetchMock = vi.fn();
vi.stubGlobal("$fetch", fetchMock);

const { default: Lessons } = await import("../../app/components/Account/AssistantLessons.vue");
const LESSONS = [
  { id: "skip:notify_board:not_needed", text: "You skipped 3 of the last 4 'Notify the board' proposals as not needed." },
  { id: "edit:schedule_meeting:meeting_date", text: "You usually change the time on a scheduled meeting." },
];
const mount = () => openScreen(Lessons, {}, { AppGroupedList: { props: ["empty", "emptyTitle", "emptyDescription"], template: "<ul><li v-if='empty' data-empty>{{ emptyTitle }}</li><slot v-else /></ul>" } });

beforeEach(() => {
  document.body.innerHTML = "";
  allowed = true;
  fetchMock.mockReset();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
});

describe("Lessons from your decisions", () => {
  it("shows each lesson's text with a Forget button", async () => {
    fetchMock.mockResolvedValueOnce({ lessons: LESSONS });
    const { w } = await mount();
    expect(w.text()).toContain("Lessons from your decisions");
    expect(w.findAll("[data-lesson]")).toHaveLength(2);
    expect(w.text()).toContain("You usually change the time on a scheduled meeting.");
    expect(w.findAll("[data-forget]")).toHaveLength(2);
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ query: { orgId: "org-home" } });
  });

  it("forgets one and drops it from the list", async () => {
    fetchMock.mockResolvedValueOnce({ lessons: LESSONS }).mockResolvedValueOnce({ forgotten: true });
    const { w } = await mount();
    await w.find("[data-forget]").trigger("click");
    await flushPromises();
    expect(fetchMock.mock.calls[1]![0]).toBe("/api/ai/lessons/skip%3Anotify_board%3Anot_needed");
    expect(fetchMock.mock.calls[1]![1]).toMatchObject({ method: "DELETE" });
    expect(w.findAll("[data-lesson]")).toHaveLength(1);
    expect(toast.success).toHaveBeenCalledWith("Forgotten");
  });

  it("keeps the lesson and says so when forgetting fails", async () => {
    fetchMock.mockResolvedValueOnce({ lessons: LESSONS }).mockRejectedValueOnce(new Error("down"));
    const { w } = await mount();
    await w.find("[data-forget]").trigger("click");
    await flushPromises();
    expect(w.findAll("[data-lesson]")).toHaveLength(2);
    expect(toast.error).toHaveBeenCalled();
  });

  it("says plainly there is nothing yet, including when the read fails", async () => {
    fetchMock.mockRejectedValueOnce(new Error("403"));
    const { w } = await mount();
    expect(w.find("[data-empty]").text()).toBe("Nothing yet");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("is absent for a person who may not use the assistant", async () => {
    allowed = false;
    const { w } = await mount();
    expect(w.find("[data-testid=account-lessons]").exists()).toBe(false);
  });
});
