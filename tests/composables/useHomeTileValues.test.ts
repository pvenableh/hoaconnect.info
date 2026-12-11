import { describe, expect, it, vi, beforeEach } from "vitest";
import { flushPromises } from "@vue/test-utils";

const listCharges = vi.fn();
const list = vi.fn();
const fetchMock = vi.fn();

beforeEach(() => {
  listCharges.mockReset();
  list.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("useModules", () => ({ isEnabled: () => true }));
  vi.stubGlobal("useMoneyReads", () => ({ listCharges }));
  vi.stubGlobal("useDirectusItems", () => ({ list, get: vi.fn(async () => ({})) }));
  vi.stubGlobal("useTasks", () => ({ list: vi.fn(async () => []) }));
  vi.stubGlobal("useChannelUnread", () => ({ refresh: vi.fn(async () => {}), total: { value: 0 } }));
  vi.stubGlobal("$fetch", fetchMock);
});

const who = { orgId: "org-1", userId: "u1", memberId: "m1", roleContext: null };
const past = new Date(Date.now() - 40 * 86_400_000).toISOString().slice(0, 10);

describe("useHomeTileValues", () => {
  it("reads only the tiles shown, and a read two tiles share once", async () => {
    listCharges.mockResolvedValue([{ id: "c1", amount: 100, amount_paid: 0, amount_remaining: 100, status: "pending", due_date: past }]);
    const { useHomeTileValues } = await import("#core/app/composables/useHomeTileValues");
    const { tiles } = useHomeTileValues(["past-due", "collected"], who);
    await flushPromises();
    expect(listCharges).toHaveBeenCalledTimes(1);
    expect(list).not.toHaveBeenCalled();
    const pastDue = tiles.value.find((t) => t.key === "past-due")!;
    expect(pastDue.loading).toBe(false);
    expect(pastDue.value).toBe("$100");
    expect(pastDue.tone).toBe("bad");
  });

  it("a failed read is a tile with an error, never a missing tile; retry reads again", async () => {
    list.mockRejectedValueOnce(new Error("down")).mockResolvedValue([{ id: "a" }, { id: "b" }]);
    const { useHomeTileValues } = await import("#core/app/composables/useHomeTileValues");
    const { tiles, retry } = useHomeTileValues(["members"], who);
    await flushPromises();
    expect(tiles.value).toHaveLength(1);
    expect(tiles.value[0]!.error).toBe(true);
    await retry("members");
    expect(tiles.value[0]!.error).toBe(false);
    expect(tiles.value[0]!.value).toBe("2");
  });

  it("answers the caught-up facts from the same reads", async () => {
    list.mockResolvedValue([{ id: "r1", status: "open", date_created: new Date().toISOString() }]);
    const { useHomeTileValues } = await import("#core/app/composables/useHomeTileValues");
    const { caughtUpFacts } = useHomeTileValues(["open-requests"], who);
    await flushPromises();
    expect(await caughtUpFacts(["admin"])).toEqual({ openRequests: 1 });
    expect(list).toHaveBeenCalledTimes(1);
  });
});
