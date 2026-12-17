/**
 * The receipt in the assistant's thread (docs/plan-ai-companion.md §3.2 rules 1
 * and 6): "Remembered for the board: …" or "…for you: …", the scope switch, and
 * an Undo that reads "Forgotten" once done. No model is called.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { openScreen } from "../helpers/saving-page";
import { useAiMemory } from "#core/app/composables/useAiMemory";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
const { toast } = await import("vue-sonner");
vi.stubGlobal("useAiMemory", useAiMemory);
const fetchMock = vi.fn();
vi.stubGlobal("$fetch", (...a: unknown[]) => fetchMock(...a));

const { default: Receipt } = await import("../../app/components/ai/MemoryReceipt.vue");
const BOARD = { op: "remembered" as const, id: "9", scope: "board" as const, text: "Always cc the manager on vendor invoices.", kind: "instruction", aboutLabel: null, replacedId: null };
const mount = (receipt: Record<string, unknown> = BOARD, extra: Record<string, unknown> = {}) =>
  openScreen(Receipt, { receipt, orgId: "org-home", ...extra });

beforeEach(() => {
  document.body.innerHTML = "";
  fetchMock.mockReset();
  vi.mocked(toast.error).mockClear();
});

describe("MemoryReceipt", () => {
  it("says who it was remembered for, with the switch and Undo", async () => {
    const { w } = await mount();
    expect(w.find("[data-receipt-lead]").text()).toBe("Remembered for the board");
    expect(w.find("[data-receipt-text]").text()).toBe("Always cc the manager on vendor invoices.");
    expect(w.find("[data-memory-scope]").text()).toBe("Keep This to Me");
    expect(w.find("[data-memory-undo]").text()).toBe("Undo");
  });

  it("says 'Already remembered' for a repeat, with no Undo and no switch", async () => {
    const { w } = await mount({ ...BOARD, existing: true });
    expect(w.find("[data-receipt-lead]").text()).toBe("Already remembered");
    expect(w.find("[data-memory-undo]").exists()).toBe(false);
    expect(w.find("[data-memory-scope]").exists()).toBe(false);
  });

  it("reads 'for you' with 'Share With the Board' for a personal one", async () => {
    const { w } = await mount({ ...BOARD, scope: "me" });
    expect(w.find("[data-receipt-lead]").text()).toBe("Remembered for you");
    expect(w.find("[data-memory-scope]").text()).toBe("Share With the Board");
  });

  it("Undo forgets it (DELETE) and then reads Forgotten, with no buttons left", async () => {
    fetchMock.mockResolvedValueOnce({ id: "9", forgotten: true });
    const { w } = await mount();
    await w.find("[data-memory-undo]").trigger("click");
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith("/api/ai/memories/9", { method: "DELETE", query: { orgId: "org-home" } });
    expect(w.find("[data-receipt-lead]").text()).toBe("Forgotten");
    expect(w.find("[data-memory-undo]").exists()).toBe(false);
    expect(w.find("[data-memory-scope]").exists()).toBe(false);
  });

  it("Keep This to Me moves it to the person (PATCH) and the switch flips", async () => {
    fetchMock.mockResolvedValueOnce({ memory: { id: "9", scope: "me", text: BOARD.text } });
    const { w } = await mount();
    await w.find("[data-memory-scope]").trigger("click");
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith("/api/ai/memories/9", { method: "PATCH", body: { orgId: "org-home", scope: "me" } });
    expect(w.find("[data-receipt-lead]").text()).toBe("Remembered for you");
    expect(w.find("[data-memory-scope]").text()).toBe("Share With the Board");
  });

  it("stays as it was, and says so, when the route refuses", async () => {
    fetchMock.mockRejectedValueOnce(new Error("403"));
    const { w } = await mount();
    await w.find("[data-memory-undo]").trigger("click");
    await flushPromises();
    expect(toast.error).toHaveBeenCalled();
    expect(w.find("[data-receipt-lead]").text()).toBe("Remembered for the board");
    expect(w.find("[data-memory-undo]").exists()).toBe(true);
  });

  it("hides the scope switch where the host says it is not allowed", async () => {
    const { w } = await mount(BOARD, { canSwitch: false });
    expect(w.find("[data-memory-scope]").exists()).toBe(false);
    expect(w.find("[data-memory-undo]").exists()).toBe(true);
  });

  it("a forgotten receipt says so and offers nothing to press", async () => {
    const { w } = await mount({ ...BOARD, op: "forgotten" });
    expect(w.find("[data-receipt-lead]").text()).toBe("Forgotten for the board");
    expect(w.findAll("button")).toHaveLength(0);
  });
});
