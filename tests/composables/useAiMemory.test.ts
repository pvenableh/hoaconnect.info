/**
 * What the assistant remembers, on screen (docs/plan-ai-companion.md §3.2): the
 * list, Forget, the scope switch and the two switches, against a stub $fetch. A
 * list belongs to one community: switching drops it, and a read still in flight
 * for the old community lands nowhere. No model is called.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { ref, nextTick } from "vue";

const item = (o: Record<string, unknown>) => ({
  id: "1", scope: "board", kind: "fact", text: "The pool opens May 1.", aboutType: null, aboutLabel: null, money: false,
  taughtBy: null, learnedVia: null, reviewedAt: null, date: null, canForget: true, canKeep: false, canShare: false, ...o,
});
const listing = (o: Record<string, unknown> = {}) => ({
  managementReads: true,
  switches: { community: true, person: true },
  canSwitchCommunity: true,
  board: [item({ id: "1" }), item({ id: "2", text: "Cc the manager." })],
  mine: [item({ id: "3", scope: "me", text: "Call me Pete." })],
  ...o,
});

let fetchMock: ReturnType<typeof vi.fn>;
const load = async () => (await import("#core/app/composables/useAiMemory")).useAiMemory;

beforeEach(() => {
  vi.resetModules();
  fetchMock = vi.fn();
  vi.stubGlobal("$fetch", (...a: unknown[]) => fetchMock(...a));
});

describe("useAiMemory", () => {
  it("lists the board's and the person's own, with the switches", async () => {
    fetchMock.mockResolvedValueOnce(listing({ switches: { community: true, person: false } }));
    const m = (await load())(ref("org-a"));
    await m.load();
    expect(fetchMock).toHaveBeenCalledWith("/api/ai/memories", { query: { orgId: "org-a" } });
    expect(m.board.value.map((x) => x.id)).toEqual(["1", "2"]);
    expect(m.mine.value.map((x) => x.id)).toEqual(["3"]);
    expect(m.on.value).toBe(false);
    expect(m.managementReads.value).toBe(true);
    expect(m.canSwitchCommunity.value).toBe(true);
    expect(m.loaded.value).toBe(true);
  });

  it("is an empty list, not an error, when the read is refused", async () => {
    fetchMock.mockRejectedValueOnce(Object.assign(new Error("no"), { statusCode: 403 }));
    const m = (await load())(ref("org-a"));
    await expect(m.load()).resolves.toBeUndefined();
    expect(m.board.value).toEqual([]);
    expect(m.loaded.value).toBe(true);
  });

  it("forgets one with a DELETE and drops it from its list", async () => {
    fetchMock.mockResolvedValueOnce(listing()).mockResolvedValueOnce({ id: "3", forgotten: true });
    const m = (await load())(ref("org-a"));
    await m.load();
    await m.forget("3");
    expect(fetchMock).toHaveBeenLastCalledWith("/api/ai/memories/3", { method: "DELETE", query: { orgId: "org-a" } });
    expect(m.mine.value).toEqual([]);
    expect(m.board.value).toHaveLength(2);
  });

  it("keeps the row when forgetting is refused", async () => {
    fetchMock.mockResolvedValueOnce(listing()).mockRejectedValueOnce(new Error("403"));
    const m = (await load())(ref("org-a"));
    await m.load();
    await expect(m.forget("1")).rejects.toThrow();
    expect(m.board.value).toHaveLength(2);
  });

  it("moves a memory between the lists when its scope changes", async () => {
    fetchMock.mockResolvedValueOnce(listing()).mockResolvedValueOnce({ memory: item({ id: "1", scope: "me" }) });
    const m = (await load())(ref("org-a"));
    await m.load();
    await m.setScope("1", "me");
    expect(fetchMock).toHaveBeenLastCalledWith("/api/ai/memories/1", { method: "PATCH", body: { orgId: "org-a", scope: "me" } });
    expect(m.board.value.map((x) => x.id)).toEqual(["2"]);
    expect(m.mine.value.map((x) => x.id)).toEqual(["1", "3"]);
  });

  it("sets the person's switch and the community's, and shows what the route says", async () => {
    fetchMock.mockResolvedValueOnce({ switches: { community: true, person: false } }).mockResolvedValueOnce({ switches: { community: false, person: false } });
    const m = (await load())(ref("org-a"));
    await m.setSwitch({ person: false });
    expect(fetchMock).toHaveBeenLastCalledWith("/api/ai/memories/settings", { method: "PATCH", body: { orgId: "org-a", person: false } });
    expect(m.switches.value).toEqual({ community: true, person: false });
    await m.setSwitch({ community: false });
    expect(m.switches.value).toEqual({ community: false, person: false });
    expect(m.on.value).toBe(false);
  });

  it("clears on a community switch, and drops a read still in flight for the old one", async () => {
    let release!: (v: unknown) => void;
    fetchMock.mockImplementationOnce(() => new Promise((r) => (release = r)));
    const org = ref<string | null>("org-a");
    const m = (await load())(org);
    const slow = m.load();
    org.value = "org-b";
    await nextTick();
    release(listing());
    await slow;
    expect(m.board.value).toEqual([]);
    expect(m.loaded.value).toBe(false);

    fetchMock.mockResolvedValueOnce(listing());
    await m.load();
    expect(m.board.value).toHaveLength(2);
    org.value = "org-c";
    await nextTick();
    expect(m.board.value).toEqual([]);
    expect(m.mine.value).toEqual([]);
  });
});
