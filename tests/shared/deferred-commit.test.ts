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

  it("settles before the write is sent, so a toast hung on it is gone first", async () => {
    const t = fakeTimers();
    const order: string[] = [];
    const q = createDeferredQueue({ timers: t.timers });
    const h = q.defer("a", () => void order.push("write"));
    h.onSettled!(() => order.push("settled"));
    t.fire();
    await Promise.resolve();
    expect(order).toEqual(["settled", "write"]);
    // Past the window: undo fails, and a late listener runs at once.
    expect(h.undo()).toBe(false);
    const late = vi.fn();
    h.onSettled!(late);
    expect(late).toHaveBeenCalledOnce();
  });

  it("settles on undo, on flush and when a newer defer replaces the entry", async () => {
    const t = fakeTimers();
    const q = createDeferredQueue({ timers: t.timers });
    const undone = vi.fn();
    q.defer("u", vi.fn()).onSettled!(undone);
    expect(undone).not.toHaveBeenCalled();
    const replaced = vi.fn();
    const first = q.defer("r", vi.fn());
    first.onSettled!(replaced);
    q.defer("r", vi.fn());
    expect(replaced).toHaveBeenCalledOnce();
    expect(first.undo()).toBe(false);
    const flushed = vi.fn();
    q.defer("f", vi.fn()).onSettled!(flushed);
    await q.flush();
    expect(flushed).toHaveBeenCalledOnce();
    expect(undone).toHaveBeenCalledOnce(); // flushed with the rest
  });

  it("settles once on undo", () => {
    const q = createDeferredQueue({ timers: fakeTimers().timers });
    const h = q.defer("a", vi.fn());
    const fn = vi.fn();
    h.onSettled!(fn);
    expect(h.undo()).toBe(true);
    expect(h.undo()).toBe(false);
    expect(fn).toHaveBeenCalledOnce();
  });
});
