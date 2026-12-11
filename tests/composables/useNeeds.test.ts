import { describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { tomorrowAt, useNeeds, type NeedSource } from "../../core/app/composables/useNeeds";
import type { NeedItem } from "../../core/shared/home/needs";

const NOW = new Date("2026-12-11T15:00:00Z");

const need = (key: string, p: Partial<NeedItem> = {}): NeedItem => ({
  key,
  source: "t",
  hat: "owner",
  tier: 2,
  eyebrow: "",
  title: key,
  verb: { label: "Do", kind: "instant" },
  snoozable: true,
  ...p,
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await nextTick();
};

function memStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}

describe("useNeeds", () => {
  it("deals nothing until every source has answered (settle, then pick)", async () => {
    const slow = deferred<NeedItem[]>();
    const n = useNeeds([
      { id: "a", label: "A", load: async () => [need("low", { tier: 2 })] },
      { id: "b", label: "B", load: () => slow.promise },
    ], { now: () => NOW, storage: null });
    await flush();
    expect(n.settled.value).toBe(false);
    expect(n.cards.value).toEqual([]);
    slow.resolve([need("high", { tier: 0, snoozable: false })]);
    await flush();
    expect(n.cards.value.map((c) => c.key)).toEqual(["high", "low"]);
  });

  it("a late source does not swap the top card", async () => {
    let second: NeedItem[] = [];
    const n = useNeeds([
      { id: "a", label: "A", load: async () => [need("reading", { tier: 2 })] },
      { id: "b", label: "B", load: async () => second },
    ], { now: () => NOW, storage: null });
    await flush();
    expect(n.top.value!.key).toBe("reading");
    second = [need("urgent", { tier: 0, snoozable: false })];
    await n.refresh();
    await flush();
    expect(n.cards.value.map((c) => c.key)).toEqual(["reading", "urgent"]);
  });

  it("a failed source is never caught up: it is a Retry card at the bottom", async () => {
    let fail = true;
    const n = useNeeds([{ id: "approvals", label: "approvals", load: async () => (fail ? Promise.reject(new Error("x")) : []) }], { now: () => NOW, storage: null });
    await flush();
    expect(n.caughtUp.value).toBe(false);
    expect(n.cards.value.map((c) => c.title)).toEqual(["Couldn't load approvals"]);
    fail = false;
    await n.retry("approvals");
    await flush();
    expect(n.caughtUp.value).toBe(true);
  });

  it("an instant verb waits out the Undo window; undo inside it makes no write", async () => {
    vi.useFakeTimers();
    const commit = vi.fn(async () => {});
    const n = useNeeds([{ id: "a", label: "A", load: async () => [need("ack", { verb: { label: "Acknowledge", kind: "instant" } }), need("other")], commit }], {
      now: () => NOW,
      storage: null,
      undoMs: 6000,
    });
    await vi.runAllTimersAsync();
    await flush();
    n.complete("ack");
    await flush();
    expect(n.cards.value.map((c) => c.key)).toEqual(["other"]);
    expect(n.undo()!.kind).toBe("done");
    await flush();
    expect(n.cards.value.map((c) => c.key)).toEqual(["ack", "other"]);
    await vi.advanceTimersByTimeAsync(7000);
    expect(commit).not.toHaveBeenCalled();

    n.complete("ack");
    await vi.advanceTimersByTimeAsync(6100);
    expect(commit).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it("flushes waiting writes on pagehide-style flush", async () => {
    const commit = vi.fn(async () => {});
    const n = useNeeds([{ id: "a", label: "A", load: async () => [need("ack")], commit }], { now: () => NOW, storage: null });
    await flush();
    n.complete("ack");
    expect(commit).not.toHaveBeenCalled();
    await n.flush();
    expect(commit).toHaveBeenCalledOnce();
  });

  it("a committed sheet verb leaves and cannot be undone", async () => {
    const n = useNeeds([{ id: "a", label: "A", load: async () => [need("pay", { verb: { label: "Pay", kind: "sheet", money: true } })] }], { now: () => NOW, storage: null });
    await flush();
    n.complete("pay", { committed: true });
    await flush();
    expect(n.caughtUp.value).toBe(true);
    expect(n.canUndo.value).toBe(false);
    expect(n.undo()).toBeNull();
  });

  it("Later sends a card to the bottom; the second Later snoozes it until tomorrow", async () => {
    const storage = memStorage();
    const n = useNeeds([{ id: "a", label: "A", load: async () => [need("one", { tier: 1 }), need("two")] }], { now: () => NOW, storage, scope: "org1" });
    await flush();
    n.later("one");
    expect(n.cards.value.map((c) => c.key)).toEqual(["two", "one"]);
    n.later("one");
    await flush();
    expect(n.cards.value.map((c) => c.key)).toEqual(["two"]);
    expect(JSON.parse(storage.m.get("needs-snooze:org1")!).one).toBe(tomorrowAt(NOW));
    // Undo brings it back to the top and lifts the snooze.
    n.undo();
    await flush();
    expect(n.cards.value[0]!.key).toBe("one");
    expect(JSON.parse(storage.m.get("needs-snooze:org1")!).one).toBeUndefined();
  });

  it("tier 0 is never snoozed: a second Later only moves it down", async () => {
    const storage = memStorage();
    const n = useNeeds([{ id: "a", label: "A", load: async () => [need("billing", { tier: 0, snoozable: false }), need("two")] }], { now: () => NOW, storage, scope: "o" });
    await flush();
    n.later("billing");
    n.later("billing");
    await flush();
    expect(n.cards.value.map((c) => c.key)).toEqual(["two", "billing"]);
    expect(storage.m.get("needs-snooze:o") ?? "{}").toBe("{}");
  });

  it("a snooze from an earlier visit hides the card until it runs out", async () => {
    const storage = memStorage();
    storage.setItem("needs-snooze:o", JSON.stringify({ one: NOW.getTime() + 3600_000 }));
    const n = useNeeds([{ id: "a", label: "A", load: async () => [need("one"), need("two")] }] as NeedSource[], { now: () => NOW, storage, scope: "o" });
    await flush();
    expect(n.cards.value.map((c) => c.key)).toEqual(["two"]);
  });

  it("keeps an admin's soft items for See all only", async () => {
    const n = useNeeds([{ id: "a", label: "A", load: async () => [need("unread", { hat: "admin", tier: 3 })] }], { now: () => NOW, storage: null });
    await flush();
    expect(n.caughtUp.value).toBe(true);
    expect(n.all.value.map((c) => c.key)).toEqual(["unread"]);
  });
});
