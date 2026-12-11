import { describe, expect, it, vi } from "vitest";
import { createDeferredQueue } from "../../core/shared/undo/deferred-commit";

function fakeTimers() {
  let n = 0;
  const live = new Map<number, () => void>();
  return {
    timers: { set: (fn: () => void) => (live.set(++n, fn), n), clear: (id: unknown) => void live.delete(id as number) },
    fire: () => [...live.entries()].forEach(([id, fn]) => (live.delete(id), fn())),
    count: () => live.size,
  };
}

describe("createDeferredQueue", () => {
  it("writes after the window", async () => {
    const t = fakeTimers();
    const commit = vi.fn();
    const q = createDeferredQueue({ timers: t.timers });
    q.defer("a", commit);
    expect(commit).not.toHaveBeenCalled();
    t.fire();
    await Promise.resolve();
    expect(commit).toHaveBeenCalledOnce();
  });

  it("undo inside the window costs no write", async () => {
    const t = fakeTimers();
    const commit = vi.fn();
    const q = createDeferredQueue({ timers: t.timers });
    const h = q.defer("a", commit);
    expect(h.undo()).toBe(true);
    t.fire();
    await q.flush();
    expect(commit).not.toHaveBeenCalled();
    expect(h.undo()).toBe(false);
  });

  it("flush writes everything waiting, once", async () => {
    const t = fakeTimers();
    const a = vi.fn();
    const b = vi.fn();
    const q = createDeferredQueue({ timers: t.timers });
    q.defer("a", a);
    q.defer("b", b);
    await q.flush();
    t.fire();
    expect(a).toHaveBeenCalledOnce();
    expect(b).toHaveBeenCalledOnce();
    expect(q.pending()).toEqual([]);
  });

  it("a failed write reports, never throws", async () => {
    const onError = vi.fn();
    const q = createDeferredQueue({ timers: fakeTimers().timers, onError });
    q.defer("a", () => Promise.reject(new Error("x")));
    await q.flush();
    expect(onError).toHaveBeenCalledWith("a", expect.any(Error));
  });
});
