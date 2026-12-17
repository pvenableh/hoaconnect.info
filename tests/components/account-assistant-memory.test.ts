/**
 * Account › Assistant › What the assistant remembers (docs/plan-ai-companion.md
 * §3.2): two grouped lists, Forget where allowed, "Learned overnight", the
 * management sentence, the person's own switch, and the off state that keeps the
 * list and Forget working. No model is called.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { onMounted, ref, watch } from "vue";
import { openScreen } from "../helpers/saving-page";
import { useAiMemory } from "#core/app/composables/useAiMemory";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
const { toast } = await import("vue-sonner");

let allowed = true;
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("watch", watch);
vi.stubGlobal("useState", () => ref("org-home"));
vi.stubGlobal("useAiAccess", () => ({ can: () => allowed }));
vi.stubGlobal("useAiMemory", useAiMemory);
const fetchMock = vi.fn();
vi.stubGlobal("$fetch", (...a: unknown[]) => fetchMock(...a));

const { default: Memory } = await import("../../app/components/Account/AssistantMemory.vue");
const item = (o: Record<string, unknown>) => ({
  id: "1", scope: "board", kind: "fact", text: "x", aboutType: null, aboutLabel: null, money: false, taughtBy: null,
  learnedVia: "chat", reviewedAt: null, date: null, canForget: true, canKeep: false, canShare: false, ...o,
});
const listing = (o: Record<string, unknown> = {}) => ({
  managementReads: true,
  switches: { community: true, person: true },
  canSwitchCommunity: false,
  board: [
    item({ id: "1", text: "The pool opens May 1.", aboutLabel: "Pool", taughtBy: "Dana Lee" }),
    item({ id: "2", text: "Quote is in the minutes.", canForget: false }),
    item({ id: "4", text: "Roof bids close in June.", learnedVia: "nightly" }),
    item({ id: "5", text: "Seen already.", learnedVia: "recap", reviewedAt: "2026-12-01T00:00:00Z" }),
  ],
  mine: [item({ id: "3", scope: "me", text: "Call me Pete." })],
  ...o,
});
const mount = () =>
  openScreen(Memory, {}, { AppGroupedList: { props: ["empty", "emptyTitle"], template: "<ul><li v-if='empty' data-empty>{{ emptyTitle }}</li><slot v-else /></ul>" }, AppSwitch: { props: ["modelValue"], emits: ["update:modelValue"], template: "<button data-switch :aria-checked='String(modelValue)' @click=\"$emit('update:modelValue', !modelValue)\" />" } });

beforeEach(() => {
  document.body.innerHTML = "";
  allowed = true;
  fetchMock.mockReset();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
});

describe("What the assistant remembers", () => {
  it("groups the board's and the person's own, with Forget only where allowed", async () => {
    fetchMock.mockResolvedValueOnce(listing());
    const { w } = await mount();
    expect(w.text()).toContain("What the assistant remembers");
    expect(w.findAll("[data-memory-group=board] [data-memory]")).toHaveLength(4);
    expect(w.findAll("[data-memory-group=mine] [data-memory]")).toHaveLength(1);
    expect(w.findAll("[data-memory-group=board] [data-forget]")).toHaveLength(3);
    expect(w.text()).toContain("About Pool");
    expect(w.text()).toContain("Taught by Dana Lee");
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ query: { orgId: "org-home" } });
  });

  it("marks only what was learned overnight and has not been looked at", async () => {
    fetchMock.mockResolvedValueOnce(listing());
    const { w } = await mount();
    const marked = w.findAll("[data-memory]").filter((r) => r.find("[data-learned-overnight]").exists());
    expect(marked.map((r) => r.text())).toEqual([expect.stringContaining("Roof bids close in June.")]);
    expect(marked[0]!.text()).toContain("Learned overnight");
  });

  it("says in one sentence that management reads the board's, when it does", async () => {
    fetchMock.mockResolvedValueOnce(listing());
    const { w } = await mount();
    expect(w.find("[data-memory-management]").text()).toContain("property management");
    document.body.innerHTML = "";
    fetchMock.mockResolvedValueOnce(listing({ managementReads: false }));
    const again = await mount();
    expect(again.w.find("[data-memory-management]").exists()).toBe(false);
  });

  it("forgets one and drops it from its list", async () => {
    fetchMock.mockResolvedValueOnce(listing()).mockResolvedValueOnce({ id: "3", forgotten: true });
    const { w } = await mount();
    await w.find("[data-memory-group=mine] [data-forget]").trigger("click");
    await flushPromises();
    expect(fetchMock.mock.calls[1]![0]).toBe("/api/ai/memories/3");
    expect(fetchMock.mock.calls[1]![1]).toMatchObject({ method: "DELETE" });
    expect(w.findAll("[data-memory-group=mine] [data-memory]")).toHaveLength(0);
    expect(toast.success).toHaveBeenCalledWith("Forgotten");
  });

  it("keeps the row and says so when forgetting fails", async () => {
    fetchMock.mockResolvedValueOnce(listing()).mockRejectedValueOnce(new Error("down"));
    const { w } = await mount();
    await w.find("[data-memory-group=mine] [data-forget]").trigger("click");
    await flushPromises();
    expect(w.findAll("[data-memory-group=mine] [data-memory]")).toHaveLength(1);
    expect(toast.error).toHaveBeenCalled();
  });

  it("turns the person's own switch off through the settings route", async () => {
    fetchMock.mockResolvedValueOnce(listing()).mockResolvedValueOnce({ switches: { community: true, person: false } });
    const { w } = await mount();
    await w.find("[data-switch]").trigger("click");
    await flushPromises();
    expect(fetchMock.mock.calls[1]![0]).toBe("/api/ai/memories/settings");
    expect(fetchMock.mock.calls[1]![1]).toMatchObject({ method: "PATCH", body: { orgId: "org-home", person: false } });
    expect(w.find("[data-memory-off]").text()).toContain("You turned memory off for yourself");
  });

  it("says plainly when memory is off, and still lists and forgets", async () => {
    fetchMock.mockResolvedValueOnce(listing({ switches: { community: false, person: true } })).mockResolvedValueOnce({ id: "3", forgotten: true });
    const { w } = await mount();
    expect(w.find("[data-memory-off]").text()).toContain("Memory is off for your community");
    expect(w.findAll("[data-memory]")).toHaveLength(5);
    await w.find("[data-memory-group=mine] [data-forget]").trigger("click");
    await flushPromises();
    expect(w.findAll("[data-memory-group=mine] [data-memory]")).toHaveLength(0);
  });

  it("says there is nothing yet, including when the read fails", async () => {
    fetchMock.mockRejectedValueOnce(new Error("403"));
    const { w } = await mount();
    expect(w.findAll("[data-empty]")).toHaveLength(2);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("is absent for a person who may not use the assistant", async () => {
    allowed = false;
    fetchMock.mockResolvedValue(listing());
    const { w } = await mount();
    expect(w.find("[data-testid=account-memory]").exists()).toBe(false);
  });
});
